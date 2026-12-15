#!/usr/bin/env python3
"""สร้าง workflow จำลองจาก .github/workflows/ot-testproject.yml ของ PR #26 — เปลี่ยนเฉพาะจุดต่อภายนอก (ทำเครื่องหมาย [SIM])
ใช้: mkharness.py <ot-testproject.yml> <scenario> <pr25_sha> > out.yml
scenario: S F1 F2 F3 F4 F5 F6
"""
import sys

src, sc, sha = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(src, encoding='utf8').read()
REF = 'abcdefghijklmnopqrst'
HOST = 'aws-0-sim.pooler.supabase.com'
user = 'zyxwvutsrqponmlkjihg' if sc == 'F6' else REF
pw = 'wrong-password' if sc == 'F2' else 'simpw'
DBURL = f'postgresql://postgres.{user}:{pw}@{HOST}:5432/postgres'
confirm = 'RUN-OT-TEST-0000000' if sc == 'F1' else f'RUN-OT-TEST-{sha[:7]}'
DESC = {
    'S': 'เส้นทางสำเร็จ', 'F1': 'คำยืนยันผิด', 'F2': 'Secret (รหัสผ่านฐานข้อมูล) ผิด', 'F3': 'ฐานข้อมูลคล้าย Production (ไม่มีเครื่องหมาย)',
    'F4': 'E2E ล้ม', 'F5': 'ล้างบัญชีไม่สำเร็จ', 'F6': 'Project ID ไม่ตรงกับสายเชื่อมต่อ',
}[sc]


def rep(a, b, count=1):
    global s
    n = s.count(a)
    assert n == count, (a, n)
    s = s.replace(a, b)


rep('name: OT test project\n', f'name: "[SIM {sc}] OT test project — {DESC}"\n')
on_start = s.index('on:\n  workflow_dispatch:')
on_end = s.index('permissions:\n  contents: read')
s = s[:on_start] + 'on:\n  push: { branches: [claude/ot-handoff-sim] }   # [SIM] แทน workflow_dispatch\n\n' + s[on_end:]
rep('  group: ot-testproject\n', f'  group: ot-sim-{sc}\n')
rep('${{ inputs.sha }}', sha, count=s.count('${{ inputs.sha }}'))
rep('${{ inputs.confirm }}', confirm)
rep('GH_REF: ${{ github.ref }}', 'GH_REF: refs/heads/main   # [SIM] รันจาก branch จำลอง')
rep('ref: main,', 'ref: claude/ot-testproject-runner,   # [SIM] = เนื้อหา main หลัง merge PR #26\n         ', count=s.count('ref: main,'))
rep('    environment: supabase-test\n', '    services:   # [SIM] PostgreSQL ชั่วคราวในเครื่อง runner แทน Supabase\n'
    '      postgres:\n        image: postgis/postgis:17-3.5   # PostGIS เหมือน Supabase\n        env: { POSTGRES_PASSWORD: postgres }\n        ports: [\'5432:5432\']\n'
    '        options: --health-cmd pg_isready --health-interval 5s --health-timeout 5s --health-retries 30\n', count=2)
rep('REF: ${{ vars.SUPABASE_TEST_REF }}', f'REF: {REF}', count=2)
rep('DB_URL: ${{ secrets.SUPABASE_TEST_DB_URL }}', f'DB_URL: {DBURL}', count=2)
rep('PUB: ${{ vars.SUPABASE_TEST_PUBLISHABLE_KEY }}', 'PUB: sb_publishable_SIMONLY', count=2)

setup = f'''      - name: "[SIM] เตรียมฐานข้อมูลจำลองแบบโครงการ Supabase ว่าง"
        env: {{ PGPASSWORD: postgres, PGHOST: 127.0.0.1, PGUSER: postgres }}
        run: |
          echo "127.0.0.1 {HOST}" | sudo tee -a /etc/hosts >/dev/null
          psql --version; jq --version; openssl version; unzip -v | head -1; gh --version | head -1
          git fetch -q --no-tags origin {sha}
          psql -q -c "create role \\"postgres.{REF}\\" login superuser password 'simpw'"
          psql -q -c "drop extension if exists postgis_tiger_geocoder cascade; drop extension if exists postgis_topology cascade; drop extension if exists fuzzystrmatch cascade; drop extension if exists postgis cascade"   # [SIM] image ติดตั้ง PostGIS ไว้ใน public · Supabase ใหม่ยังไม่มี
          git show {sha}:supabase/local/00_supabase_stub.sql | psql -q -v ON_ERROR_STOP=1
          psql -q -v ON_ERROR_STOP=1 <<'SQL'
          alter table auth.users add column if not exists encrypted_password text, add column if not exists email_confirmed_at timestamptz,
            add column if not exists aud text, add column if not exists role text, add column if not exists instance_id uuid,
            add column if not exists raw_user_meta_data jsonb, add column if not exists confirmation_token text, add column if not exists recovery_token text,
            add column if not exists email_change_token_new text, add column if not exists email_change text, add column if not exists updated_at timestamptz;
          create table if not exists auth.identities (id uuid primary key default gen_random_uuid(), provider_id text not null, user_id uuid not null references auth.users(id),
            identity_data jsonb not null, provider text not null, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz, unique (provider_id, provider));
          create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id));
          create table if not exists auth.refresh_tokens (id bigserial primary key, token text, user_id varchar(255), session_id uuid);
          SQL
'''
prodlike = '''          psql -q -c "create table public.organizations (id int)"   # [SIM F3] มีตารางระบบแต่ไม่มีเครื่องหมาย
''' if sc == 'F3' else ''

# db-prepare: แทรกหลัง checkout (ก่อนขั้นนำไฟล์ SQL)
anchor = '      - name: นำเฉพาะไฟล์ SQL จาก commit ที่อนุมัติ (ไม่รันโค้ดอื่นจาก PR)\n'
rep(anchor, setup + prodlike + anchor)

# db-cleanup: runner ใหม่ = ฐานข้อมูลใหม่ → [SIM] สร้างสถานะเดิมขึ้นใหม่ (ติดตั้ง + ตั้งรหัสผ่าน) ก่อนขั้นตรวจจริง
block = '      - run: bash scripts/ot-testproject/guard.sh connection\n      - name: ล้างบัญชีสาธิตและตรวจผล (ไม่สะอาด = FAIL)\n'
restore = setup.replace('เตรียมฐานข้อมูลจำลองแบบโครงการ Supabase ว่าง', 'งานนี้อยู่คนละเครื่อง: สร้างสถานะหลัง db-prepare ขึ้นใหม่') + '''          PW_FILE="$RUNNER_TEMP/sim-pw" bash scripts/ot-testproject/db.sh install >/dev/null
          PW_FILE="$RUNNER_TEMP/sim-pw" bash scripts/ot-testproject/db.sh login >/dev/null && rm -f "$RUNNER_TEMP/sim-pw" evidence/db.log
          psql -q -c "insert into auth.sessions(user_id) select id from auth.users where email like 'staff1@%'"
'''
if sc == 'F5':
    restore += '''          psql -q -v ON_ERROR_STOP=1 <<'SQL'
          create function public.zz_keep_pw() returns trigger language plpgsql as $$ begin new.encrypted_password := old.encrypted_password; return new; end $$;
          create trigger zz_keep_pw before update on auth.users for each row execute function public.zz_keep_pw();
          SQL
'''
rep(block, restore + block)

# e2e: ไม่มี Supabase API จริง → ตรวจว่า config/spec โหลดได้และได้ค่าครบ แล้วสร้างผลจำลอง
e2e_ok = 'false' if sc == 'F4' else 'true'
rep('          npx playwright test -c playwright.live.config.ts --trace off\n',
    f'''          # [SIM] ไม่มี Supabase API จริง: ตรวจว่า config + spec โหลดได้ด้วยค่าที่ได้รับ แล้วสร้างผลจำลอง
          npx playwright test -c playwright.live.config.ts --list | tee evidence/playwright-list.txt
          [[ "$DEMO_PASSWORD" =~ ^Ot-[0-9a-f]{{48}}$ ]] && echo "SIM: ได้รับรหัสผ่านชั่วคราวรูปแบบถูกต้อง (แสดง: $DEMO_PASSWORD)"
          node -e 'const ok={e2e_ok}; require("fs").writeFileSync("evidence/e2e-live-results.json", JSON.stringify({{stats:{{expected:ok?5:4,unexpected:ok?0:1,skipped:0}},suites:[{{specs:[1,2,3,4,5].map(i=>({{title:"[SIM] ขั้น "+i,tests:[{{results:[{{status:(ok||i<5)?"passed":"failed",error:{{message:"pw "+process.env.DEMO_PASSWORD}}}}]}}]}}))}}]}}))'
          {e2e_ok}
''')
sys.stdout.write(f'# [SIM {sc}] สร้างจาก .github/workflows/ot-testproject.yml ของ PR #26 โดย mkharness.py — ไม่แตะ Supabase/Production · ค่าทั้งหมดเป็นค่าปลอม\n' + s)

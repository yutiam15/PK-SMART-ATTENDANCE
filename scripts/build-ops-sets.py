#!/usr/bin/env python3
"""สร้างชุดคำสั่ง SQL สำหรับเจ้าของโครงการ (supabase/ops/set*.sql) จากแม่แบบใน supabase/ops/_src

ค่าลายนิ้วมือฟังก์ชัน (md5 ของ source) คำนวณจากฐานข้อมูลทดสอบที่สร้างใหม่ทุกครั้ง:
  - v1.0.0 = migration ของ commit 8a8c5df (git archive)
  - v1.0.1 = migration ปัจจุบันของ Repository
ใช้: PGHOST=/tmp PGPORT=54329 PGUSER=postgres python3 scripts/build-ops-sets.py
"""
import os, re, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OPS = ROOT / 'supabase' / 'ops'
SRC = OPS / '_src'
V100_COMMIT = '8a8c5df'
RAW = 'https://raw.githubusercontent.com/yutiam15/PK-SMART-ATTENDANCE/release/v1.0.1/supabase/ops/'

LIVE_SQL = """select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', md5(p.prosrc)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public','app') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
order by 1"""

# คุณสมบัติความปลอดภัย (นิพจน์เดียวกับ live.sec ใน _src/postcheck_query.sql)
SEC_SQL = """select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
  concat_ws('; ', 'secdef=' || p.prosecdef, 'config=' || coalesce(array_to_string(p.proconfig, ','), ''), 'vol=' || p.provolatile::text,
    'lang=' || l.lanname, 'owner=' || pg_get_userbyid(p.proowner),
    'execute=' || coalesce((select string_agg(g, ',' order by g) from (
       select case a.grantee when 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end g
       from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE') x
     where g in ('PUBLIC', 'anon', 'authenticated')), ''))
from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
where n.nspname in ('public','app') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
order by 1"""

# ค่าที่คาดสำหรับชุดวินิจฉัย P01 (นิพจน์เดียวกับ _src/diag_p01_query.sql) — แถวละ 1 tuple SQL
DIAG_SQL = r"""select format('    (%L,%L,%L,%L,%L,%L,%s,%s,%L,%s,%L,%L,%L,%L,%L)',
  n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
  md5(p.prosrc), md5(regexp_replace(p.prosrc, E'[ \t]+(\n|$)', E'\\1', 'g')),
  md5(normalize(p.prosrc, NFC)), md5(normalize(p.prosrc, NFKC)), md5(regexp_replace(normalize(p.prosrc, NFKC), '\s+', '', 'g')),
  length(p.prosrc), array_length(string_to_array(p.prosrc, E'\n'), 1),
  (select string_agg(left(md5(line), 8), ' ' order by k) from unnest(string_to_array(p.prosrc, E'\n')) with ordinality t(line, k)),
  p.prosecdef::text, coalesce(array_to_string(p.proconfig, ','), ''), p.provolatile::text, l.lanname, pg_get_userbyid(p.proowner),
  coalesce((select string_agg(g, ',' order by g) from (
     select case a.grantee when 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end g
     from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE') x
   where g in ('PUBLIC', 'anon', 'authenticated')), ''))
from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
where n.nspname in ('public','app') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
order by n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'"""


def sh(*a, **k):
    return subprocess.run(a, check=True, text=True, capture_output=True, **k).stdout


def psql(db, sql):
    return sh('psql', '-X', '-v', 'ON_ERROR_STOP=1', '-At', '-F', '\t', '-d', db, '-c', sql)


def fingerprints(db):
    return dict(line.split('\t') for line in psql(db, LIVE_SQL).strip().splitlines())


def build_dbs():
    sh('bash', 'scripts/local-db.sh', 'pksa_gen101', cwd=ROOT)
    with tempfile.TemporaryDirectory() as d:
        sh('bash', '-c', f'git -C "{ROOT}" archive {V100_COMMIT} | tar -x -C "{d}"')
        sh('bash', 'scripts/local-db.sh', 'pksa_gen100', cwd=d)
    return fingerprints('pksa_gen100'), fingerprints('pksa_gen101'), int(psql('pksa_gen101', "select count(*) from pg_policies where schemaname='public' and tablename <> 'leave_requests' and tablename not like 'gps\\_%' and tablename <> 'director_removals' and tablename not like 'ot\\_%'"))


def security(db):
    return dict(line.split('\t') for line in psql(db, SEC_SQL).strip().splitlines())


def diag_values(db):
    return ',\n'.join(psql(db, DIAG_SQL).strip().splitlines())


def values(fp):
    q = lambda s: s.replace("'", "''")
    return ',\n'.join(f"    ('{q(k)}','{v}')" for k, v in sorted(fp.items()))


def summary(live, a, b):
    """จำลองการจัดกลุ่มของแถว 07 เมื่อฐานข้อมูลเป็น v1.0.0 ตรงตาม Repository"""
    c = {}
    for sig in set(live) | set(a) | set(b):
        l = live.get(sig)
        if l is None: st = 'MISSING'
        elif a.get(sig) == l and b.get(sig) == l: st = 'UNCHANGED'
        elif b.get(sig) == l: st = 'V1_0_1'
        elif a.get(sig) == l: st = 'V1_0_0'
        elif sig not in a and sig not in b: st = 'EXTRA'
        else: st = 'DIFFERENT'
        c[st] = c.get(st, 0) + 1
    return ' · '.join(f'{k}={v}' for k, v in sorted(c.items()))


def header(title, lines):
    bar = '-- ' + '=' * 69
    body = '\n'.join('-- ' + l for l in lines)
    return f'{bar}\n-- PK Smart Attendance v1.0.1 — {title}\n{body}\n{bar}\n'


def main():
    v100, v101, npol = build_dbs()
    sec101 = security('pksa_gen101')
    diag = diag_values('pksa_gen101')
    assert len(sec101) == len(v101) == len(diag.splitlines())
    s100 = summary(v100, v100, v101)
    s101 = summary(v101, v100, v101)
    fill = lambda t: (t.replace('-- @EXP_V100@', values(v100)).replace('-- @EXP_V101@', values(v101))
                       .replace('-- @EXP_SEC@', values(sec101)).replace('-- @EXP_DIAG@', diag)
                       .replace('@V100_SUMMARY@', s100).replace('@N101@', str(len(v101))).replace('@NPOL@', str(npol)))
    rd = lambda n: (SRC / n).read_text()
    pre = fill(rd('precheck_query.sql'))
    post = fill(rd('postcheck_query.sql'))
    mig = ''.join((ROOT / 'supabase/migrations' / f).read_text().rstrip() + '\n\n' for f in
                  ['20261204000100_v1_0_1_enum.sql', '20261204000200_security_hardening_v1_0_1.sql'])
    rollback = (ROOT / 'supabase/rollback/v1.0.1_to_v1.0.0.sql').read_text().rstrip() + '\n'
    gen = f'-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-ops-sets.py — ห้ามแก้ด้วยมือ (แก้ที่ supabase/ops/_src แล้วสร้างใหม่)\n'

    out = {}
    out['set1_backup_and_precheck.sql'] = header('ชุดที่ 1: สำรองข้อมูล + ตรวจความพร้อมก่อนอัปเกรด', [
        'วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → คัดลอกตารางผลทั้งหมดส่งให้ผู้ตรวจ',
        'ส่วนที่ 1 สำรอง: คัดลอกทุกตาราง public + นิยามฟังก์ชัน/Policy ไปไว้ใน schema backup_v100 (ไม่แตะข้อมูลเดิม)',
        '  ถ้ามี backup_v100 อยู่แล้ว จะข้าม (ไม่เขียนทับ) · สำเนาไม่เปิดผ่าน API (ตัดสิทธิ์ anon/authenticated)',
        'ส่วนที่ 2 ตรวจ: อ่านอย่างเดียว · ไม่แสดงชื่อ/อีเมล/พิกัดลงเวลาของบุคลากร',
        f'ผลที่ต้องได้: แถว 00 "ไม่ตรง 0" · แถว 07 = {s100} · แถว 08 "(ไม่มี — ตรงกับ Repository)"',
        'หยุดถ้า: มี Error สีแดง · แถว 00 ขึ้น "ไม่พบสำเนา" หรือ "ไม่ตรง" มากกว่า 0 · แถว 08 มีรายการ DIFFERENT',
    ]) + gen + '\n-- ส่วนที่ 1: สำรองข้อมูล\n' + rd('backup_block.sql') + '\n-- ส่วนที่ 2: ตรวจความพร้อม (อ่านอย่างเดียว)\n' + pre

    out['set2_apply_v1.0.1.sql'] = header('ชุดที่ 2: ติดตั้ง Security Patch v1.0.1 (ฐานข้อมูล)', [
        'ทำหลังจาก: ผู้ตรวจยืนยันผลชุดที่ 1 แล้วเท่านั้น',
        'วิธีใช้: SQL Editor → New query → วางทั้งไฟล์ → Run (ทั้งชุดอยู่ใน transaction เดียว ผิดพลาด = ยกเลิกทั้งหมด)',
        'ตัวป้องกัน: หยุดทันทีถ้ายังไม่มีสำเนา backup_v100 หรือเคยติดตั้งแล้ว',
        'ไม่ลบตาราง/ข้อมูลเดิม · ไม่ปิด RLS · ไม่แก้พิกัดสำนักงาน/บัญชี DIR001',
        'ผลที่ต้องได้: 1 แถว "ติดตั้งสำเร็จ" · หยุดถ้า: มี Error (อ่านข้อความ STOP แล้วส่งให้ผู้ตรวจ)',
        'ต้นฉบับ: supabase/migrations/20261204000100_v1_0_1_enum.sql + 20261204000200_security_hardening_v1_0_1.sql',
    ]) + gen + 'begin;\n\n' + rd('set2_guard.sql') + '\n' + mig + 'commit;\n\n' + \
        "select 'ติดตั้งสำเร็จ — ทำชุดที่ 3 ต่อ' as ผล,\n" \
        "       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')) as จำนวนฟังก์ชัน,\n" \
        "       (select count(*) from pg_policies where schemaname = 'public') as จำนวน_policy;\n"

    out['set3_postcheck.sql'] = header('ชุดที่ 3: คำนวณสรุปรายวันใหม่ + ตรวจรับหลังติดตั้ง', [
        'วิธีใช้: SQL Editor → New query → วางทั้งไฟล์ → Run → คัดลอกตารางผลทั้งหมดส่งให้ผู้ตรวจ',
        'ส่วนที่ 1 แก้ไขข้อมูลคำนวณเท่านั้น: คำนวณ attendance_daily_summary ใหม่ตามหลักเกณฑ์ v1.0.1',
        '  (ไม่แตะข้อมูลต้นฉบับ: ลงเวลา / อนุมัติ / Audit) · รันซ้ำได้',
        'ส่วนที่ 2 ตรวจ (อ่านอย่างเดียว): ฟังก์ชัน, RLS, Policy, สิทธิ์ anon, ข้อมูลไม่หายเมื่อเทียบสำเนา',
        'ผลที่ต้องได้: ทุกแถว PASS (แถว INFO เป็นข้อมูลประกอบ) · หยุดถ้า: มี FAIL แม้แถวเดียว → ส่งผลให้ผู้ตรวจ',
    ]) + gen + "do $$ declare r record; begin\n  for r in select user_id, work_date from public.attendance_daily_summary loop\n" \
        "    perform app.recompute_daily_summary(r.user_id, r.work_date);\n  end loop;\nend $$;\n\n" + post

    out['set4_bootstrap_system_admin_B.sql'] = header('ชุดที่ 4: กำหนดผู้ดูแลระบบ SYSTEM_ADMIN แยกจากผู้อำนวยการ (ทางเลือก B)', [
        'ทำหลังจาก: ชุดที่ 3 PASS ทุกแถว และสร้างบัญชีใน Authentication → Users แล้ว (คู่มือขั้นที่ 6.1)',
        'วิธีใช้: วางทั้งไฟล์ → แก้ 4 บรรทัดในกรอบ ▼ (อีเมล รหัส ชื่อ นามสกุล) → Run',
        'สิ่งที่ทำ: สร้างโปรไฟล์ในหน่วยงานเดียวกับ DIR001 + สิทธิ์ SYSTEM_ADMIN และ EMPLOYEE + บันทึก Audit',
        'ตัวป้องกัน: หยุดถ้าไม่พบอีเมล, เป็นบัญชี DIR001, อยู่หน่วยงานอื่น, รหัสซ้ำ, ยังไม่ติดตั้ง v1.0.1',
        'ไม่ลบ/ไม่ลดสิทธิ์บัญชีใด · ไม่แก้บัญชี DIR001 · รันซ้ำได้ (ไม่สร้างซ้ำ)',
        'ผลที่ต้องได้: ตารางแสดง ADM… = "ผู้ดูแลระบบ (ทางเลือก B) ✔" และ DIR001 = "ผู้อำนวยการ"',
    ]) + gen + rd('set4_body.sql')

    out['set5_rollback_to_v1.0.0.sql'] = header('ชุดที่ 5: ย้อนกลับฐานข้อมูลเป็น v1.0.0 (ใช้เมื่อจำเป็นเท่านั้น)', [
        'ใช้เมื่อ: v1.0.1 ทำให้ระบบใช้งานไม่ได้ และเจ้าของโครงการอนุมัติให้ย้อนกลับ (ROLLBACK_GUIDE.md)',
        'ไม่ลบข้อมูล: ลงเวลา/อนุมัติ/Audit/พิกัด/บัญชีคงอยู่ · คอลัมน์และค่า enum ใหม่คงไว้ (ไม่กระทบ v1.0.0)',
        'คำเตือน: ช่องโหว่ที่แก้ใน v1.0.1 จะกลับมา — ใช้ชั่วคราว แล้วแก้ไขและติดตั้งใหม่',
        f'ผลที่ต้องได้: ตารางตรวจ แถว 07 = {s100} · แถว 00 "ไม่ตรง" อาจมากกว่า 0 ได้ถ้ามีการใช้งานหลังสำรอง',
    ]) + gen + rollback + '\n-- ตรวจหลังย้อนกลับ (อ่านอย่างเดียว)\n' + pre

    out['diag_p01_functions.sql'] = header('ชุดวินิจฉัย P01: เทียบ source และคุณสมบัติความปลอดภัยของฟังก์ชันทั้ง ' + str(len(v101)) + ' ตัว', [
        'อ่านอย่างเดียว (SELECT ล้วน) — ไม่แก้ฟังก์ชัน ไม่แก้ข้อมูล ไม่แสดงข้อมูลบุคลากร · รันได้ทุกเวลา รันซ้ำได้',
        'ผลที่ต้องได้: คอลัมน์ ความปลอดภัย = "ตรง" ทุกแถว และ ผลจำแนก ไม่มี "เนื้อหาต่าง" / "ไม่พบ" / "ไม่อยู่ใน Repository"',
        'ค่าที่คาดคำนวณจาก migration ปัจจุบันของ Repository (ห้ามแก้ด้วยมือ)',
    ]) + gen + fill(rd('diag_p01_query.sql'))
    out['restore_1_preview.sql'] = gen + rd('restore_1_preview.sql')
    out['restore_2_missing_rows.sql'] = header('กู้ข้อมูลขั้นที่ 2: เพิ่มแถวที่หายกลับจากสำเนา backup_v100', [
        'ใช้เมื่อ: restore_1_preview แสดงคอลัมน์ "หาย" มากกว่า 0 และผู้ตรวจยืนยันให้กู้',
        'สิ่งที่ทำ: เพิ่มเฉพาะแถวที่ Primary Key ไม่มีในระบบ (เรียงตาม Foreign Key หลายรอบ) · ไม่แก้/ไม่ลบแถวที่มีอยู่',
        'ทุกแถวที่กู้ถูกบันทึกใน audit_logs (DATA_RESTORE) · รันซ้ำได้ (ไม่เพิ่มซ้ำ)',
        'ผลที่ต้องได้: ตารางสรุป คอลัมน์ "หาย" = 0 ทุกตาราง · หยุดถ้า: ยังมี "หาย" > 0 → ส่งผลให้ผู้ตรวจ',
    ]) + gen + rd('restore_2_body.sql') + '\n-- ผลหลังกู้ (อ่านอย่างเดียว)\n' + re.sub(r'(?s)^-- =+.*?-- =+\n', '', rd('restore_1_preview.sql'), count=1)

    for old in OPS.glob('v1.0.1_0*.sql'):
        old.unlink()
    for name, text in out.items():
        (OPS / name).write_text(text)
        print(f'{name}: {len(text.splitlines())} บรรทัด')
    print(f'v1.0.0={len(v100)} ฟังก์ชัน · v1.0.1={len(v101)} ฟังก์ชัน · policy={npol}')
    print(f'แถว 07 (v1.0.0 ตรง): {s100}')
    print(f'แถว 07 (v1.0.1 ตรง): {s101}')


if __name__ == '__main__':
    sys.exit(main())

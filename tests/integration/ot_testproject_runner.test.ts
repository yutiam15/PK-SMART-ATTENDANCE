// คำสั่ง 038/2569 — ทดสอบด่านตรวจและขั้นตอนที่ workflow ot-testproject ใช้ (สภาพแวดล้อมจำลอง: PostgreSQL ในเครื่อง)
// - guard.sh: ผู้สั่งไม่ได้รับอนุญาต · คำยืนยัน/commit ผิด · Project ID ผิด · Secret ผิดรูปแบบ/เป็นของ Production
// - db.sh  : เชื่อมต่อไม่ได้ · ฐานที่ไม่มีเครื่องหมาย (จำลอง Production) · เครื่องหมายเป็นของโครงการอื่น · ติดตั้งต่อจากจุดที่ล้มได้
//            ตรวจรับซ้ำได้ · ข้อผิดพลาดระหว่างทาง → ย้อนกลับทั้งธุรกรรม · ล้างบัญชีตรวจผลได้ และ FAIL เมื่อไม่สะอาด
// - workflow: เริ่มได้ทาง workflow_dispatch เท่านั้น · งานที่รันโค้ดจาก PR ไม่ได้รับ Secret ฐานข้อมูล
// - handoff.sh: รหัสผ่านชั่วคราวส่งถึงงาน E2E แบบเข้ารหัส ไม่ผ่าน log/job outputs (ตรวจรับก่อน merge PR #26)
import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const REF = 'abcdefghijklmnopqrst';
const OTHER_REF = 'zyxwvutsrqponmlkjihg';
const PROD = 'ldtzsacbkaoolyyvfyhw';
const SHA = '514e258fb9a384ed8323dc29b2499c35d993e5f3';
const POOL = (ref: string, pw = 'S3cret-Test-Pw') => `postgresql://postgres.${ref}:${pw}@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`;
const PUB = 'sb_publishable_TestOnlyKey123';
const jwt = (claims: object) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const TMP = mkdtempSync(join(tmpdir(), 'pksa-runner-'));
const DB = 'pksa_ot_runner';
const PRODLIKE = 'pksa_ot_prodlike';
const local = (db: string) => `postgresql://${process.env.PGUSER ?? 'postgres'}@/${db}?host=${encodeURIComponent(process.env.PGHOST ?? '/tmp')}&port=${process.env.PGPORT ?? '5432'}`;
const psql = (db: string, q: string) => execFileSync('psql', ['-X', '-q', '-At', '-d', db, '-c', q], { encoding: 'utf8' }).trim();

const sh = (script: string, args: string[], env: Record<string, string | undefined>) => {
  const r = spawnSync('bash', [`scripts/ot-testproject/${script}`, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, PGPASSWORD: process.env.PGPASSWORD, ...env } as NodeJS.ProcessEnv });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
// สคริปต์ที่ workflow ใช้จาก main — ต้องอยู่ใน PR ตัวเริ่มงาน (#26) ครบทุกไฟล์
const RUNNER_SCRIPTS = ['db.sh', 'e2e-summary.mjs', 'evidence.mjs', 'guard.sh', 'handoff.sh'];
const AUTH = { GH_REF: 'refs/heads/main', OWNER: 'owner-login', ACTOR: 'owner-login', TRIGGERING_ACTOR: 'owner-login', SHA, CONFIRM: `RUN-OT-TEST-${SHA.slice(0, 7)}`, PR_HEAD_SHA: SHA };
const CONN = { REF, DB_URL: POOL(REF), PUB };
const db = (stage: string, env: Record<string, string> = {}) =>
  sh('db.sh', [stage], { DB_URL: local(DB), REF, SQL_DIR: 'supabase/testproject', OUT: join(TMP, 'out'), PGCONNECT_TIMEOUT: '3', ...env });
const residue = (d = DB) => psql(d, `select (select count(*) from public.ot_orders) || '/' || (select count(*) from public.ot_slots) || '/' || (select count(*) from public.ot_events) || '/' || (select count(*) from public.ot_reviews)`);

beforeAll(() => {
  for (const d of [DB, PRODLIKE]) psql('postgres', `drop database if exists ${d} with (force)`);
  psql('postgres', `create database ${DB}`);
  execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', DB, '-f', 'supabase/local/00_supabase_stub.sql']);
  // ส่วนของ Supabase Auth ที่สคริปต์ CI ใช้ (stub ในเครื่องมีเฉพาะที่แอปใช้)
  psql(DB, `alter table auth.users add column if not exists encrypted_password text, add column if not exists email_confirmed_at timestamptz,
    add column if not exists aud text, add column if not exists role text, add column if not exists instance_id uuid,
    add column if not exists raw_user_meta_data jsonb, add column if not exists confirmation_token text, add column if not exists recovery_token text,
    add column if not exists email_change_token_new text, add column if not exists email_change text, add column if not exists updated_at timestamptz`);
  psql(DB, `create table if not exists auth.identities (id uuid primary key default gen_random_uuid(), provider_id text not null, user_id uuid not null references auth.users(id),
    identity_data jsonb not null, provider text not null, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz, unique (provider_id, provider))`);
  psql(DB, `create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id))`);
  psql(DB, `create table if not exists auth.refresh_tokens (id bigserial primary key, token text, user_id varchar(255), session_id uuid)`);
  // จำลอง Production: มีตารางระบบครบ แต่ไม่มีเครื่องหมายโครงการทดสอบ
  execFileSync('bash', ['scripts/local-db.sh', PRODLIKE], { stdio: 'pipe', env: process.env });
}, 180_000);
afterAll(() => { for (const d of [DB, PRODLIKE]) psql('postgres', `drop database if exists ${d} with (force)`); rmSync(TMP, { recursive: true, force: true }); });

describe('guard.sh authorize — ผู้สั่งและ commit', () => {
  it('เจ้าของโครงการ + คำยืนยันถูก + commit = head ของ PR → ผ่าน', () => {
    const r = sh('guard.sh', ['authorize'], AUTH);
    expect(r).toMatchObject({ code: 0 });
    expect(r.out).toContain('PASS: ผู้สั่ง = เจ้าของโครงการ');
  });
  it.each([
    ['สั่งจาก branch อื่น', { GH_REF: 'refs/heads/claude/ot-module' }, /ต้องสั่งจาก workflow บน main/],
    ['ผู้อื่นสั่ง (ไม่ได้รับอนุญาต)', { ACTOR: 'someone-else', TRIGGERING_ACTOR: 'someone-else' }, /ไม่ใช่เจ้าของโครงการ/],
    ['ผู้อื่นกด Re-run งานของเจ้าของ', { TRIGGERING_ACTOR: 'someone-else' }, /ไม่ใช่เจ้าของโครงการ/],
    ['SHA สั้น', { SHA: SHA.slice(0, 7), CONFIRM: `RUN-OT-TEST-${SHA.slice(0, 7)}` }, /SHA เต็ม 40/],
    ['คำยืนยันผิด', { CONFIRM: 'RUN-OT-TEST' }, /คำยืนยันไม่ถูกต้อง/],
    ['commit ไม่ใช่ head ของ PR', { PR_HEAD_SHA: 'f'.repeat(40) }, /ไม่ใช่ commit ล่าสุดของ PR/],
    ['อ่าน head ของ PR ไม่ได้', { PR_HEAD_SHA: '' }, /ไม่ใช่ commit ล่าสุดของ PR/],
  ])('%s → STOP', (_n, over, msg) => {
    const r = sh('guard.sh', ['authorize'], { ...AUTH, ...over });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(msg);
    expect(r.out).toContain('หยุดทั้งหมด');
  });
});

describe('guard.sh connection — Project ID และ Secret', () => {
  it('Session pooler ของโครงการทดสอบ + Publishable key → ผ่าน · ไม่พิมพ์รหัสผ่าน', () => {
    const r = sh('guard.sh', ['connection'], CONN);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('S3cret-Test-Pw');
    expect(r.out).not.toContain(REF);   // แสดงเพียงบางส่วน
  });
  it('anon JWT ของโครงการทดสอบ → ผ่าน', () => {
    expect(sh('guard.sh', ['connection'], { ...CONN, PUB: jwt({ role: 'anon', ref: REF }) }).code).toBe(0);
  });
  it.each([
    ['ไม่ได้ตั้ง Project ID', { REF: '' }, /SUPABASE_TEST_REF/],
    ['Project ID ผิดรูปแบบ', { REF: 'ABC' }, /SUPABASE_TEST_REF/],
    ['Project ID เป็นของ Production', { REF: PROD, DB_URL: POOL(PROD) }, /เป็นของ Production/],
    ['สายเชื่อมต่อเป็นของโครงการอื่น (Project ID ไม่ตรง)', { DB_URL: POOL(OTHER_REF) }, /ไม่ใช่ Session pooler ของโครงการ/],
    ['สายเชื่อมต่อเป็นของ Production', { DB_URL: POOL(PROD) }, /มีค่าของ Production/],
    ['ใช้ Direct connection แทน Session pooler', { DB_URL: `postgresql://postgres:pw@db.${REF}.supabase.co:5432/postgres` }, /ไม่ใช่ Session pooler/],
    ['โฮสต์ปลอมที่ไม่ใช่ Supabase', { DB_URL: `postgresql://postgres.${REF}:pw@evil.example.com:5432/postgres` }, /ไม่ใช่ Session pooler/],
    ['ไม่ได้ตั้ง Secret ฐานข้อมูล', { DB_URL: '' }, /SUPABASE_TEST_DB_URL/],
    ['ไม่ได้ตั้งคีย์หน้าเว็บ', { PUB: '' }, /SUPABASE_TEST_PUBLISHABLE_KEY/],
    ['ใส่ Secret key แทน Publishable key', { PUB: 'sb_secret_abc' }, /เป็น Secret key/],
    ['ใส่ service_role JWT', { PUB: jwt({ role: 'service_role', ref: REF }) }, /ไม่ใช่ anon key ของโครงการทดสอบ/],
    ['anon JWT ของโครงการอื่น', { PUB: jwt({ role: 'anon', ref: OTHER_REF }) }, /ไม่ใช่ anon key ของโครงการทดสอบ/],
  ])('%s → STOP', (_n, over, msg) => {
    const r = sh('guard.sh', ['connection'], { ...CONN, ...over });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(msg);
    expect(r.out).not.toContain('S3cret-Test-Pw');
  });
});

describe('db.sh — ฐานข้อมูลจำลอง', () => {
  it('Secret ไม่ถูกต้อง/เชื่อมต่อไม่ได้ → STOP ก่อนทำอะไร', () => {
    const r = db('install', { DB_URL: 'postgresql://postgres:wrong@127.0.0.1:1/postgres' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/เชื่อมต่อฐานข้อมูลไม่ได้/);
    expect(r.out).not.toContain('wrong');
  });

  it('จำลอง Production (มีตารางระบบ ไม่มีเครื่องหมาย) → ทุกขั้น STOP และไม่สร้างอะไร', () => {
    for (const st of ['install', 'accept', 'login', 'logout']) {
      const r = db(st, { DB_URL: local(PRODLIKE), PW_FILE: join(TMP, 'pw-prod') });
      expect(r.code, st).toBe(1);
      expect(r.out, st).toMatch(/ไม่มีเครื่องหมายโครงการทดสอบ/);
    }
    expect(psql(PRODLIKE, `select to_regnamespace('pksa_testproject') is null`)).toBe('t');
    expect(existsSync(join(TMP, 'pw-prod'))).toBe(false);
  });

  it('ล้มกลางการติดตั้ง (ไฟล์ 3 ผิดพลาด) → ไฟล์ 3 ย้อนกลับทั้งหมด · แก้แล้วติดตั้งต่อจากจุดเดิมได้', () => {
    const broken = join(TMP, 'broken');
    cpSync('supabase/testproject', broken, { recursive: true });
    const f3 = join(broken, '3_schema_device_kiosk_ot.sql');
    writeFileSync(f3, readFileSync(f3, 'utf8').replace(/\ncommit;\s*$/, `\nselect 1/0;\ncommit;\n`));
    const r = db('install', { SQL_DIR: broken });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/ไฟล์ 3_schema_device_kiosk_ot.sql ไม่สำเร็จ/);
    expect(r.out).toContain('division by zero');
    // ไฟล์ 1–2 สำเร็จแล้ว (commit แยก) · ไฟล์ 3 ไม่เหลือแม้แต่ตารางเดียว
    expect(psql(DB, `select to_regclass('public.leave_requests') is not null`)).toBe('t');
    expect(psql(DB, `select (to_regnamespace('ot') is null) and (to_regclass('public.ot_events') is null) and (to_regclass('public.kiosk_devices') is null) and (to_regclass('public.device_passes') is null)`)).toBe('t');
    const ok = db('install');
    expect(ok.code).toBe(0);
    expect(ok.out).toContain('PASS: ติดตั้งครบ');
    expect(ok.out).not.toContain('== 1_schema_base.sql');      // ไม่ติดตั้งซ้ำ
    expect(ok.out).toContain('== 3_schema_device_kiosk_ot.sql');
    expect(psql(DB, `select project_ref from pksa_testproject.identity`)).toBe(REF);
  }, 120_000);

  it('เครื่องหมายเป็นของโครงการอื่น (Project ID ผิด) → STOP ทุกขั้น', () => {
    for (const st of ['install', 'accept', 'logout']) {
      const r = db(st, { REF: OTHER_REF });
      expect(r.code, st).toBe(1);
      expect(r.out, st).toMatch(/เครื่องหมายในฐานข้อมูลเป็นของโครงการอื่น/);
    }
  });

  it('ตรวจรับรันซ้ำได้ (3 รอบ รวมรอบที่ระบบถูกเปิดค้างไว้จาก E2E) · ไม่มีข้อมูลค้าง', () => {
    for (let k = 0; k < 3; k++) {
      if (k === 2) psql(DB, `insert into public.ot_settings(organization_id, enabled) values ('10000000-0000-4000-a000-000000000001', true)`);
      const r = db('accept');
      expect(r.code, r.out).toBe(0);
      expect(r.out).toMatch(/PASS: ผ่าน 33\/33 ข้อ/);
      expect(residue()).toBe('0/0/0/0');
    }
    expect(psql(DB, `select enabled from public.ot_settings`)).toBe('t');   // สถานะเดิมของโครงการไม่ถูกเปลี่ยน
    psql(DB, `delete from public.ot_settings`);
  }, 60_000);

  it('ข้อผิดพลาดระหว่างตรวจรับ (ถูกยกเลิกกลางคัน) → ย้อนกลับทั้งธุรกรรม ไม่มีข้อมูลค้าง', () => {
    // หน่วงหลังบันทึกการลงเวลา แล้วตั้ง statement_timeout ให้ถูกยกเลิกขณะมีคำสั่ง/ช่วงเวลา/การลงเวลาแล้ว
    psql(DB, `create function public.zz_slow() returns trigger language plpgsql as $$ begin perform pg_sleep(1.5); return new; end $$;
      create trigger zz_slow after insert on public.ot_events for each row execute function public.zz_slow()`);
    const r = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB, '-f', 'supabase/testproject/5_ot_acceptance.sql'],
      { encoding: 'utf8', env: { ...process.env, PGOPTIONS: '-c statement_timeout=1000' } });
    psql(DB, `drop trigger zz_slow on public.ot_events; drop function public.zz_slow()`);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/statement timeout|canceling statement/);
    expect(residue()).toBe('0/0/0/0');
    expect(psql(DB, `select count(*) from public.ot_settings`)).toBe('0');
  }, 30_000);

  it('ตัวควบคุมเชิงลบ: ปิด RLS ของตารางลงเวลา → ตรวจรับรายงาน FAIL (ไม่ใช่ผ่านเสมอ) · ไม่มีข้อมูลค้าง', () => {
    psql(DB, `alter table public.ot_events disable row level security`);
    const r = db('accept');
    psql(DB, `alter table public.ot_events enable row level security`);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/STOP: ตรวจรับฐานข้อมูลไม่ผ่าน/);
    const rows = readFileSync(join(TMP, 'out', 'acceptance.psv'), 'utf8').trim().split('\n').map((l) => l.split('|'));
    expect(rows.find((x) => x[0] === '1')![2]).toBe('FAIL');
    expect(rows.find((x) => x[0] === '100')![2]).toBe('FAIL');
    expect(residue()).toBe('0/0/0/0');
  });

  it('ตั้งรหัสผ่านชั่วคราว: เขียนลงไฟล์สิทธิ์ 600 ไม่พิมพ์ออกจอ · 4 บัญชี', () => {
    const pwFile = join(TMP, 'pw');
    const r = db('login', { PW_FILE: pwFile });
    expect(r.code, r.out).toBe(0);
    const pw = readFileSync(pwFile, 'utf8');
    expect(pw).toMatch(/^Ot-[0-9a-f]{48}$/);
    expect(statSync(pwFile).mode & 0o777).toBe(0o600);
    expect(r.out).not.toContain(pw);
    expect(readFileSync(join(TMP, 'out', 'db.log'), 'utf8')).not.toContain(pw);
    expect(psql(DB, `select count(*) from auth.users where encrypted_password = extensions.crypt('${pw}', encrypted_password)`)).toBe('4');
  });

  it('ล้างบัญชี: ลบรหัสผ่าน/session/token/identity และยืนยันผล (CLEANUP_OK)', () => {
    psql(DB, `insert into auth.sessions(user_id) select id from auth.users where email like 'staff1@%';
      insert into auth.refresh_tokens(token, user_id) select 'tok', id::text from auth.users where email like 'staff1@%'`);
    const r = db('logout');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/CLEANUP_OK: บัญชีสาธิต 7 บัญชี: รหัสผ่านว่าง 0 ค้าง · session\/token\/identity 0 ค้าง/);
    expect(psql(DB, `select (select count(*) from auth.users where coalesce(encrypted_password,'') <> '') + (select count(*) from auth.sessions) + (select count(*) from auth.refresh_tokens) + (select count(*) from auth.identities)`)).toBe('0');
  });

  it('ล้างบัญชีไม่สำเร็จ (มีสิ่งขัดขวางการล้างรหัสผ่าน) → CLEANUP_FAIL และ exit ≠ 0', () => {
    db('login', { PW_FILE: join(TMP, 'pw2') });
    psql(DB, `create function public.zz_keep_pw() returns trigger language plpgsql as $$ begin new.encrypted_password := old.encrypted_password; return new; end $$;
      create trigger zz_keep_pw before update on auth.users for each row execute function public.zz_keep_pw()`);
    const bad = db('logout');
    psql(DB, `drop trigger zz_keep_pw on auth.users; drop function public.zz_keep_pw()`);
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/CLEANUP_FAIL: ยังเหลือรหัสผ่าน 4 บัญชี/);
    expect(bad.out).toMatch(/STOP: ไฟล์ ci_demo_logout.sql ไม่สำเร็จ/);
    const ok = db('logout');                                   // แก้สาเหตุแล้วล้างซ้ำได้
    expect(ok.code, ok.out).toBe(0);
  });
});

describe('workflow ot-testproject.yml — โครงสร้างความปลอดภัย', () => {
  const wf = readFileSync('.github/workflows/ot-testproject.yml', 'utf8');
  const job = (name: string) => wf.split(/\n {2}(?=[a-z0-9-]+:\n)/).find((b) => b.startsWith(`${name}:`)) ?? '';
  it('เริ่มได้ทาง workflow_dispatch เท่านั้น (ไม่มี pull_request / push / label)', () => {
    expect(wf).toMatch(/\non:\n {2}workflow_dispatch:/);
    expect(wf).not.toMatch(/^\s*(pull_request|pull_request_target|push|schedule|workflow_run):/m);
  });
  it('Secret ฐานข้อมูลอยู่เฉพาะงาน db-prepare/db-cleanup ซึ่งใช้ Environment supabase-test และไม่รันโค้ดจาก PR', () => {
    for (const j of ['db-prepare', 'db-cleanup']) {
      const b = job(j);
      expect(b, j).toContain('environment: supabase-test');
      expect(b, j).toContain('secrets.SUPABASE_TEST_DB_URL');
      expect(b, j).toMatch(/ref: main, persist-credentials: false/);
      expect(b, j).not.toMatch(/npm |npx |setup-node|node scripts/);
      expect(b, j).toContain('git archive "$INPUT_SHA" supabase/testproject');
    }
    expect(wf.match(/secrets\.SUPABASE_TEST_DB_URL/g)).toHaveLength(2);
    expect(wf).not.toMatch(/secrets\.(SUPABASE_ACCESS_TOKEN|GITHUB_TOKEN|[A-Z_]*SERVICE_ROLE)/);
  });
  it('งาน e2e (รันโค้ดจาก PR) ไม่ผูก Environment และไม่อ้าง Secret ใด ๆ · รับรหัสผ่านแบบเข้ารหัสด้วยสคริปต์จาก main ก่อนนำโค้ด PR เข้าเครื่อง', () => {
    const b = job('e2e');
    expect(b).not.toContain('environment:');
    expect(b).not.toContain('secrets.');
    const order = ['ref: main, persist-credentials: false, path: trusted', 'handoff.sh keygen', 'handoff.sh wait', 'handoff.sh open', 'rm -rf trusted', "ref: '${{ inputs.sha }}'", 'npm ci'].map((t) => b.indexOf(t));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
  });
  it('รหัสผ่านชั่วคราวไม่ผ่าน job outputs / env ของขั้นใด ๆ (ค่าเหล่านั้นถูกพิมพ์ใน log สาธารณะ)', () => {
    expect(wf).not.toMatch(/demo_pw|outputs\.pw\b|outputs\.ref\b|outputs\.pub\b|DEMO_PASSWORD:/);
    expect(wf.match(/^\s+[a-z_]+: \$\{\{ steps\.[^}]+\}\}$/gm)).toEqual(['      login_attempted: ${{ steps.login.outputs.attempted }}']);
    expect(job('db-prepare').indexOf('handoff.sh wait')).toBeLessThan(job('db-prepare').indexOf('db.sh login'));
    expect(job('db-prepare')).toMatch(/db\.sh login\n\s+bash scripts\/ot-testproject\/handoff\.sh seal/);
  });
  it('สคริปต์ที่ workflow เรียกจาก main มีอยู่จริงครบ และเป็นชุดเดียวกับที่ PR ตัวเริ่มงาน (#26) นำเข้า main', () => {
    const refs = [...new Set([...wf.matchAll(/scripts\/ot-testproject\/([\w.-]+)/g)].map((m) => m[1]))].sort();
    expect(refs).toEqual(RUNNER_SCRIPTS);
    for (const f of refs) expect(existsSync(`scripts/ot-testproject/${f}`), f).toBe(true);
    // e2e-summary.mjs ต้องใช้ฉบับจาก main (คัดลอกก่อนนำโค้ด PR เข้าเครื่อง) ไม่ใช่ฉบับใน commit ที่ทดสอบ
    expect(job('e2e')).toContain('cp trusted/scripts/ot-testproject/e2e-summary.mjs "$RUNNER_TEMP/ot-e2e-summary.mjs"');
    expect(job('e2e')).toContain('node "$RUNNER_TEMP/ot-e2e-summary.mjs"');
    expect(job('e2e').indexOf('cp trusted/')).toBeLessThan(job('e2e').indexOf('handoff.sh wait'));
    expect(job('e2e')).toContain('[[ -f evidence/e2e-live-results.json ]] || {');
    // ไฟล์จาก commit ที่ทดสอบ (PR #25): SQL + Playwright live config/spec
    for (const f of ['supabase/testproject/1_schema_base.sql', 'supabase/testproject/5_ot_acceptance.sql', 'supabase/testproject/ci_demo_login.sql', 'supabase/testproject/ci_demo_logout.sql', 'playwright.live.config.ts', 'tests/e2e-live/ot-live.spec.ts']) expect(existsSync(f), f).toBe(true);
  });
  it('ค่า inputs ไม่ถูกแทรกลงในสคริปต์ run โดยตรง (ส่งผ่าน env / with เท่านั้น)', () => {
    const lines = wf.split('\n').filter((l) => l.includes('${{ inputs.'));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l, l).toMatch(/^\s+(SHA|INPUT_SHA|CONFIRM): \$\{\{ inputs\.(sha|confirm) \}\}$|^\s+with: \{ ref: '\$\{\{ inputs\.sha \}\}', persist-credentials: false \}$/);
  });
  it('ตรวจสิทธิ์ผู้สั่งก่อนทุกงาน · ล้างบัญชีทำเสมอเมื่อเคยตั้งรหัสผ่าน · หลักฐานไม่ส่งค่า outputs ทั้งก้อน', () => {
    expect(job('db-prepare')).toContain('needs: authorize');
    expect(job('authorize')).toContain('guard.sh authorize');
    expect(job('db-cleanup')).toContain("if: always() && needs.db-prepare.outputs.login_attempted == 'true'");
    expect(wf).not.toContain('toJSON(needs)');
  });
});

describe('หลักฐาน — e2e-summary.mjs / evidence.mjs', () => {
  it('สรุป E2E เก็บเฉพาะชื่อขั้น/ผล (ไม่มีข้อความ error) · หลักฐานมี SHA ผลตรวจรับ และผลล้างบัญชี', () => {
    const a = join(TMP, 'artifacts'); const pw = 'Ot-SECRET-PASSWORD-SHOULD-NOT-APPEAR';
    cpSync('supabase/testproject', join(TMP, 'unused'), { recursive: true });
    execFileSync('mkdir', ['-p', join(a, 'ot-db-prepare/evidence'), join(a, 'ot-e2e/screens'), join(a, 'ot-db-cleanup')]);
    writeFileSync(join(a, 'ot-db-prepare/evidence/acceptance.psv'), `0|ยืนยันตัวตนโครงการทดสอบ|PASS|Project ID ${REF}\n1|โครงสร้าง|PASS|ผ่าน\n100|สรุป|PASS|ผ่าน 33/33 ข้อ\n`);
    writeFileSync(join(a, 'ot-db-prepare/sql-sha256.txt'), `${'a'.repeat(64)}  approved/supabase/testproject/1_schema_base.sql\n`);
    writeFileSync(join(a, 'ot-db-cleanup/db.log'), 'PASS: x\nCLEANUP_OK: บัญชีสาธิต 7 บัญชี: รหัสผ่านว่าง 0 ค้าง\n');
    writeFileSync(join(a, 'ot-e2e/screens/1-director-order.png'), 'png');
    const raw = join(TMP, 'raw.json');
    writeFileSync(raw, JSON.stringify({ stats: { expected: 4, unexpected: 1, skipped: 0 }, suites: [{ specs: [
      { title: '1. ผอ.', tests: [{ results: [{ status: 'passed' }] }] },
      { title: '3. สมชาย', tests: [{ results: [{ status: 'failed', error: { message: `fill("${pw}") timeout` } }] }] }] }] }));
    execFileSync('node', ['scripts/ot-testproject/e2e-summary.mjs', raw, join(a, 'ot-e2e/e2e-summary.json')]);
    const sum = readFileSync(join(a, 'ot-e2e/e2e-summary.json'), 'utf8');
    expect(sum).not.toContain(pw);
    expect(JSON.parse(sum).tests).toEqual([{ title: '1. ผอ.', status: 'passed' }, { title: '3. สมชาย', status: 'failed' }]);
    const out = join(TMP, 'EVIDENCE.md');
    execFileSync('node', ['scripts/ot-testproject/evidence.mjs', a, out], { env: { ...process.env, SHA, R_AUTHORIZE: 'success', R_PREPARE: 'success', R_E2E: 'failure', R_CLEANUP: 'success', GITHUB_STEP_SUMMARY: '' }, stdio: 'pipe' });
    const md = readFileSync(out, 'utf8');
    expect(md).toContain(SHA);
    expect(md).toContain('**PASS** — ผ่าน 33/33 ข้อ');
    expect(md).toContain('| E2E ผ่านหน้าเว็บ | ❌ failure |');
    expect(md).toContain('CLEANUP_OK');
    expect(md).toContain('1-director-order.png');
    expect(md).not.toContain(pw);
    // ล้างบัญชีไม่สำเร็จ: psql นำหน้าข้อความด้วยชื่อไฟล์/บรรทัด → หลักฐานต้องแสดง CLEANUP_FAIL ไม่ใช่ "ไม่มีผล"
    writeFileSync(join(a, 'ot-db-cleanup/db.log'), 'PASS: x\n== ci_demo_logout.sql\npsql:/tmp/tmp.Ac3R7KG49Y:38: ERROR:  CLEANUP_FAIL: ยังเหลือรหัสผ่าน 4 บัญชี และ session/token/identity 0 รายการ\nSTOP: ไฟล์ ci_demo_logout.sql ไม่สำเร็จ — หยุดทั้งหมด\n');
    execFileSync('node', ['scripts/ot-testproject/evidence.mjs', a, out], { env: { ...process.env, SHA, R_AUTHORIZE: 'success', R_PREPARE: 'success', R_E2E: 'success', R_CLEANUP: 'failure', GITHUB_STEP_SUMMARY: '' }, stdio: 'pipe' });
    const md2 = readFileSync(out, 'utf8');
    expect(md2).toContain('- CLEANUP_FAIL: ยังเหลือรหัสผ่าน 4 บัญชี');
    expect(md2).toContain('| ล้างบัญชีสาธิต + ตรวจผล | ❌ failure |');
    expect(md2).not.toContain('- ไม่มีผล');
  });
});

describe('handoff.sh — ส่งรหัสผ่านชั่วคราวแบบเข้ารหัส (ไม่ผ่าน log / job outputs)', () => {
  const H = join(TMP, 'handoff');
  const PW = `Ot-${'ab12'.repeat(12)}`;
  const KEY = join(H, 'e2e.key');
  let srv: ChildProcess | undefined;
  beforeAll(() => {
    mkdirSync(H, { recursive: true });
    writeFileSync(join(H, 'pw'), PW, { mode: 0o600 });
  });
  afterAll(() => { srv?.kill(); });
  const run = (args: string[], env: Record<string, string> = {}) => sh('handoff.sh', args, env);

  it('keygen → seal → open: ได้ค่าครบ ซ่อนใน log · กุญแจลับสิทธิ์ 600 และถูกทำลายหลังใช้ · ไฟล์ที่ส่งไม่มีรหัสผ่านแบบอ่านได้', () => {
    const k = run(['keygen', join(H, 'pub')], { HANDOFF_KEY: KEY });
    expect(k.code, k.out).toBe(0);
    expect(statSync(KEY).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(H, 'pub/handoff.pub'), 'utf8')).toContain('BEGIN PUBLIC KEY');
    const s = run(['seal', join(H, 'pub/handoff.pub'), join(H, 'sealed')], { PW_FILE: join(H, 'pw'), REF, PUB });
    expect(s.code, s.out).toBe(0);
    expect(readdirSync(join(H, 'sealed')).sort()).toEqual(['key.enc', 'payload.enc']);
    for (const f of ['key.enc', 'payload.enc']) {
      const b = readFileSync(join(H, 'sealed', f));
      expect(b.includes(PW)).toBe(false); expect(b.includes(REF)).toBe(false); expect(b.includes(PUB)).toBe(false);
    }
    expect(`${k.out}${s.out}`).not.toContain(PW);
    const envf = join(H, 'github_env');
    const o = run(['open', join(H, 'sealed'), envf], { HANDOFF_KEY: KEY });
    expect(o.code, o.out).toBe(0);
    // บรรทัดเดียวที่มีรหัสผ่านใน stdout คือคำสั่ง ::add-mask:: ซึ่ง GitHub Actions ไม่แสดงใน log
    expect(o.out.split('\n').filter((l) => l.includes(PW))).toEqual([`::add-mask::${PW}`]);
    expect(readFileSync(envf, 'utf8')).toBe(`DEMO_PASSWORD=${PW}\nVITE_SUPABASE_URL=https://${REF}.supabase.co\nVITE_SUPABASE_PUBLISHABLE_KEY=${PUB}\n`);
    expect(existsSync(KEY)).toBe(false);
  });

  it('ถอดรหัสด้วยกุญแจของ run อื่น → STOP (ข้อมูลที่ดักได้ใช้ไม่ได้)', () => {
    const other = join(H, 'other.key');
    expect(run(['keygen', join(H, 'pub2')], { HANDOFF_KEY: other }).code).toBe(0);
    const r = run(['open', join(H, 'sealed'), join(H, 'env2')], { HANDOFF_KEY: other });
    expect(r.code).toBe(1);
    expect(r.out).toContain('STOP: ถอดรหัสไม่ได้');
    expect(existsSync(join(H, 'env2'))).toBe(false);
  });

  it('ค่าผิดรูปแบบ (รหัสผ่าน/URL/คีย์) → STOP ไม่เขียนตัวแปร', () => {
    const key = join(H, 'k3.key');
    run(['keygen', join(H, 'pub3')], { HANDOFF_KEY: key });
    writeFileSync(join(H, 'badpw'), 'short\nINJECT=1');
    expect(run(['seal', join(H, 'pub3/handoff.pub'), join(H, 's3')], { PW_FILE: join(H, 'badpw'), REF, PUB }).code).toBe(0);
    const r = run(['open', join(H, 's3'), join(H, 'env3')], { HANDOFF_KEY: key });
    expect(r.code).toBe(1);
    expect(r.out).toContain('STOP: รหัสผ่านชั่วคราวผิดรูปแบบ');
    expect(existsSync(join(H, 'env3'))).toBe(false);
    expect(run(['seal', join(H, 'pub3/handoff.pub'), join(H, 's4')], { PW_FILE: join(H, 'missing'), REF, PUB }).out).toContain('STOP: ไม่มีรหัสผ่านชั่วคราว');
  });

  // GitHub API จำลอง: artifact ปรากฏหลังถามครั้งที่ N · ไฟล์ดาวน์โหลดผ่าน redirect ไปที่เก็บภายนอก
  const startApi = async (dir: string) => {
    const js = join(dir, 'api.mjs');
    writeFileSync(js, `import http from 'node:http'; import fs from 'node:fs';
const [dir, after, jobStatus] = process.argv.slice(2); let n = 0;
const s = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  fs.appendFileSync(dir + '/req.log', q.method + ' ' + u.pathname + ' auth=' + (q.headers.authorization ? 'yes' : 'no') + '\\n');
  const json = (o) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };
  if (u.pathname.endsWith('/runs/77/artifacts')) { n++; return json({ artifacts: n > Number(after) && u.searchParams.get('name') === 'ot-handoff-sealed-1' ? [{ id: 5, expired: false }] : [] }); }
  if (u.pathname.endsWith('/runs/77/attempts/1/jobs')) return json({ jobs: [{ name: 'db-prepare', status: jobStatus }] });
  if (u.pathname.endsWith('/artifacts/5/zip')) { r.statusCode = 302; r.setHeader('location', 'http://127.0.0.1:' + s.address().port + '/blob/5'); return r.end(); }
  if (u.pathname === '/blob/5') return fs.createReadStream(dir + '/a.zip').pipe(r);
  r.statusCode = 404; r.end();
});
s.listen(0, '127.0.0.1', () => console.log('PORT ' + s.address().port));`);
    return js;
  };
  const api = async (dir: string, after: number, jobStatus: string) => {
    srv?.kill();
    rmSync(join(dir, 'req.log'), { force: true });
    const p = spawn('node', [join(dir, 'api.mjs'), dir, String(after), jobStatus]);
    srv = p;
    const port = await new Promise<string>((ok) => p.stdout!.on('data', (d) => { const m = /PORT (\d+)/.exec(String(d)); if (m) ok(m[1]); }));
    return { GH_TOKEN: 'ghs_TEST_ONLY', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '77', GITHUB_RUN_ATTEMPT: '1', GITHUB_API_URL: `http://127.0.0.1:${port}`, HANDOFF_POLL: '0.2' };
  };

  it('wait: รอจน artifact ปรากฏ แล้วดาวน์โหลดโดยไม่ส่ง Token ไปที่เก็บภายนอก', async () => {
    const d = join(H, 'api1'); mkdirSync(d, { recursive: true }); await startApi(d);
    execFileSync('zip', ['-q', '-j', join(d, 'a.zip'), join(H, 'sealed/key.enc'), join(H, 'sealed/payload.enc')]);
    const env = await api(d, 2, 'in_progress');
    const r = run(['wait', 'ot-handoff-sealed-1', join(d, 'got'), 'db-prepare', '30'], env);
    expect(r.code, r.out).toBe(0);
    expect(readdirSync(join(d, 'got')).sort()).toEqual(['key.enc', 'payload.enc']);
    const log = readFileSync(join(d, 'req.log'), 'utf8');
    expect(log.match(/runs\/77\/artifacts auth=yes/g)!.length).toBe(3);
    expect(log).toContain('GET /blob/5 auth=no');
    expect(r.out).not.toContain('ghs_TEST_ONLY');
  });

  it('wait: งานต้นทางจบโดยไม่ส่ง artifact → STOP ทันที · รอเกินเวลา → STOP', async () => {
    const d = join(H, 'api1');
    let r = run(['wait', 'ot-handoff-sealed-1', join(d, 'x'), 'db-prepare', '30'], await api(d, 999, 'completed'));
    expect(r.code).toBe(1);
    expect(r.out).toContain('STOP: งาน db-prepare จบแล้วแต่ไม่ได้ส่ง ot-handoff-sealed-1');
    r = run(['wait', 'ot-handoff-sealed-1', join(d, 'x'), 'db-prepare', '1'], await api(d, 999, 'in_progress'));
    expect(r.code).toBe(1);
    expect(r.out).toContain('STOP: รอ ot-handoff-sealed-1 เกิน 1 วินาที');
  });
});

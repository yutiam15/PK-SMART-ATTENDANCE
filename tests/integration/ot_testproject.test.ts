// ชุด SQL ติดตั้ง/ตรวจรับระบบ OT บน Supabase โครงการทดสอบ (supabase/testproject) · คำสั่ง 037/2569 + คำสั่งตรวจรับเพิ่มเติม PR #25
// - ไฟล์ตรงกับ scripts/build-ot-testproject.py (ไม่มีใครแก้มือ)
// - ยืนยันตัวตนเชิงบวก: ไฟล์ 1 สร้างเครื่องหมาย pksa_testproject.identity ได้เฉพาะในโครงการว่าง + Project ID ที่ไม่ใช่ Production
//   ไฟล์ 2–5 และ CI ต้องพบเครื่องหมายนี้ (Production ไม่มี) — ไม่ได้อาศัยแค่ "ไม่มีผู้ใช้จริง"
// - ฐานข้อมูลว่าง (จำลองโครงการใหม่) → ไฟล์ 1–4 สำเร็จ → ไฟล์ 5 ผ่านทุกข้อและย้อนกลับข้อมูลทดสอบ · รันซ้ำได้
// - ด่านหยุด: STOP ทุกกรณีไม่เปลี่ยนแปลงข้อมูล
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DBNAME = 'pksa_ot_tp';
const DIR = 'supabase/testproject';
const TEST_REF = 'abcdefghijklmnopqrst';
const PROD_REF = 'ldtzsacbkaoolyyvfyhw';
const ALL = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const FILES = ALL.filter((f) => /^\d_/.test(f));
const TMP = mkdtempSync(join(tmpdir(), 'pksa-tp-'));
const psql = (args: string[]) => execFileSync('psql', ['-X', '-q', '-At', '-F', ' | ', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sql = (q: string) => psql(['-d', DBNAME, '-c', q]).trim();
const run = (f: string, ref: string | null = TEST_REF, vars: string[] = []) => {
  let body = readFileSync(`${DIR}/${f}`, 'utf8');
  if (ref) body = body.replaceAll('__TEST_PROJECT_REF__', ref);
  const p = join(TMP, f); writeFileSync(p, body);
  try { return { ok: true, out: psql(['-v', 'ON_ERROR_STOP=1', ...vars, '-d', DBNAME, '-f', p]) }; }
  catch (e: any) { return { ok: false, out: String(e.stderr) }; }
};
const accept = () => run(FILES[4]).out.trim().split('\n').map((l) => l.split(' | '));
const HALT = 'หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป';

beforeAll(() => {
  psql(['-d', 'postgres', '-c', `drop database if exists ${DBNAME} with (force)`, '-c', `create database ${DBNAME}`]);
  psql(['-v', 'ON_ERROR_STOP=1', '-d', DBNAME, '-f', 'supabase/local/00_supabase_stub.sql']);
  // คอลัมน์/ตารางของ Supabase Auth ที่ ci_demo_login.sql ใช้ (stub ในเครื่องมีเฉพาะที่แอปใช้)
  sql(`alter table auth.users add column if not exists encrypted_password text, add column if not exists email_confirmed_at timestamptz,
    add column if not exists aud text, add column if not exists role text, add column if not exists instance_id uuid,
    add column if not exists raw_user_meta_data jsonb, add column if not exists confirmation_token text, add column if not exists recovery_token text,
    add column if not exists email_change_token_new text, add column if not exists email_change text, add column if not exists updated_at timestamptz`);
  sql(`create table if not exists auth.identities (id uuid primary key default gen_random_uuid(), provider_id text not null, user_id uuid not null references auth.users(id),
    identity_data jsonb not null, provider text not null, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz, unique (provider_id, provider))`);
}, 60_000);
afterAll(() => { psql(['-d', 'postgres', '-c', `drop database if exists ${DBNAME} with (force)`]); });

describe('ชุด SQL โครงการทดสอบ', () => {
  it('ไฟล์ตรงกับสคริปต์สร้าง (ติดตั้ง 5 ไฟล์ + CI 2 ไฟล์) · ทุกไฟล์สั่งให้หยุดเมื่อเห็น STOP/Error', () => {
    const before = ALL.map((f) => readFileSync(`${DIR}/${f}`, 'utf8'));
    execFileSync('python3', ['scripts/build-ot-testproject.py'], { stdio: 'pipe' });
    expect(FILES).toHaveLength(5);
    expect(ALL).toEqual([...FILES, 'ci_demo_login.sql', 'ci_demo_logout.sql']);
    expect(ALL.map((f) => readFileSync(`${DIR}/${f}`, 'utf8'))).toEqual(before);
    for (const f of FILES) expect(readFileSync(`${DIR}/${f}`, 'utf8'), f).toContain('ถ้าผลเป็น STOP หรือ Error: หยุดการติดตั้งทั้งหมด');
  });

  it('ไฟล์ 1: ไม่ใส่ Project ID หรือใส่ของ Production → หยุด', () => {
    expect(run(FILES[0], null).out).toMatch(/STOP: ยังไม่ได้ใส่ Project ID/);
    expect(run(FILES[0], 'short').out).toMatch(/STOP: ยังไม่ได้ใส่ Project ID/);
    expect(run(FILES[0], PROD_REF).out).toMatch(/STOP: Project ID ที่ใส่เป็นของ Production/);
    expect(sql(`select to_regnamespace('pksa_testproject') is null and to_regclass('public.organizations') is null`)).toBe('t');
  });

  it('ไฟล์ 2–5 และสคริปต์ CI ก่อนมีเครื่องหมายโครงการทดสอบ → หยุด', () => {
    for (const f of [...FILES.slice(1), 'ci_demo_logout.sql']) {
      const r = run(f);
      expect(r.ok, f).toBe(false);
      expect(r.out, f).toMatch(/STOP: ไม่พบเครื่องหมายยืนยันโครงการทดสอบ/);
      expect(r.out, f).toContain(HALT);
    }
  });

  it('ฐานว่าง → ไฟล์ 1–4 สำเร็จตามลำดับ แสดง Project ID ให้เทียบ · รันซ้ำแต่ละไฟล์ → หยุด', () => {
    for (const [i, f] of FILES.slice(0, 4).entries()) {
      const r = run(f);
      expect(r, f).toMatchObject({ ok: true });
      expect(r.out).toContain(`OK: ไฟล์ ${i + 1} เสร็จ · โครงการทดสอบ ${TEST_REF}`);
      const again = run(f);
      expect(again.ok).toBe(false);
      expect(again.out).toMatch(/STOP: โครงการนี้ติดตั้งไฟล์ \d ไปแล้ว/);
    }
    expect(sql(`select project_ref from pksa_testproject.identity`)).toBe(TEST_REF);
    expect(sql(`select has_schema_privilege('authenticated','pksa_testproject','usage') or has_schema_privilege('anon','pksa_testproject','usage')`)).toBe('f');
    expect(sql(`select count(*) from auth.users where email not like '%@demo.pksa.invalid'`)).toBe('0');
    expect(sql(`select string_agg(code, ',' order by code) from public.organizations where is_demo`)).toBe('DEMO-OTHER,DEMO-SGB');
  }, 120_000);

  it('ไฟล์ 5 ตรวจรับ: ยืนยันตัวตนโครงการ + ผ่านทุกข้อ · ย้อนกลับข้อมูลทดสอบ · รันซ้ำได้ผลเดิม', () => {
    for (let k = 0; k < 2; k++) {
      const rows = accept();
      expect(rows[0].slice(0, 3)).toEqual(['0', expect.stringContaining('ยืนยันตัวตนโครงการทดสอบ'), 'PASS']);
      expect(rows[0][3]).toContain(TEST_REF);
      expect(rows.length).toBeGreaterThanOrEqual(30);
      expect(rows.filter((r) => r[2] !== 'PASS')).toEqual([]);
      expect(rows.at(-1)!.slice(0, 3)).toEqual(['100', 'สรุป', 'PASS']);
      expect(sql(`select (select count(*) from public.ot_orders) + (select count(*) from public.ot_events) + (select count(*) from public.ot_settings)`)).toBe('0');
    }
  }, 60_000);

  it('CI: ตั้งรหัสผ่านชั่วคราวเฉพาะ 4 บัญชีสาธิต (bcrypt + identity) · ล้างทิ้งได้ · รหัสสั้นถูกปฏิเสธ', () => {
    expect(run('ci_demo_login.sql', null, ['-v', 'demo_pw=short']).out).toMatch(/STOP: รหัสผ่านชั่วคราวสั้นเกินไป/);
    const pw = 'Tmp-' + 'x'.repeat(24);
    expect(run('ci_demo_login.sql', null, ['-v', `demo_pw=${pw}`]).out).toContain('OK: ตั้งรหัสผ่านชั่วคราว 4 บัญชี');
    expect(sql(`select string_agg(split_part(email,'@',1), ',' order by email) from auth.users where encrypted_password = extensions.crypt('${pw}', encrypted_password)`)).toBe('director,hr,staff1,staff2');
    expect(sql(`select count(*) from auth.identities`)).toBe('4');
    expect(run('ci_demo_login.sql', null, ['-v', `demo_pw=${pw}`]).ok).toBe(true);           // รันซ้ำไม่สร้าง identity ซ้ำ
    expect(sql(`select count(*) from auth.identities`)).toBe('4');
    expect(run('ci_demo_logout.sql', null).out).toContain('CLEANUP_OK: บัญชีสาธิต 7 บัญชี');
    expect(sql(`select count(*) from auth.users where coalesce(encrypted_password, '') <> ''`)).toBe('0');
  });

  it('พบบัญชีผู้ใช้จริง → ทุกไฟล์หยุด ไม่เปลี่ยนแปลงอะไร', () => {
    sql(`insert into auth.users(id, email) values (gen_random_uuid(), 'person@agency.example')`);
    for (const f of FILES.slice(1)) expect(run(f).out, f).toMatch(/STOP: พบบัญชีผู้ใช้ที่ไม่ใช่บัญชีสาธิต/);
    expect(run('ci_demo_login.sql', null, ['-v', 'demo_pw=' + 'y'.repeat(24)]).out).toMatch(/STOP: พบบัญชีผู้ใช้ที่ไม่ใช่บัญชีสาธิต/);
    sql(`delete from auth.users where email = 'person@agency.example'`);
  });

  it('พบหน่วยงานจริง → ตรวจรับหยุด', () => {
    sql(`update public.organizations set is_demo = false where code = 'DEMO-OTHER'`);
    expect(run(FILES[4]).out).toMatch(/STOP: พบข้อมูลหน่วยงานจริง/);
    expect(sql(`select count(*) from public.ot_orders`)).toBe('0');
    sql(`update public.organizations set is_demo = true where code = 'DEMO-OTHER'`);
  });

  it('จำลอง Production (มีตารางระบบ ไม่มีเครื่องหมาย) → ไฟล์ 1 หยุด และไฟล์ 2–5 หยุดแม้ข้อมูลเป็นข้อมูลสาธิตทั้งหมด', () => {
    sql(`alter schema pksa_testproject rename to pksa_testproject_off`);
    expect(run(FILES[0]).out).toMatch(/STOP: โครงการนี้มีตารางของระบบอยู่แล้ว/);
    for (const f of FILES.slice(1)) expect(run(f).out, f).toMatch(/STOP: ไม่พบเครื่องหมายยืนยันโครงการทดสอบ/);
    expect(sql(`select to_regnamespace('pksa_testproject') is null`)).toBe('t');
    sql(`alter schema pksa_testproject_off rename to pksa_testproject`);
  });
});

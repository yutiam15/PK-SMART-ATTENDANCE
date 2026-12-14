// ชุด SQL ติดตั้ง/ตรวจรับระบบ OT บน Supabase โครงการทดสอบ (supabase/testproject) · คำสั่ง 037/2569
// - ไฟล์ตรงกับ scripts/build-ot-testproject.py (ไม่มีใครแก้มือ)
// - ฐานข้อมูลว่าง (จำลองโครงการใหม่) → ไฟล์ 1–4 สำเร็จ → ไฟล์ 5 ผ่านทุกข้อและย้อนกลับข้อมูลทดสอบ · รันซ้ำได้
// - ด่านหยุด: พบบัญชีผู้ใช้/หน่วยงานที่ไม่ใช่ข้อมูลสาธิต (= อาจเป็น Production) → ทุกไฟล์หยุดโดยไม่เปลี่ยนแปลงอะไร
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DBNAME = 'pksa_ot_tp';
const DIR = 'supabase/testproject';
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const psql = (args: string[]) => execFileSync('psql', ['-X', '-q', '-At', '-F', ' | ', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sql = (q: string) => psql(['-d', DBNAME, '-c', q]).trim();
const run = (f: string) => {
  try { return { ok: true, out: psql(['-v', 'ON_ERROR_STOP=1', '-d', DBNAME, '-f', `${DIR}/${f}`]) }; }
  catch (e: any) { return { ok: false, out: String(e.stderr) }; }
};
const accept = () => run(FILES[4]).out.trim().split('\n').map((l) => l.split(' | '));

beforeAll(() => {
  psql(['-d', 'postgres', '-c', `drop database if exists ${DBNAME} with (force)`, '-c', `create database ${DBNAME}`]);
  psql(['-v', 'ON_ERROR_STOP=1', '-d', DBNAME, '-f', 'supabase/local/00_supabase_stub.sql']);
}, 60_000);
afterAll(() => { psql(['-d', 'postgres', '-c', `drop database if exists ${DBNAME} with (force)`]); });

describe('ชุด SQL โครงการทดสอบ', () => {
  it('ไฟล์ตรงกับสคริปต์สร้าง (5 ไฟล์)', () => {
    const before = FILES.map((f) => readFileSync(`${DIR}/${f}`, 'utf8'));
    execFileSync('python3', ['scripts/build-ot-testproject.py'], { stdio: 'pipe' });
    expect(FILES).toHaveLength(5);
    expect(FILES.map((f) => readFileSync(`${DIR}/${f}`, 'utf8'))).toEqual(before);
  });

  it('ไฟล์ 5 บนฐานที่ยังไม่ติดตั้ง → หยุด', () => {
    expect(run(FILES[4])).toMatchObject({ ok: false });
  });

  it('ฐานว่าง → ไฟล์ 1–4 สำเร็จตามลำดับ · รันซ้ำแต่ละไฟล์ → หยุด', () => {
    for (const [i, f] of FILES.slice(0, 4).entries()) {
      const r = run(f);
      expect(r, f).toMatchObject({ ok: true });
      expect(r.out).toContain(`OK: ไฟล์ ${i + 1} เสร็จ`);
      expect(run(f).out).toContain('STOP:');
    }
    expect(sql(`select count(*) from auth.users where email not like '%@demo.pksa.invalid'`)).toBe('0');
    expect(sql(`select string_agg(code, ',' order by code) from public.organizations where is_demo`)).toBe('DEMO-OTHER,DEMO-SGB');
  }, 120_000);

  it('ไฟล์ 5 ตรวจรับ: ผ่านทุกข้อ · ย้อนกลับข้อมูลทดสอบ · รันซ้ำได้ผลเดิม', () => {
    for (let k = 0; k < 2; k++) {
      const rows = accept();
      expect(rows.length).toBeGreaterThanOrEqual(30);
      expect(rows.filter((r) => r[2] !== 'PASS')).toEqual([]);
      expect(rows.at(-1)!.slice(0, 3)).toEqual(['100', 'สรุป', 'PASS']);
      expect(sql(`select (select count(*) from public.ot_orders) + (select count(*) from public.ot_events) + (select count(*) from public.ot_settings)`)).toBe('0');
    }
  }, 60_000);

  it('พบบัญชีผู้ใช้จริง → ทุกไฟล์หยุด ไม่เปลี่ยนแปลงอะไร', () => {
    sql(`insert into auth.users(id, email) values (gen_random_uuid(), 'person@agency.example')`);
    for (const f of FILES) expect(run(f).out, f).toMatch(/STOP: พบบัญชีผู้ใช้ที่ไม่ใช่บัญชีสาธิต/);
    sql(`delete from auth.users where email = 'person@agency.example'`);
  });

  it('พบหน่วยงานจริง → ตรวจรับหยุด', () => {
    sql(`update public.organizations set is_demo = false where code = 'DEMO-OTHER'`);
    expect(run(FILES[4]).out).toMatch(/STOP: พบข้อมูลหน่วยงานจริง/);
    expect(sql(`select count(*) from public.ot_orders`)).toBe('0');
    sql(`update public.organizations set is_demo = true where code = 'DEMO-OTHER'`);
  });
});

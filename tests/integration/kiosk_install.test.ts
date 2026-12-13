// คำสั่ง 033/2569: ทดสอบ SQL ติดตั้งเครื่องกลางฉบับสุดท้าย (supabase/install/kiosk_install_032.sql) บนฐานที่ "เหมือน Production ก่อนติดตั้ง"
// (มีระบบผูกเครื่อง 029 + ข้อมูลลงเวลา/บัตรผ่าน/อุปกรณ์อยู่แล้ว) · ข้อมูลสมมติจาก supabase/seed
// ครอบคลุม: มีธุรกรรมอื่นเขียนพร้อมกันระหว่างติดตั้ง · ล็อกค้าง (lock_timeout) · รันซ้ำ · ระบบผูกเครื่อง/ลงเวลาเดิมหลังติดตั้ง · ย้อนกลับ
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { P, U, ack, asUser, attend, createDb, installTestClock, key, pool } from './db';

const run = promisify(execFile);
const DBNAME = 'pksa_kinst';
const ORG = '10000000-0000-4000-a000-000000000001';
const INSTALL = 'supabase/install/kiosk_install_032.sql';
const T = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString();
let db: pg.Pool;
let dev1: string;

const psql = async (file: string) => {
  try { const r = await run('psql', ['-v', 'ON_ERROR_STOP=1', '-X', '-d', DBNAME, '-f', file], { env: process.env }); return { ok: true, out: r.stdout + r.stderr }; }
  catch (e) { const x = e as { stdout?: string; stderr?: string }; return { ok: false, out: `${x.stdout ?? ''}${x.stderr ?? ''}` }; }
};
const exists = async (t: string) => (await db.query(`select to_regclass($1) is not null e`, [`public.${t}`])).rows[0].e as boolean;
/** ค่าแฮชของข้อมูลเดิม (เฉพาะคอลัมน์ก่อนติดตั้ง) — เทียบด้วยตนเองนอกเหนือจากตัวป้องกันในสคริปต์ */
async function fingerprint(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const t of ['attendance_events', 'device_passes', 'user_devices', 'device_binding_settings', 'profiles']) {
    const cols = (await db.query(`select array_agg(column_name::text) c from information_schema.columns where table_schema='public' and table_name=$1 and column_name not in ('kiosk_id','kiosk_challenge_id')`, [t])).rows[0].c;
    out[t] = (await db.query(`select count(*) || ':' || coalesce(md5(string_agg(j::text, '|' order by j::text)), '') h from
      (select (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(x)) e where e.key = any($1)) j from public.${t} x) r`, [cols])).rows[0].h;
  }
  return out;
}
const setMode = (m: string) => db.query(`insert into public.device_binding_settings(organization_id, mode) values ($1,$2) on conflict (organization_id) do update set mode = excluded.mode`, [ORG, m]);
const phonePass = async (user: string, device: string, type = 'CHECK_IN') =>
  (await db.query(`insert into public.device_passes(user_id, device_id, event_type) values ($1,$2,$3) returning id`, [user, device, type])).rows[0].id as string;

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  // สภาพก่อนติดตั้ง = ถอด migration เครื่องกลางออก (ฐานใหม่ ยังไม่มีข้อมูลเครื่องกลาง)
  const rb = await psql('supabase/rollback/kiosk_2_remove_if_unused.sql');
  expect(rb.ok, rb.out).toBe(true);
  expect(await exists('kiosk_devices')).toBe(false);
  await installTestClock(db);
  for (const u of [U.staff1, U.staff2, U.staff3, U.director]) await ack(db, u);
  // ข้อมูลแบบ Production: โหมดเฝ้าระวัง · อุปกรณ์ที่ผูกแล้ว · บัตรผ่านใช้แล้ว/ค้าง · รายการลงเวลา
  await setMode('MONITOR');
  dev1 = (await db.query(`insert into public.user_devices(organization_id,user_id,device_key_id,device_public_key,credential_id,credential_jwk,credential_alg,status)
    values ($1,$2,'dk-inst-1','s','cred-inst-1','{}',-7,'ACTIVE') returning id`, [ORG, U.staff1])).rows[0].id;
  await phonePass(U.staff1, dev1);
  expect(await attend(db, U.staff1, T('2027-01-04', '08:00'))).toMatchObject({ ok: true });       // ใช้บัตรผ่านโทรศัพท์
  expect(await attend(db, U.staff2, T('2027-01-04', '08:05'))).toMatchObject({ ok: true });       // ไม่มีบัตร (เฝ้าระวัง)
  await phonePass(U.staff1, dev1, 'CHECK_OUT');                                                     // บัตรค้าง
  expect((await db.query(`select count(*)::int n from public.device_passes`)).rows[0].n).toBeGreaterThan(1);
}, 180_000);
afterAll(async () => { await db?.end(); });

describe('SQL ติดตั้งเครื่องกลางฉบับสุดท้าย', () => {
  it('มีธุรกรรมอื่นถือล็อกตารางอุปกรณ์ค้าง → ยกเลิกเองภายใน lock_timeout ไม่เปลี่ยนแปลงอะไร', async () => {
    const before = await fingerprint();
    const c = await db.connect();
    try {
      await c.query('begin');
      await c.query('lock table public.device_passes in row exclusive mode');
      const t0 = Date.now();
      const r = await psql(INSTALL);
      expect(r.ok).toBe(false);
      expect(r.out).toMatch(/lock timeout/);
      expect(Date.now() - t0).toBeLessThan(30_000);
      await c.query('rollback');
    } finally { c.release(); }
    expect(await exists('kiosk_devices')).toBe(false);
    expect(await fingerprint()).toEqual(before);
  }, 60_000);

  it('ติดตั้งระหว่างมีผู้ใช้ลงเวลา/ออกบัตรผ่านพร้อมกัน → ติดตั้งผ่าน · ข้อมูลของผู้ใช้ไม่หาย · ข้อมูลเดิมไม่ถูกแก้', async () => {
    const before = await fingerprint();
    const beforeIds = (await db.query(`select id from public.attendance_events`)).rows.map((r) => r.id);
    let stop = false; const results: string[] = []; const errors: string[] = [];
    const writer = (async () => {
      for (let i = 0; !stop && i < 40; i++) {
        try {
          await phonePass(U.staff3, dev1 /* อุปกรณ์ของ staff1 — ใช้เป็นข้อมูลเขียนพร้อมกันเท่านั้น */);
          const r = await attend(db, U.staff2, T(`2027-02-${String(1 + (i % 28)).padStart(2, '0')}`, i < 28 ? '08:10' : '16:40'), { type: i < 28 ? 'CHECK_IN' : 'CHECK_OUT' });
          results.push(r.code);
        } catch (e) { errors.push((e as Error).message); }
        await new Promise((r) => setTimeout(r, 15));
      }
    })();
    await new Promise((r) => setTimeout(r, 60));
    const inst = await psql(INSTALL);
    stop = true; await writer;
    expect(inst.ok, inst.out).toBe(true);
    expect(inst.out).toContain('KIOSK_INSTALL_OK');
    expect(errors).toEqual([]);
    expect(results.length).toBeGreaterThan(0);
    const recorded = results.filter((c) => c === 'RECORDED').length;
    // รายการเดิมยังอยู่ครบ + รายการที่เขียนพร้อมกันถูกบันทึกครบ
    const after = (await db.query(`select id from public.attendance_events`)).rows.map((r) => r.id);
    expect(beforeIds.every((id) => after.includes(id))).toBe(true);
    expect(after.length).toBe(beforeIds.length + recorded);
    // แถวเดิมของทุกตารางไม่ถูกแก้ (เทียบเฉพาะแถวที่มีก่อนติดตั้ง)
    const oldEvents = (await db.query(`select count(*)::int n from public.attendance_events where id = any($1)`, [beforeIds])).rows[0].n;
    expect(oldEvents).toBe(beforeIds.length);
    expect(before.profiles).toBe((await fingerprint()).profiles);
    expect(await exists('kiosk_settings')).toBe(true);
    expect((await db.query(`select count(*)::int n from public.kiosk_settings`)).rows[0].n).toBe(0);   // = OFF ทุกหน่วยงาน
  }, 120_000);

  it('รันซ้ำได้ (ผลเดิม) · ไม่เปิดใช้อัตโนมัติ', async () => {
    const before = await fingerprint();
    const r = await psql(INSTALL);
    expect(r.ok, r.out).toBe(true);
    expect(r.out).toMatch(/KIOSK_INSTALL_OK\s*\|\s*0\s*\|/);
    expect(await fingerprint()).toEqual(before);
  }, 60_000);

  it('หลังติดตั้ง: ระบบผูกเครื่องเดิมทำงานเหมือนเดิม (เฝ้าระวัง: ใช้บัตรโทรศัพท์/บันทึกเหตุการณ์ · บังคับใช้: ไม่มีบัตร = ปฏิเสธ, มีบัตร = ผ่าน)', async () => {
    await setMode('MONITOR');
    const p = await phonePass(U.staff1, dev1);
    const a = await attend(db, U.staff1, T('2027-03-01', '08:00'));
    expect(a).toMatchObject({ ok: true });
    expect((await db.query(`select event_id from public.device_passes where id=$1`, [p])).rows[0].event_id).toBe(a.event.id);
    await setMode('ENFORCE');
    await expect(attend(db, U.director, T('2027-03-01', '08:01'))).rejects.toThrow(/DEVICE_NOT_VERIFIED/);   // ไม่มีบัตรผ่าน
    await phonePass(U.staff1, dev1, 'CHECK_OUT');
    const b = await attend(db, U.staff1, T('2027-03-01', '16:40'), { type: 'CHECK_OUT' });
    expect(b).toMatchObject({ ok: true });
    // ใช้บัตรผ่านโทรศัพท์ 1 ใบ (ใบที่เก่าที่สุดก่อน ตามตรรกะเดิมของคำสั่ง 029) · ไม่ใช่บัตรของเครื่องกลาง
    const used = await db.query(`select kiosk_id from public.device_passes where event_id=$1`, [b.event.id]);
    expect(used.rows).toEqual([{ kiosk_id: null }]);
    await setMode('OFF');
    expect(await attend(db, U.staff3, T('2027-03-02', '08:00'))).toMatchObject({ ok: true });
  });

  it('ย้อนกลับ: ขั้น 1 ปิดใช้ได้ทุกเมื่อ · ขั้น 2 ถอดได้เมื่อยังไม่ใช้ และหยุดเองเมื่อมีข้อมูลเครื่องกลาง', async () => {
    // ยังไม่เคยใช้ → ถอดได้ แล้วติดตั้งใหม่ได้
    expect((await psql('supabase/rollback/kiosk_2_remove_if_unused.sql')).ok).toBe(true);
    expect(await exists('kiosk_devices')).toBe(false);
    expect((await psql(INSTALL)).out).toContain('KIOSK_INSTALL_OK');
    // ใช้งาน 1 ครั้ง → ขั้น 2 ปฏิเสธ · ขั้น 1 ปิดได้
    const k = (await db.query(`insert into public.kiosk_devices(organization_id, device_key_id, device_public_key, label, registered_by) values ($1,'kk','spki','ทดสอบ',$2) returning id`, [ORG, U.director])).rows[0].id;
    await db.query(`insert into public.kiosk_settings(organization_id, mode) values ($1,'ALL')`, [ORG]);
    const ch = (await db.query(`insert into public.device_challenges(kiosk_id, purpose, challenge, used_at) values ($1,'KIOSK','c',now()) returning id`, [k])).rows[0].id;
    const c = await db.connect();
    try {
      await c.query('begin'); await c.query('set local role service_role'); await c.query(`select set_config('pk.test_now', $1, true)`, [T('2027-03-03', '08:00')]);
      const r = await c.query(`select device_guard.kiosk_record($1,$2,$3,'CHECK_IN',$4,$5,15,$6::timestamptz - interval '3 seconds',$6::timestamptz,$7) r`, [k, ch, U.staff2, P.office.lat, P.office.lng, T('2027-03-03', '08:00'), key()]);
      await c.query('commit');
      expect(r.rows[0].r).toMatchObject({ ok: true });
    } finally { c.release(); }
    const rm = await psql('supabase/rollback/kiosk_2_remove_if_unused.sql');
    expect(rm.ok).toBe(false); expect(rm.out).toContain('KIOSK_IN_USE');
    expect(await exists('kiosk_devices')).toBe(true);
    const off = await psql('supabase/rollback/kiosk_1_disable.sql');
    expect(off.ok, off.out).toBe(true);
    expect((await db.query(`select count(*)::int n from public.kiosk_devices where status='ACTIVE'`)).rows[0].n).toBe(0);
    const ev = await asUser(db, U.staff2, `select count(*)::int n from public.attendance_events where user_id = auth.uid()`);
    expect(ev[0].n).toBeGreaterThan(0);                                       // หลักฐานไม่ถูกลบ
  }, 120_000);
});

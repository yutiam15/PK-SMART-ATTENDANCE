// คำสั่ง 029/2569 (migration 20261213000100): ด่านตรวจอุปกรณ์ฝั่งฐานข้อมูล — การลงเวลาจากโทรศัพท์ต้องมีบัตรผ่านจาก Edge Function
// ฐานข้อมูลแยก (pksa_device) · ข้อมูลสมมติจาก supabase/seed · บัตรผ่านในการทดสอบสร้างด้วยสิทธิ์ผู้ดูแลฐานข้อมูล (แทน Edge Function/service_role)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { U, ack, asUser, attend, createDb, installTestClock, pool } from './db';

const DBNAME = 'pksa_device';
const ORG = '10000000-0000-4000-a000-000000000001';
const T = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString();
let db: pg.Pool;
let device: string;
const setMode = (m: string) => db.query(`insert into public.device_binding_settings(organization_id, mode) values ($1,$2) on conflict (organization_id) do update set mode = excluded.mode`, [ORG, m]);
const pass = async (user: string, type: string, over = '') =>
  (await db.query(`insert into public.device_passes(user_id, device_id, event_type${over ? ', expires_at' : ''}) values ($1,$2,$3${over ? `, ${over}` : ''}) returning id`, [user, device, type])).rows[0].id as string;

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.staff1, U.staff2, U.staff3, U.director]) await ack(db, u);
  device = (await db.query(`insert into public.user_devices(organization_id,user_id,device_key_id,device_public_key,credential_id,credential_jwk,credential_alg,status)
    values ($1,$2,'k-staff1','spki','cred-staff1','{}',-7,'ACTIVE') returning id`, [ORG, U.staff1])).rows[0].id;
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('ตาราง device binding: ผู้ใช้เข้าถึงตรงไม่ได้', () => {
  for (const t of ['user_devices', 'device_passes', 'device_challenges', 'device_binding_settings', 'device_security_events']) {
    it(`${t}: authenticated/anon อ่าน/เขียนไม่ได้`, async () => {
      await expect(asUser(db, U.staff1, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
      await expect(asUser(db, U.director, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
      await expect(asUser(db, null, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
    });
  }
  it('ผู้ใช้สร้างบัตรผ่านเองไม่ได้ · เรียกฟังก์ชันด่านตรวจตรงไม่ได้', async () => {
    await expect(asUser(db, U.staff1, `insert into public.device_passes(user_id, device_id, event_type) values ($1,$2,'CHECK_IN')`, [U.staff1, device])).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.staff1, `select device_guard.require_device_pass()`)).rejects.toThrow(/permission denied|trigger/);
  });
  it('service_role มีสิทธิ์ที่ Edge Function ต้องใช้', async () => {
    const r = await db.query(`select has_table_privilege('service_role','public.user_devices','insert,update,select') a,
      has_table_privilege('service_role','public.device_passes','insert') b, has_table_privilege('authenticated','public.device_passes','insert') c`);
    expect(r.rows[0]).toEqual({ a: true, b: true, c: false });
  });
});

describe('ด่านตรวจการลงเวลา (Trigger) ตามโหมด', () => {
  it('OFF (ค่าเริ่มต้น): ลงเวลาได้ตามเดิม ไม่ต้องมีบัตรผ่าน', async () => {
    const r = await attend(db, U.staff2, T('2026-12-14', '08:10'));
    expect(r).toMatchObject({ ok: true, code: 'RECORDED' });
  });

  it('ENFORCE: เรียก RPC record_attendance ตรงโดยไม่มีบัตรผ่าน → ปฏิเสธ (เลี่ยง Edge Function ไม่ได้)', async () => {
    await setMode('ENFORCE');
    await expect(attend(db, U.staff1, T('2026-12-15', '08:10'))).rejects.toThrow(/DEVICE_NOT_VERIFIED/);
    const n = await db.query(`select count(*)::int n from public.attendance_events where user_id=$1 and work_date='2026-12-15'`, [U.staff1]);
    expect(n.rows[0].n).toBe(0);
  });

  it('ENFORCE: บัตรผ่านของผู้อื่น / ผิดประเภท / หมดอายุ → ปฏิเสธ', async () => {
    await pass(U.staff1, 'CHECK_IN');                       // บัตรของ staff1 — staff3 ใช้ไม่ได้
    await expect(attend(db, U.staff3, T('2026-12-15', '08:11'))).rejects.toThrow(/DEVICE_NOT_VERIFIED/);
    await db.query(`update public.device_passes set used_at = now() where user_id = $1`, [U.staff1]);
    await pass(U.staff1, 'CHECK_OUT');                      // ผิดประเภท
    await expect(attend(db, U.staff1, T('2026-12-15', '08:12'))).rejects.toThrow(/DEVICE_NOT_VERIFIED/);
    await pass(U.staff1, 'CHECK_IN', `now() - interval '1 second'`);  // หมดอายุ
    await expect(attend(db, U.staff1, T('2026-12-15', '08:13'))).rejects.toThrow(/DEVICE_NOT_VERIFIED/);
  });

  it('ENFORCE: มีบัตรผ่านที่ถูกต้อง → บันทึกได้ · บัตรถูกใช้และผูกกับรายการลงเวลา · ใช้ซ้ำไม่ได้', async () => {
    await db.query(`update public.device_passes set used_at = now() where used_at is null`); // ล้างบัตรค้างจากข้อก่อน
    const id = await pass(U.staff1, 'CHECK_IN');
    const r = await attend(db, U.staff1, T('2026-12-15', '08:14'));
    expect(r).toMatchObject({ ok: true, code: 'RECORDED' });
    const p = await db.query(`select used_at is not null used, event_id from public.device_passes where id=$1`, [id]);
    expect(p.rows[0].used).toBe(true);
    expect(p.rows[0].event_id).toBe(r.event.id);
    await expect(attend(db, U.staff1, T('2026-12-15', '16:40'), { type: 'CHECK_OUT' })).rejects.toThrow(/DEVICE_NOT_VERIFIED/);
  });

  it('ENFORCE: คำขอลงเวลาด้วยเหตุจำเป็นที่ ผอ. อนุมัติ (CORRECTION) ยังใช้ได้ — กระบวนการสำรองเมื่อระบบตรวจอุปกรณ์ขัดข้อง', async () => {
    const s = await asUser(db, U.staff3, `select public.submit_correction_request('2026-12-15','FORGOT','CHECK_IN',$1,'OFFICE',null,'ระบบตรวจอุปกรณ์ขัดข้อง ลงเวลาไม่ได้',null) as r`,
      [T('2026-12-15', '08:20')], { now: T('2026-12-15', '09:00') });
    expect(s[0].r.ok).toBe(true);
    const d = await asUser(db, U.director, `select public.decide_correction_request($1,'APPROVED','ตรวจสอบแล้ว') as r`, [s[0].r.id], { now: T('2026-12-15', '10:00') });
    expect(d[0].r.ok).toBe(true);
    const ev = await db.query(`select source from public.attendance_events where correction_request_id=$1`, [s[0].r.id]);
    expect(ev.rows[0].source).toBe('CORRECTION');
  });

  it('MONITOR: ไม่มีบัตรผ่าน → ยังบันทึกได้ แต่บันทึกเหตุผิดปกติไว้ตรวจย้อนหลัง', async () => {
    await setMode('MONITOR');
    const r = await attend(db, U.staff3, T('2026-12-16', '08:10'));
    expect(r.ok).toBe(true);
    const e = await db.query(`select event_type, result from public.device_security_events where user_id=$1 order by id desc limit 1`, [U.staff3]);
    expect(e.rows[0]).toEqual({ event_type: 'NO_DEVICE_PASS', result: 'INFO' });
    await setMode('OFF');
  });
});

describe('ข้อกำหนดตาราง user_devices', () => {
  const ins = (user: string, key: string, cred: string, status = 'PENDING') =>
    db.query(`insert into public.user_devices(organization_id,user_id,device_key_id,device_public_key,credential_id,credential_jwk,credential_alg,status) values ($1,$2,$3,'s',$4,'{}',-7,$5)`, [ORG, user, key, cred, status]);
  it('กุญแจเครื่องหนึ่งดอกผูกได้กับบุคลากรคนเดียว (แม้ถูกยกเลิกแล้ว) · Passkey ซ้ำไม่ได้', async () => {
    await expect(ins(U.staff2, 'k-staff1', 'cred-x')).rejects.toThrow(/user_devices_key_unique/);
    await expect(ins(U.staff2, 'k-x', 'cred-staff1')).rejects.toThrow(/user_devices_credential_unique/);
  });
  it('ใช้งานได้ครั้งละ 1 เครื่อง · รออนุมัติครั้งละ 1 คำขอ · อนุมัติตนเองไม่ได้', async () => {
    await expect(ins(U.staff1, 'k-2', 'cred-2', 'ACTIVE')).rejects.toThrow(/user_devices_one_active/);
    await ins(U.staff1, 'k-3', 'cred-3');
    await expect(ins(U.staff1, 'k-4', 'cred-4')).rejects.toThrow(/user_devices_one_pending/);
    await expect(db.query(`update public.user_devices set decided_by = user_id where device_key_id='k-3'`)).rejects.toThrow(/not_self_decided/);
  });
  it('เปลี่ยนสถานะอุปกรณ์มีบันทึก Audit', async () => {
    const n = await db.query(`select count(*)::int n from public.audit_logs where entity_type='user_devices'`);
    expect(n.rows[0].n).toBeGreaterThanOrEqual(2);
  });
});

// จุดลงเวลาเครื่องกลาง (migration 20261214000100): device_guard.kiosk_record → record_attendance เดิม ในนามบุคลากร
// ฐานข้อมูลแยก (pksa_kiosk) · ข้อมูลสมมติจาก supabase/seed
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { P, U, ack, asUser, createDb, installTestClock, key, pool } from './db';

const DBNAME = 'pksa_kiosk';
const ORG = '10000000-0000-4000-a000-000000000001';
const T = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString();
let db: pg.Pool;
let kiosk: string;
const setKiosk = (mode: string, pilot: string[] = []) => db.query(`insert into public.kiosk_settings(organization_id, mode, pilot_user_ids) values ($1,$2,$3) on conflict (organization_id) do update set mode = excluded.mode, pilot_user_ids = excluded.pilot_user_ids`, [ORG, mode, pilot]);
const setMode = (m: string) => db.query(`insert into public.device_binding_settings(organization_id, mode) values ($1,$2) on conflict (organization_id) do update set mode = excluded.mode`, [ORG, m]);

/** เรียกเหมือน Edge Function "kiosk" (สิทธิ์ service_role) พร้อมนาฬิกาเซิร์ฟเวอร์จำลอง */
async function kioskRecord(user: string, now: string, o: { type?: string; lat?: number; lng?: number; acc?: number; kioskId?: string; idem?: string; role?: string } = {}) {
  const c = await db.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${o.role ?? 'service_role'}`);
    await c.query(`select set_config('pk.test_now', $1, true)`, [now]);
    const r = await c.query(`select device_guard.kiosk_record($1,$2,$3,$4,$5,$6,$7,$8,$9) as r`,
      [o.kioskId ?? kiosk, user, o.type ?? 'CHECK_IN', o.lat ?? P.office.lat, o.lng ?? P.office.lng, o.acc ?? 15, new Date(new Date(now).getTime() - 3000).toISOString(), now, o.idem ?? key()]);
    await c.query('commit');
    return r.rows[0].r as { ok: boolean; code: string; event?: { id: string; source: string; location_status: string } };
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.staff1, U.staff2, U.director]) await ack(db, u);
  kiosk = (await db.query(`insert into public.kiosk_devices(organization_id, device_key_id, device_public_key, label, registered_by) values ($1,'kiosk-k1','spki','แท็บเล็ตทดสอบ',$2) returning id`, [ORG, U.director])).rows[0].id;
  // ก่อนเปิดใช้ (ค่าเริ่มต้น OFF): ฐานข้อมูลปฏิเสธเอง แม้ Edge Function จะเรียกมา
  expect(await kioskRecord(U.staff1, T('2026-12-13', '08:00'))).toMatchObject({ ok: false, code: 'KIOSK_DISABLED' });
  await setKiosk('ALL');
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('สิทธิ์', () => {
  for (const t of ['kiosk_devices', 'kiosk_pins', 'kiosk_settings']) {
    it(`${t}: authenticated/anon เข้าถึงไม่ได้`, async () => {
      await expect(asUser(db, U.staff1, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
      await expect(asUser(db, U.director, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
      await expect(asUser(db, null, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
    });
  }
  it('ผู้ใช้/anon เรียก device_guard.kiosk_record ไม่ได้ (ลงเวลาแทนผู้อื่นไม่ได้)', async () => {
    await expect(kioskRecord(U.staff2, T('2026-12-14', '08:00'), { role: 'authenticated' })).rejects.toThrow(/permission denied/);
    await expect(kioskRecord(U.staff2, T('2026-12-14', '08:00'), { role: 'anon' })).rejects.toThrow(/permission denied/);
  });
  it('PIN เก็บได้เฉพาะรูปแบบค่าแฮช', async () => {
    await expect(db.query(`insert into public.kiosk_pins(user_id, organization_id, pin_hash) values ($1,$2,'482916')`, [U.staff1, ORG])).rejects.toThrow(/check/);
  });
  it('บัตรผ่านต้องมาจากโทรศัพท์หรือเครื่องกลางอย่างใดอย่างหนึ่ง', async () => {
    await expect(db.query(`insert into public.device_passes(user_id, event_type) values ($1,'CHECK_IN')`, [U.staff1])).rejects.toThrow(/device_passes_source_check/);
  });
});

describe('บันทึกเวลาจากเครื่องกลาง', () => {
  it('OFF: บันทึกผ่าน record_attendance เดิม (DEVICE_GPS · ตรวจพื้นที่) และผูกบัตรผ่านกับรายการ', async () => {
    const r = await kioskRecord(U.staff1, T('2026-12-14', '08:05'));
    expect(r).toMatchObject({ ok: true, code: 'RECORDED' });
    expect(r.event).toMatchObject({ source: 'DEVICE_GPS', location_status: 'OFFICE' });
    const p = await db.query(`select kiosk_id, device_id, used_at is not null used, event_id from public.device_passes where event_id = $1`, [r.event!.id]);
    expect(p.rows[0]).toMatchObject({ kiosk_id: kiosk, device_id: null, used: true });
    const e = await db.query(`select user_id from public.attendance_events where id = $1`, [r.event!.id]);
    expect(e.rows[0].user_id).toBe(U.staff1);
  });
  it('ENFORCE: เครื่องกลางลงเวลาได้ (บัตรผ่านของเครื่องกลาง) · RPC ตรงยังถูกปฏิเสธ', async () => {
    await setMode('ENFORCE');
    expect(await kioskRecord(U.staff2, T('2026-12-15', '08:02'))).toMatchObject({ ok: true, code: 'RECORDED' });
    const u = await db.query(`select count(*)::int n from public.device_passes where user_id=$1 and used_at is null`, [U.staff2]);
    expect(u.rows[0].n).toBe(0);
    await expect(asUser(db, U.staff1, `select public.record_attendance('CHECK_IN',$1,$2,15,now(),now(),'OFFICE',null,null,null,$3)`, [P.office.lat, P.office.lng, key()], { now: T('2026-12-15', '08:03') }))
      .rejects.toThrow(/DEVICE_NOT_VERIFIED/);
  });
  it('ใช้ตรรกะเดิมครบ: กันกดซ้ำ (idempotency) และเครื่องกลางอยู่นอกพื้นที่ → ไม่ใช่ OFFICE', async () => {
    const idem = key();
    const a = await kioskRecord(U.staff2, T('2026-12-15', '16:40'), { type: 'CHECK_OUT', idem });
    const b = await kioskRecord(U.staff2, T('2026-12-15', '16:40'), { type: 'CHECK_OUT', idem });
    expect(a.ok).toBe(true); expect(b).toMatchObject({ ok: true, code: 'REPLAYED' });
    const far = await kioskRecord(U.director, T('2026-12-16', '08:00'), { lat: P.bangkok.lat, lng: P.bangkok.lng });
    expect(far.event?.location_status ?? far.code).not.toBe('OFFICE');
  });
  it('ไม่ทิ้งสิทธิ์ผู้ใช้ค้างในธุรกรรม (auth.uid ว่างหลังบันทึก)', async () => {
    const c = await db.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('pk.test_now', $1, true)`, [T('2026-12-17', '08:00')]);
      await c.query(`select device_guard.kiosk_record($1,$2,'CHECK_IN',$3,$4,15,now(),now(),$5)`, [kiosk, U.staff2, P.office.lat, P.office.lng, key()]);
      const r = await c.query(`select auth.uid() u`);
      expect(r.rows[0].u).toBeNull();
      await c.query('rollback');
    } finally { c.release(); }
  });
  it('เครื่องกลางที่ถูกระงับ / บุคลากรต่างหน่วยงาน → ไม่บันทึก', async () => {
    await db.query(`update public.kiosk_devices set status='REVOKED', revoked_at=now(), revoked_by=$2 where id=$1`, [kiosk, U.director]);
    expect(await kioskRecord(U.staff1, T('2026-12-18', '08:00'))).toMatchObject({ ok: false, code: 'KIOSK_REVOKED' });
    await db.query(`update public.kiosk_devices set status='ACTIVE', revoked_at=null, revoked_by=null where id=$1`, [kiosk]);
    expect(await kioskRecord(U.other, T('2026-12-18', '08:00'))).toMatchObject({ ok: false });
  });
  it('การเปลี่ยนแปลงเครื่องกลางถูกบันทึกใน audit_logs', async () => {
    const r = await db.query(`select count(*)::int n from public.audit_logs where entity_type = 'kiosk_devices'`);
    expect(r.rows[0].n).toBeGreaterThan(0);
  });
});

describe('คำสั่ง 032: เปิดใช้แบบนำร่อง (ตรวจซ้ำในฐานข้อมูล)', () => {
  it('PILOT: เฉพาะผู้ที่ได้รับเลือก · ผู้อื่นถูกปฏิเสธและไม่มีรายการเกิดขึ้น · OFF หยุดทันที · การเปลี่ยนค่าบันทึกใน audit', async () => {
    await setMode('OFF');
    await setKiosk('PILOT', [U.director]);
    const before = (await db.query(`select count(*)::int n from public.attendance_events`)).rows[0].n;
    expect(await kioskRecord(U.staff1, T('2026-12-21', '08:01'))).toMatchObject({ ok: false, code: 'KIOSK_NOT_IN_PILOT' });
    expect(await kioskRecord(U.director, T('2026-12-21', '08:02'))).toMatchObject({ ok: true, code: 'RECORDED' });
    await setKiosk('OFF');
    expect(await kioskRecord(U.director, T('2026-12-21', '17:00'), { type: 'CHECK_OUT' })).toMatchObject({ ok: false, code: 'KIOSK_DISABLED' });
    expect((await db.query(`select count(*)::int n from public.attendance_events`)).rows[0].n).toBe(before + 1);
    const a = await db.query(`select count(*)::int n from public.audit_logs where entity_type = 'kiosk_settings'`);
    expect(a.rows[0].n).toBeGreaterThan(0);
    await expect(db.query(`insert into public.kiosk_settings(organization_id, mode) values ($1,'ON')`, ['10000000-0000-4000-a000-000000000002'])).rejects.toThrow(/check|foreign/);
  });
});

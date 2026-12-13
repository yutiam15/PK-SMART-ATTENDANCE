// คำสั่งที่ 037/2569 — ปฏิบัติงานนอกเวลาราชการ (OT) · migration 20261215000100_overtime.sql
// ฐานข้อมูลแยก (pksa_ot_it) · ข้อมูลสมมติจาก supabase/seed · นาฬิกาเซิร์ฟเวอร์จำลอง (pk.test_now)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { P, U, ack, asUser, attend, createDb, installTestClock, key, pool } from './db';

const DBNAME = 'pksa_ot_it';
const ORG = '10000000-0000-4000-a000-000000000001';
let db: pg.Pool;

// เวลาไทย (+07:00)
const T = (d: string, hm: string) => `${d}T${hm}:00+07:00`;
const WED = '2026-12-16';           // วันทำการ
const FRI = '2026-12-18';           // วันทำการ (ช่วงข้ามคืนไปวันเสาร์)
const SAT = '2026-12-19';           // วันหยุด
const DIR = { aal: 'aal2' };

const asDir = (sql: string, params: unknown[] = [], now?: string) => asUser(db, U.director, sql, params, { ...DIR, now });
const newOrder = async (title = 'จัดทำรายงานผลการตรวจสอบ (สมมติ)', who: string = U.director) =>
  (await asUser(db, who, `insert into public.ot_orders(organization_id,title,order_ref) values ($1,$2,'สตง.สห 1/2569 (สมมติ)') returning *`, [ORG, title], DIR))[0];
const addSlot = async (order: string, s: string, e: string, who: string = U.director) =>
  (await asUser(db, who, `insert into public.ot_slots(organization_id,order_id,start_at,end_at) values ($1,$2,$3,$4) returning *`, [ORG, order, s, e], DIR))[0];
const addMember = (order: string, user: string, who: string = U.director) =>
  asUser(db, who, `insert into public.ot_members(organization_id,order_id,user_id) values ($1,$2,$3) returning *`, [ORG, order, user], DIR);

interface Punch { type?: 'START' | 'END'; lat?: number; lng?: number; acc?: number; detail?: string | null; idem?: string; posAgeS?: number; clientSkewS?: number }
const punch = async (user: string, slot: string, now: string, a: Punch = {}) => {
  const n = new Date(now).getTime();
  const [r] = await asUser(db, user, `insert into public.ot_events(organization_id,slot_id,event_type,latitude,longitude,accuracy_meters,position_timestamp,client_reported_time,work_detail,idempotency_key)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [ORG, slot, a.type ?? 'START', a.lat ?? P.office.lat, a.lng ?? P.office.lng, a.acc ?? 20,
      new Date(n - (a.posAgeS ?? 5) * 1000).toISOString(), new Date(n + (a.clientSkewS ?? 0) * 1000).toISOString(),
      a.detail === undefined ? (a.type === 'END' ? 'ตรวจทานร่างรายงาน 3 ฉบับ' : null) : a.detail, a.idem ?? key()], { now });
  return r;
};
const review = (who: string, slot: string, user: string, decision: string, note: string | null = null, opts: { aal?: string } = DIR) =>
  asUser(db, who, `insert into public.ot_reviews(organization_id,slot_id,user_id,decision,note) values ($1,$2,$3,$4,$5) returning *`, [ORG, slot, user, decision, note], opts);
const setOt = (cols: Record<string, unknown>) =>
  asDir(`insert into public.ot_settings(organization_id, ${Object.keys(cols).join(',')}) values ($1, ${Object.keys(cols).map((_, i) => `$${i + 2}`).join(',')})
         on conflict (organization_id) do update set ${Object.keys(cols).map((k) => `${k} = excluded.${k}`).join(',')} returning *`, [ORG, ...Object.values(cols)]);

let order: any; let wed: any; let night: any; let sat: any;

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.staff1, U.staff2, U.staff3, U.director, U.hr]) await ack(db, u);
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('ค่าเริ่มต้นและการตั้งค่า', () => {
  it('ไม่มีแถวตั้งค่า = ปิด · ตารางใหม่เปิด RLS · anon/authenticated ไม่มีสิทธิ์ DELETE/UPDATE รายการลงเวลาและการรับรอง', async () => {
    expect((await db.query(`select count(*)::int n from public.ot_settings`)).rows[0].n).toBe(0);
    const rls = await db.query(`select relname, relrowsecurity from pg_class where relname in ('ot_settings','ot_orders','ot_slots','ot_members','ot_events','ot_reviews') order by 1`);
    expect(rls.rows.every((r) => r.relrowsecurity)).toBe(true);
    expect(rls.rows).toHaveLength(6);
    const priv = await db.query(`select has_table_privilege('authenticated','public.ot_events','update') u, has_table_privilege('authenticated','public.ot_events','delete') d,
      has_table_privilege('authenticated','public.ot_reviews','update') ru, has_table_privilege('authenticated','public.ot_reviews','delete') rd,
      has_table_privilege('anon','public.ot_events','select') a, has_table_privilege('anon','public.ot_records','select') av,
      has_schema_privilege('anon','ot','usage') au`);
    expect(priv.rows[0]).toEqual({ u: false, d: false, ru: false, rd: false, a: false, av: false, au: false });
  });

  it('บุคลากรทั่วไป/เจ้าหน้าที่ระบบ ตั้งค่าไม่ได้ · ผอ. ตั้งได้ ผู้แก้ไขประทับจากเซิร์ฟเวอร์', async () => {
    await expect(asUser(db, U.staff1, `insert into public.ot_settings(organization_id, enabled) values ($1, true)`, [ORG])).rejects.toThrow(/row-level security/);
    await expect(asUser(db, U.admin, `insert into public.ot_settings(organization_id, enabled) values ($1, true)`, [ORG])).rejects.toThrow(/row-level security/);
    await expect(asUser(db, U.director, `insert into public.ot_settings(organization_id, enabled, updated_by) values ($1, true, $2)`, [ORG, U.staff1], DIR)).rejects.toThrow(/permission denied/);
    const [s] = await setOt({ enabled: false });
    expect(s).toMatchObject({ enabled: false, updated_by: U.director, cap_workday_minutes: null, cap_holiday_minutes: null, round_down_hour: false });
  });
});

describe('คำสั่ง OT: กำหนดวัน เวลา และรายชื่อ', () => {
  it('ผอ. สร้างคำสั่งได้ · ผู้อนุมัติประทับจากเซิร์ฟเวอร์ (ปลอมไม่ได้) · บุคลากรทั่วไป/HR ที่ไม่ใช่ผู้อนุมัติสำรอง สร้างไม่ได้', async () => {
    order = await newOrder();
    expect(order).toMatchObject({ status: 'ACTIVE', approved_by: U.director });
    await expect(asUser(db, U.staff1, `insert into public.ot_orders(organization_id,title) values ($1,'ทดสอบสร้างเอง')`, [ORG])).rejects.toThrow(/row-level security/);
    await expect(asUser(db, U.director, `insert into public.ot_orders(organization_id,title,approved_by) values ($1,'ปลอมผู้อนุมัติ',$2)`, [ORG, U.staff1], DIR)).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.other, `insert into public.ot_orders(organization_id,title) values ($1,'ข้ามหน่วยงาน')`, [ORG], DIR)).rejects.toThrow(/row-level security/);
  });

  it('ผู้อนุมัติสำรอง (ผู้ได้รับมอบหมาย) สร้างคำสั่งได้', async () => {
    const o = await newOrder('คำสั่งโดยผู้ได้รับมอบหมาย (สมมติ)', U.hr);
    expect(o.approved_by).toBe(U.hr);
  });

  it('ช่วงเวลา: ข้ามเที่ยงคืนได้ · ไม่เกิน 24 ชม. · สิ้นสุดต้องหลังเริ่ม · วันที่คำนวณจากเวลาท้องถิ่น', async () => {
    wed = await addSlot(order.id, T(WED, '15:00'), T(WED, '20:00'));
    night = await addSlot(order.id, T(FRI, '22:00'), T(SAT, '02:00'));
    sat = await addSlot(order.id, T(SAT, '08:00'), T(SAT, '18:00'));
    expect((await asDir(`select work_date::text d from public.ot_slots where id=$1`, [night.id]))[0].d).toBe(FRI);
    await expect(addSlot(order.id, T(WED, '20:00'), T(WED, '19:00'))).rejects.toThrow(/ot_slots_range_check/);
    await expect(addSlot(order.id, T(WED, '08:00'), T('2026-12-17', '09:00'))).rejects.toThrow(/ot_slots_range_check/);
    await expect(asUser(db, U.staff1, `insert into public.ot_slots(organization_id,order_id,start_at,end_at) values ($1,$2,now(),now()+interval '1 hour')`, [ORG, order.id])).rejects.toThrow(/row-level security/);
  });

  it('รายชื่อ: เฉพาะบุคลากร ACTIVE ในหน่วยงาน · บุคลากรเห็นเฉพาะรายชื่อของตนเอง', async () => {
    for (const u of [U.staff1, U.staff2, U.director]) await addMember(order.id, u);
    await expect(addMember(order.id, U.other)).rejects.toThrow(/OT_MEMBER_INACTIVE|foreign key/);   // ต่างหน่วยงาน
    await db.query(`update public.profiles set status='SUSPENDED' where id=$1`, [U.staff3]);
    await expect(addMember(order.id, U.staff3)).rejects.toThrow(/OT_MEMBER_INACTIVE/);
    await db.query(`update public.profiles set status='ACTIVE' where id=$1`, [U.staff3]);
    expect(await asUser(db, U.staff1, `select user_id from public.ot_members`)).toEqual([{ user_id: U.staff1 }]);
    expect((await asDir(`select count(*)::int n from public.ot_members where order_id=$1`, [order.id]))[0].n).toBe(3);
  });

  it('คำสั่ง: แก้เนื้อหาไม่ได้ · ยกเลิกต้องมีเหตุผล · ยกเลิกแล้วเพิ่มช่วง/รายชื่อไม่ได้', async () => {
    const o = await newOrder('คำสั่งที่จะยกเลิก (สมมติ)');
    await expect(asDir(`update public.ot_orders set title='แก้ชื่อ' where id=$1`, [o.id])).rejects.toThrow(/permission denied/);
    await expect(asDir(`update public.ot_orders set status='CANCELLED' where id=$1`, [o.id])).rejects.toThrow(/OT_CANCEL_REASON_REQUIRED/);
    const [c] = await asDir(`update public.ot_orders set status='CANCELLED', cancel_reason='งานเสร็จก่อนกำหนด' where id=$1 returning *`, [o.id]);
    expect(c).toMatchObject({ status: 'CANCELLED', cancelled_by: U.director });
    await expect(addSlot(o.id, T(WED, '17:00'), T(WED, '19:00'))).rejects.toThrow(/OT_ORDER_NOT_ACTIVE/);
    await expect(addMember(o.id, U.staff1)).rejects.toThrow(/OT_ORDER_NOT_ACTIVE/);
  });
});

describe('ลงเวลา OT', () => {
  it('ระบบปิดอยู่ → OT_DISABLED (ค่าเริ่มต้น)', async () => {
    await expect(punch(U.staff1, wed.id, T(WED, '15:05'))).rejects.toThrow(/OT_DISABLED/);
    await setOt({ enabled: true });
  });

  it('ไม่อยู่ในรายชื่อ → OT_NOT_APPROVED · นอกช่วงเวลา → OT_OUTSIDE_WINDOW · ยังไม่เริ่ม → OT_START_REQUIRED', async () => {
    await expect(punch(U.staff3, wed.id, T(WED, '15:05'))).rejects.toThrow(/OT_NOT_APPROVED/);
    await expect(punch(U.staff1, wed.id, T(WED, '14:00'))).rejects.toThrow(/OT_OUTSIDE_WINDOW/);   // ก่อนเวลา > 30 นาที
    await expect(punch(U.staff1, wed.id, T(WED, '20:00'))).rejects.toThrow(/OT_OUTSIDE_WINDOW/);   // หมดช่วง
    await expect(punch(U.staff1, wed.id, T(WED, '16:00'), { type: 'END' })).rejects.toThrow(/OT_START_REQUIRED/);
  });

  it('ปลอมผู้ลงเวลา/เวลาเซิร์ฟเวอร์/สถานะพิกัดไม่ได้', async () => {
    await expect(asUser(db, U.staff1, `insert into public.ot_events(organization_id,user_id,slot_id,event_type,latitude,longitude,accuracy_meters,position_timestamp,client_reported_time,idempotency_key)
      values ($1,$2,$3,'START',14.9,100.3,10,now(),now(),'forged-user-1')`, [ORG, U.staff2, wed.id], { now: T(WED, '15:05') })).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.staff1, `insert into public.ot_events(organization_id,slot_id,event_type,server_timestamp,latitude,longitude,accuracy_meters,position_timestamp,client_reported_time,idempotency_key)
      values ($1,$2,'START','2026-12-16T08:00:00Z',14.9,100.3,10,now(),now(),'forged-time-1')`, [ORG, wed.id], { now: T(WED, '15:05') })).rejects.toThrow(/permission denied/);
  });

  it('พิกัดไม่ผ่านเกณฑ์ → ปฏิเสธ (ความแม่นยำ / พิกัดเก่า)', async () => {
    await expect(punch(U.staff1, wed.id, T(WED, '15:05'), { acc: 500 })).rejects.toThrow(/ACCURACY_TOO_LOW/);
    await expect(punch(U.staff1, wed.id, T(WED, '15:05'), { posAgeS: 900 })).rejects.toThrow(/POSITION_STALE/);
  });

  it('เริ่ม: เวลาเซิร์ฟเวอร์ · จำแนกพื้นที่ · เริ่มซ้ำไม่ได้', async () => {
    const e = await punch(U.staff1, wed.id, T(WED, '15:10'));
    expect(new Date(e.server_timestamp).toISOString()).toBe(new Date(T(WED, '15:10')).toISOString());
    expect(e).toMatchObject({ user_id: U.staff1, order_id: order.id, location_status: 'OFFICE', flags: [] });
    await expect(punch(U.staff1, wed.id, T(WED, '15:20'))).rejects.toThrow(/duplicate key/);
  });

  it('สิ้นสุด: ต้องระบุรายละเอียดงาน · หลังหมดช่วงยังลงได้แต่มีเครื่องหมาย END_AFTER_WINDOW', async () => {
    await expect(punch(U.staff1, wed.id, T(WED, '20:30'), { type: 'END', detail: 'สั้น' })).rejects.toThrow(/ot_events_detail_check/);
    const e = await punch(U.staff1, wed.id, T(WED, '20:30'), { type: 'END' });
    expect(e.flags).toEqual(['END_AFTER_WINDOW']);
    await expect(asUser(db, U.staff1, `update public.ot_events set work_detail='x' where id=$1`, [e.id])).rejects.toThrow(/permission denied/);
    await expect(db.query(`delete from public.ot_events where id=$1`, [e.id])).rejects.toThrow(/IMMUTABLE_RECORD/);
  });

  it('ลงเวลานอกสำนักงาน → บันทึกได้ แต่มีเครื่องหมาย OUTSIDE_OFFICE ให้ผู้รับรองพิจารณา · เริ่มก่อนเวลาไม่เกิน 30 นาที → EARLY_START', async () => {
    const e = await punch(U.staff2, wed.id, T(WED, '14:45'), { lat: P.bangkok.lat, lng: P.bangkok.lng });
    expect(e.location_status).toBe('OUTSIDE_PROVINCE');
    expect(e.flags).toEqual(expect.arrayContaining(['EARLY_START', 'OUTSIDE_OFFICE']));
    await punch(U.staff2, wed.id, T(WED, '18:00'), { type: 'END' });
  });

  it('ข้ามวัน (ศุกร์ 22:00 → เสาร์ 02:00) และวันหยุด', async () => {
    await punch(U.staff1, night.id, T(FRI, '22:00'));
    await punch(U.staff1, night.id, T(SAT, '02:00'), { type: 'END' });
    await punch(U.staff1, sat.id, T(SAT, '09:00'));
    await punch(U.staff1, sat.id, T(SAT, '17:30'), { type: 'END' });
    await punch(U.director, sat.id, T(SAT, '09:00'));
    await punch(U.director, sat.id, T(SAT, '12:00'), { type: 'END' });
  });
});

describe('แยกเวลา: จริง / ในช่วงอนุมัติ / อาจใช้ประกอบการเบิก', () => {
  it('วันทำการ 15:10–20:30 ช่วงอนุมัติ 15:00–20:00 · ตัดเวลาราชการถึง 16:30', async () => {
    const [r] = await asDir(`select * from public.ot_records where slot_id=$1 and user_id=$2`, [wed.id, U.staff1]);
    expect(r).toMatchObject({ status: 'SUBMITTED', actual_minutes: 320, within_minutes: 290, employee_code: 'D-001', flags: ['END_AFTER_WINDOW'] });
    const d = await asDir(`select day::text, day_kind, actual_minutes, within_minutes, official_minutes, candidate_minutes from public.ot_record_days where slot_id=$1 and user_id=$2`, [wed.id, U.staff1]);
    expect(d).toEqual([{ day: WED, day_kind: 'WORKDAY', actual_minutes: 320, within_minutes: 290, official_minutes: 80, candidate_minutes: 210 }]);
  });

  it('ข้ามวัน: แยกส่วนวันศุกร์ (วันทำการ) และวันเสาร์ (วันหยุด)', async () => {
    const d = await asDir(`select day::text, day_kind, actual_minutes, within_minutes, official_minutes, candidate_minutes from public.ot_record_days where slot_id=$1 and user_id=$2 order by day`, [night.id, U.staff1]);
    expect(d).toEqual([
      { day: FRI, day_kind: 'WORKDAY', actual_minutes: 120, within_minutes: 120, official_minutes: 0, candidate_minutes: 120 },
      { day: SAT, day_kind: 'HOLIDAY', actual_minutes: 120, within_minutes: 120, official_minutes: 0, candidate_minutes: 120 },
    ]);
  });

  it('ยังไม่รับรอง → เวลาที่อาจใช้ประกอบการเบิก = 0', async () => {
    const [t] = await asDir(`select * from public.ot_daily_totals where user_id=$1 and day=$2`, [U.staff1, WED]);
    expect(t).toMatchObject({ sessions: 1, certified_candidate_minutes: 0, claimable_minutes: 0, pending_sessions: 1, cap_minutes: null });
  });
});

describe('การรับรอง', () => {
  it('บุคลากรทั่วไป / HR (สำหรับรายการของบุคลากรทั่วไปเมื่อมี ผอ.) / ต่างหน่วยงาน รับรองไม่ได้', async () => {
    await expect(review(U.staff2, wed.id, U.staff1, 'CERTIFIED')).rejects.toThrow(/row-level security/);
    await expect(review(U.other, wed.id, U.staff1, 'CERTIFIED')).rejects.toThrow(/row-level security|foreign key/);
  });

  it('ห้ามรับรองรายการของตนเอง (ผอ.) · ปลอมผู้รับรองไม่ได้', async () => {
    await expect(review(U.director, sat.id, U.director, 'CERTIFIED')).rejects.toThrow(/row-level security/);
    await expect(asUser(db, U.director, `insert into public.ot_reviews(organization_id,slot_id,user_id,decision,reviewed_by) values ($1,$2,$3,'CERTIFIED',$4)`, [ORG, wed.id, U.staff1, U.hr], DIR))
      .rejects.toThrow(/permission denied/);   // ช่องผู้รับรองไม่เปิดให้ระบุ — เซิร์ฟเวอร์ประทับเอง
  });

  it('ยังไม่ลงเวลาสิ้นสุด → รับรองไม่ได้ · ไม่รับรองต้องมีเหตุผล', async () => {
    await punch(U.staff2, sat.id, T(SAT, '10:00'));
    await expect(review(U.director, sat.id, U.staff2, 'CERTIFIED')).rejects.toThrow(/OT_NOT_FINISHED/);
    await expect(review(U.director, wed.id, U.staff2, 'REJECTED')).rejects.toThrow(/ot_reviews_reject_note/);
  });

  it('ผอ. รับรองรายการของบุคลากร · ผู้อนุมัติสำรองรับรองรายการของ ผอ. · บันทึก Audit Log', async () => {
    const [rv] = await review(U.director, wed.id, U.staff1, 'CERTIFIED');
    expect(rv.reviewed_by).toBe(U.director);
    await review(U.director, night.id, U.staff1, 'CERTIFIED');
    await review(U.director, sat.id, U.staff1, 'CERTIFIED');
    await review(U.hr, sat.id, U.director, 'CERTIFIED', null, { aal: 'aal1' });
    await review(U.director, wed.id, U.staff2, 'REJECTED', 'ลงเวลานอกพื้นที่โดยไม่มีหนังสืออนุมัติ');
    const a = await db.query(`select entity_type, action, count(*)::int n from public.audit_logs where entity_type in ('ot_orders','ot_slots','ot_members','ot_events','ot_reviews','ot_settings') group by 1,2 order by 1,2`);
    const m = Object.fromEntries(a.rows.map((r) => [`${r.entity_type}:${r.action}`, r.n]));
    expect(m['ot_reviews:INSERT']).toBe(5);
    expect(m['ot_events:OT_START']).toBeGreaterThanOrEqual(5);
    expect(m['ot_orders:UPDATE']).toBe(1);
    const ev = await db.query(`select details from public.audit_logs where entity_type='ot_events' limit 1`);
    expect(Object.keys(ev.rows[0].details)).not.toEqual(expect.arrayContaining(['latitude', 'longitude']));   // ไม่คัดลอกพิกัดลง Audit Log
  });

  it('พิจารณาใหม่ได้ (ล่าสุดมีผล) และเก็บประวัติเดิม · ลบ/แก้การรับรองไม่ได้', async () => {
    await review(U.director, wed.id, U.staff2, 'CERTIFIED', 'ได้รับหนังสืออนุมัติย้อนหลังแล้ว');
    expect((await asDir(`select status from public.ot_records where slot_id=$1 and user_id=$2`, [wed.id, U.staff2]))[0].status).toBe('CERTIFIED');
    expect((await asDir(`select count(*)::int n from public.ot_reviews where slot_id=$1 and user_id=$2`, [wed.id, U.staff2]))[0].n).toBe(2);
    await expect(db.query(`update public.ot_reviews set decision='REJECTED'`)).rejects.toThrow(/IMMUTABLE_RECORD/);
  });
});

describe('รวมรายวัน: เพดานและการตัดเศษ (ค่าตั้ง — ค่าเริ่มต้นไม่กำหนด)', () => {
  it('ไม่กำหนดเพดาน → เท่ากับเวลาที่รับรอง', async () => {
    const [t] = await asDir(`select * from public.ot_daily_totals where user_id=$1 and day=$2`, [U.staff1, WED]);
    expect(t).toMatchObject({ certified_candidate_minutes: 210, claimable_minutes: 210, pending_sessions: 0 });
    // วันเสาร์: 00:00–02:00 (ข้ามคืน) + 09:00–17:30 (ช่วงอนุมัติถึง 18:00) = 120 + 510
    const [s] = await asDir(`select * from public.ot_daily_totals where user_id=$1 and day=$2`, [U.staff1, SAT]);
    expect(s).toMatchObject({ day_kind: 'HOLIDAY', sessions: 2, certified_candidate_minutes: 630, claimable_minutes: 630 });
  });

  it('กำหนดเพดาน + ตัดเศษชั่วโมง → ใช้กับรายวัน', async () => {
    await setOt({ cap_workday_minutes: 240, cap_holiday_minutes: 420, round_down_hour: true, rule_note: 'ค่าทดสอบ — รอยืนยันระเบียบ' });
    const [t] = await asDir(`select * from public.ot_daily_totals where user_id=$1 and day=$2`, [U.staff1, WED]);
    expect(t).toMatchObject({ cap_minutes: 240, claimable_minutes: 180 });   // 210 → ตัดเศษ → 180
    const [s] = await asDir(`select * from public.ot_daily_totals where user_id=$1 and day=$2`, [U.staff1, SAT]);
    expect(s).toMatchObject({ cap_minutes: 420, claimable_minutes: 420 });
    await setOt({ cap_workday_minutes: null, cap_holiday_minutes: null, round_down_hour: false });
  });
});

describe('การมองเห็น', () => {
  it('บุคลากรเห็นเฉพาะของตนเอง · ผอ./HR เห็นทั้งหน่วยงาน · ต่างหน่วยงาน/anon ไม่เห็น', async () => {
    expect(await asUser(db, U.staff2, `select distinct user_id from public.ot_records`)).toEqual([{ user_id: U.staff2 }]);
    expect(await asUser(db, U.staff2, `select distinct user_id from public.ot_daily_totals`)).toEqual([{ user_id: U.staff2 }]);
    expect((await asDir(`select count(distinct user_id)::int n from public.ot_records`))[0].n).toBe(3);
    expect((await asUser(db, U.hr, `select count(distinct user_id)::int n from public.ot_records`))[0].n).toBe(3);
    expect(await asUser(db, U.other, `select * from public.ot_records`)).toEqual([]);
    expect(await asUser(db, U.other, `select * from public.ot_orders`)).toEqual([]);
    await expect(asUser(db, null, `select * from public.ot_records`)).rejects.toThrow(/permission denied/);
  });
});

describe('วันสิ้นสุดการเปิดใช้ และการยกเลิกคำสั่ง', () => {
  it('เลยวันสิ้นสุด → ลงเวลาไม่ได้ แต่ประวัติและรายงานยังอยู่ครบ', async () => {
    const o = await newOrder('คำสั่งเดือนมกราคม (สมมติ)');
    const s = await addSlot(o.id, T('2027-01-05', '17:00'), T('2027-01-05', '20:00'));
    await addMember(o.id, U.staff1);
    await setOt({ active_until: '2026-12-31' });
    await expect(punch(U.staff1, s.id, T('2027-01-05', '17:05'))).rejects.toThrow(/OT_DISABLED/);
    expect((await asUser(db, U.staff1, `select count(*)::int n from public.ot_records`))[0].n).toBe(3);
    await setOt({ active_until: null });
  });

  it('ยกเลิกคำสั่ง → ลงเวลาต่อไม่ได้ · รายการเดิมยังอยู่ · นำผู้ที่ลงเวลาแล้วออกจากรายชื่อไม่ได้ · ลบช่วงที่มีผู้ลงเวลาไม่ได้', async () => {
    await expect(asDir(`delete from public.ot_members where order_id=$1 and user_id=$2`, [order.id, U.staff1])).rejects.toThrow(/OT_MEMBER_HAS_RECORDS/);
    await expect(asDir(`delete from public.ot_slots where id=$1`, [wed.id])).rejects.toThrow(/foreign key/);
    await asDir(`update public.ot_orders set status='CANCELLED', cancel_reason='สิ้นสุดภารกิจ' where id=$1`, [order.id]);
    await expect(punch(U.staff2, sat.id, T(SAT, '15:00'), { type: 'END' })).rejects.toThrow(/OT_ORDER_NOT_ACTIVE/);
    expect((await asDir(`select count(*)::int n from public.ot_records where order_id=$1`, [order.id]))[0].n).toBe(6);
  });
});

describe('ตรวจอุปกรณ์ (Device Binding) และไม่กระทบการลงเวลาปกติ', () => {
  let o2: any; let s2: any; let device: string;
  const setMode = (m: string) => db.query(`insert into public.device_binding_settings(organization_id, mode) values ($1,$2) on conflict (organization_id) do update set mode = excluded.mode`, [ORG, m]);
  const pass = async (type: string) => (await db.query(`insert into public.device_passes(user_id, device_id, event_type) values ($1,$2,$3) returning id`, [U.staff3, device, type])).rows[0].id as string;

  beforeAll(async () => {
    o2 = await newOrder('คำสั่งทดสอบอุปกรณ์ (สมมติ)');
    const n = Date.now();
    s2 = await addSlot(o2.id, new Date(n - 3600_000).toISOString(), new Date(n + 3600_000).toISOString());
    await addMember(o2.id, U.staff3);
    device = (await db.query(`insert into public.user_devices(organization_id,user_id,device_key_id,device_public_key,credential_id,credential_jwk,credential_alg,status)
      values ($1,$2,'k-ot-staff3','spki','cred-ot-staff3','{}',-7,'ACTIVE') returning id`, [ORG, U.staff3])).rows[0].id;
  });
  afterAll(async () => { await setMode('OFF'); });

  it('ENFORCE: ไม่มีบัตรผ่าน → DEVICE_NOT_VERIFIED · บัตรผ่านการลงเวลาปกติ (CHECK_IN) ใช้กับ OT ไม่ได้', async () => {
    await setMode('ENFORCE');
    const now = new Date().toISOString();
    await expect(punch(U.staff3, s2.id, now)).rejects.toThrow(/DEVICE_NOT_VERIFIED/);
    const p = await pass('CHECK_IN');
    await expect(punch(U.staff3, s2.id, now)).rejects.toThrow(/DEVICE_NOT_VERIFIED/);
    expect((await db.query(`select used_at from public.device_passes where id=$1`, [p])).rows[0].used_at).toBeNull();
  });

  it('ENFORCE: มีบัตรผ่าน OT_START → บันทึกได้และบัตรถูกใช้ (ผูกกับรายการ)', async () => {
    const p = await pass('OT_START');
    const e = await punch(U.staff3, s2.id, new Date().toISOString());
    const r = (await db.query(`select used_at is not null used, event_id from public.device_passes where id=$1`, [p])).rows[0];
    expect(r).toEqual({ used: true, event_id: e.id });
  });

  it('MONITOR: ไม่มีบัตรผ่าน → บันทึกได้ มีเครื่องหมาย NO_DEVICE_PASS และบันทึกเหตุการณ์ความปลอดภัย', async () => {
    await setMode('MONITOR');
    await new Promise((r) => setTimeout(r, 1100));
    const e = await punch(U.staff3, s2.id, new Date().toISOString(), { type: 'END' });
    expect(e.flags).toContain('NO_DEVICE_PASS');
    expect((await db.query(`select count(*)::int n from public.device_security_events where user_id=$1 and reason like '%OT%'`, [U.staff3])).rows[0].n).toBe(1);
  });

  it('การลงเวลาราชการปกติทำงานเหมือนเดิม (OFF)', async () => {
    await setMode('OFF');
    const r = await attend(db, U.staff3, T('2026-12-21', '08:20'));
    expect(r).toMatchObject({ ok: true, code: 'RECORDED' });
  });
});

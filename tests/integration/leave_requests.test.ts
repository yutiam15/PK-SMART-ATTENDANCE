// ใบลาออนไลน์ (migration 20261212000100): ยื่นเอง → ผอ. อนุมัติ/ไม่อนุมัติ → ผอ. บันทึกวันลาตามใบลาที่อนุมัติ
// ฐานข้อมูลแยก (pksa_lreq) · ข้อมูลสมมติจาก supabase/seed
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { U, asUser, createDb, pool } from './db';

const DBNAME = 'pksa_lreq';
const ORG = '10000000-0000-4000-a000-000000000001';
let db: pg.Pool;
const submit = (who: string, type: string, s: string, e: string, days: number) =>
  asUser(db, who, `insert into public.leave_requests(organization_id,leave_type,start_date,end_date,days,reason)
    values ($1,$2,$3,$4,$5,'ธุระส่วนตัว') returning id, user_id, status`, [ORG, type, s, e, days]);
const decide = (who: string, id: string, status: string, by: string = who, at = 'now()') =>
  asUser(db, who, `update public.leave_requests set status=$2, decided_by=$3, decided_at=${at} where id=$1 returning status`, [id, status, by]);
const record = (who: string, r: { id: string; user: string; type: string; s: string; e: string; days: number }, source = 'REQUEST') =>
  asUser(db, who, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date,days,source,request_id) values ($1,$2,$3,$4,$5,$6,$7,$8) returning recorded_by`,
    [ORG, r.user, r.type, r.s, r.e, r.days, source, r.id]);

beforeAll(async () => { createDb(DBNAME); db = pool(DBNAME); }, 120_000);
afterAll(async () => { await db?.end(); });

describe('ใบลาออนไลน์', () => {
  let a: string; // ใบลาที่จะอนุมัติ (staff1)
  let b: string; // ใบลาที่จะไม่อนุมัติ (staff2)

  it('บุคลากรยื่นใบลาของตนเองได้ สถานะรอพิจารณา · ผู้ยื่นคือผู้เรียกจริง', async () => {
    const [r] = await submit(U.staff1, 'PERSONAL', '2026-12-14', '2026-12-15', 2);
    expect(r).toMatchObject({ user_id: U.staff1, status: 'PENDING' });
    a = r.id;
    b = (await submit(U.staff2, 'SICK', '2026-12-16', '2026-12-16', 0.5))[0].id;
  });

  it('ปฏิเสธ: ยื่นแทนผู้อื่น · ยื่นแบบอนุมัติแล้ว · วันลาไม่ถูกต้อง · ไม่มีเหตุผล', async () => {
    await expect(asUser(db, U.staff1, `insert into public.leave_requests(organization_id,user_id,leave_type,start_date,end_date,days,reason) values ($1,$2,'SICK','2026-12-14','2026-12-14',1,'x')`, [ORG, U.staff2]))
      .rejects.toThrow(/permission denied|row-level security/);
    await expect(asUser(db, U.staff1, `insert into public.leave_requests(organization_id,leave_type,start_date,end_date,days,reason,status) values ($1,'SICK','2026-12-14','2026-12-14',1,'x','APPROVED')`, [ORG]))
      .rejects.toThrow(/permission denied/);
    await expect(submit(U.staff1, 'SICK', '2026-12-14', '2026-12-14', 2)).rejects.toThrow(/check/);
    await expect(submit(U.staff1, 'SICK', '2026-12-14', '2026-12-14', 0.3)).rejects.toThrow(/check/);
    await expect(submit(U.staff1, 'LATE', '2026-12-14', '2026-12-14', 1)).rejects.toThrow(/leave_type_check/);
    await expect(asUser(db, U.staff1, `insert into public.leave_requests(organization_id,leave_type,start_date,end_date,days,reason) values ($1,'SICK','2026-12-14','2026-12-14',1,'  ')`, [ORG]))
      .rejects.toThrow(/check/);
  });

  it('มองเห็น: บุคลากรเห็นเฉพาะของตนเอง · ผอ./HR เห็นทั้งหน่วยงาน · anon ไม่มีสิทธิ์', async () => {
    expect(await asUser(db, U.staff1, `select distinct user_id from public.leave_requests`)).toEqual([{ user_id: U.staff1 }]);
    expect((await asUser(db, U.director, `select count(*)::int n from public.leave_requests`))[0].n).toBe(2);
    expect((await asUser(db, U.hr, `select count(*)::int n from public.leave_requests`))[0].n).toBe(2);
    await expect(asUser(db, null, `select * from public.leave_requests`)).rejects.toThrow(/permission denied/);
  });

  it('ผู้ยื่นแก้วันที่ไม่ได้ · อนุมัติตนเองไม่ได้ · บุคลากรอื่น/HR อนุมัติไม่ได้', async () => {
    await expect(asUser(db, U.staff1, `update public.leave_requests set start_date='2026-12-01' where id=$1`, [a])).rejects.toThrow(/permission denied/);
    await expect(decide(U.staff1, a, 'APPROVED')).rejects.toThrow(/row-level security/); // ผู้ยื่นเปลี่ยนได้แค่ยกเลิก
    await expect(decide(U.staff1, a, 'CANCELLED', U.staff1)).rejects.toThrow(/row-level security|check/); // ยกเลิกห้ามมีผู้พิจารณา
    expect(await decide(U.staff2, a, 'APPROVED')).toEqual([]);
    expect(await decide(U.hr, a, 'APPROVED')).toEqual([]);
  });

  it('ผอ. ต้องลงชื่อตนเองและเวลาปัจจุบัน · ผอ. อนุมัติใบลาตนเองไม่ได้', async () => {
    await expect(decide(U.director, a, 'APPROVED', U.hr)).rejects.toThrow(/row-level security/);
    await expect(decide(U.director, a, 'APPROVED', U.director, `now() - interval '2 days'`)).rejects.toThrow(/row-level security/);
    const [own] = await submit(U.director, 'VACATION', '2026-12-21', '2026-12-21', 1);
    await expect(decide(U.director, own.id, 'APPROVED')).rejects.toThrow(/row-level security|not_self_decided/);
  });

  it('ผอ. ยังบันทึกวันลาไม่ได้ก่อนอนุมัติ → อนุมัติ → บันทึกได้เฉพาะข้อมูลตรงกับใบลา · ครั้งเดียว', async () => {
    const r = { id: a, user: U.staff1, type: 'PERSONAL', s: '2026-12-14', e: '2026-12-15', days: 2 };
    await expect(record(U.director, r)).rejects.toThrow(/row-level security/);
    expect(await decide(U.director, a, 'APPROVED')).toEqual([{ status: 'APPROVED' }]);
    expect(await decide(U.director, a, 'REJECTED')).toEqual([]);                  // พิจารณาแล้วเปลี่ยนไม่ได้
    await expect(record(U.director, { ...r, days: 1 })).rejects.toThrow(/row-level security/);
    await expect(record(U.director, { ...r, type: 'VACATION' })).rejects.toThrow(/row-level security/);
    await expect(record(U.director, r, 'MANUAL')).rejects.toThrow(/row-level security|request_source_check/);
    expect(await record(U.director, r)).toEqual([{ recorded_by: U.director }]);
    await expect(record(U.director, r)).rejects.toThrow(/unique/);
    const d = await asUser(db, U.director, `select public.get_dashboard('2026-12-14') as r`);
    expect(JSON.stringify(d[0].r)).toContain('ON_LEAVE');
  });

  it('ไม่อนุมัติ → บันทึกวันลาไม่ได้ · ผู้ยื่นยกเลิกใบที่พิจารณาแล้วไม่ได้', async () => {
    expect(await decide(U.director, b, 'REJECTED')).toEqual([{ status: 'REJECTED' }]);
    await expect(record(U.director, { id: b, user: U.staff2, type: 'SICK', s: '2026-12-16', e: '2026-12-16', days: 0.5 })).rejects.toThrow(/row-level security/);
    expect(await asUser(db, U.staff2, `update public.leave_requests set status='CANCELLED' where id=$1 returning id`, [b])).toEqual([]);
  });

  it('ผู้ยื่นยกเลิกใบที่รอพิจารณาได้ · ลบใบลาไม่ได้ · มีบันทึก Audit', async () => {
    const [c] = await submit(U.staff3, 'VACATION', '2026-12-28', '2026-12-29', 2);
    expect(await asUser(db, U.staff3, `update public.leave_requests set status='CANCELLED' where id=$1 returning status`, [c.id])).toEqual([{ status: 'CANCELLED' }]);
    await expect(asUser(db, U.staff3, `delete from public.leave_requests where id=$1`, [c.id])).rejects.toThrow(/permission denied/);
    const n = await db.query(`select count(*)::int n from public.audit_logs where entity_type = 'leave_requests'`);
    expect(n.rows[0].n).toBeGreaterThanOrEqual(6);
  });

  it('HR ยังบันทึกการลาแบบเดิมได้ · ห้ามใส่ request_id กับที่มาอื่น', async () => {
    await expect(record(U.hr, { id: a, user: U.staff1, type: 'SICK', s: '2026-12-22', e: '2026-12-22', days: 1 }, 'MANUAL')).rejects.toThrow(/request_source_check/);
    const ok = await asUser(db, U.hr, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date,days) values ($1,$2,'SICK','2026-12-22','2026-12-22',1) returning source`, [ORG, U.staff1]);
    expect(ok).toEqual([{ source: 'MANUAL' }]);
  });
});

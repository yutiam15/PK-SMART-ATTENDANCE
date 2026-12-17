// คำสั่ง 041/2569: ลงเวลาเข้า–ออก ณ หน่วยรับตรวจ — ทำงานร่วมกับ 039 (ออกตรวจ) และ 040 (GPS ขัดข้อง) · ไม่กระทบการลงเวลาปกติ
// ฐานข้อมูลแยก (pksa_fa041) · ข้อมูลสมมติจาก supabase/seed เท่านั้น
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { P, U, ack, asUser, attend, createDb, installTestClock, pool } from './db';

const DBNAME = 'pksa_fa041';
const ORG = '10000000-0000-4000-a000-000000000001';
const T = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString();
const FIELD = { ...P.inProvince, workType: 'AUDIT_FIELD', detail: 'ตรวจสอบ อบต.ตัวอย่าง (สมมติ)' };
let db: pg.Pool;

const summary = async (user: string, date: string) =>
  (await db.query(`select attendance_status::text s, approval_status::text a, check_in_at, check_out_at
                     from public.attendance_daily_summary where user_id=$1 and work_date=$2`, [user, date])).rows[0];
const report = async (user: string, kind: string, from: string, to: string) =>
  (await asUser(db, user, `select public.get_report($1,$2::date,$3::date) r`, [kind, from, to]))[0].r;

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.director, U.hr, U.staff1, U.staff2, U.staff3]) await ack(db, u);
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('ข้อ 1–3: เวลาจริงจาก Server · ไม่จัดเป็นมาสาย/ออกก่อน · Dashboard/รายงานได้เวลาจริง', () => {
  const D = '2026-12-21'; // จันทร์ · เวลาทำการตัวอย่าง 08:30–16:30
  it('ออกตรวจ เข้า 10:20 ออก 14:10 → สรุปรายวันเก็บเวลาจริง สถานะไม่ใช่มาสาย/ออกก่อน', async () => {
    expect((await attend(db, U.staff3, T(D, '10:20'), FIELD)).ok).toBe(true);
    expect((await attend(db, U.staff3, T(D, '14:10'), { ...FIELD, type: 'CHECK_OUT' })).ok).toBe(true);
    const s = await summary(U.staff3, D);
    expect(['FIELD_AUDIT', 'FIELD_AUDIT_REVIEW']).toContain(s.s);
    expect(new Date(s.check_in_at).toISOString()).toBe(T(D, '10:20'));
    expect(new Date(s.check_out_at).toISOString()).toBe(T(D, '14:10'));
  });
  it('get_dashboard (ผู้อำนวยการ): แถวมีเวลาเข้า–ออกจริง และไม่ถูกนับใน late / early_leave', async () => {
    const r = (await asUser(db, U.director, `select public.get_dashboard($1::date, null) r`, [D]))[0].r;
    const row = r.rows.find((x: any) => x.id === U.staff3);
    expect(new Date(row.check_in_at).toISOString()).toBe(T(D, '10:20'));
    expect(new Date(row.check_out_at).toISOString()).toBe(T(D, '14:10'));
    expect(['LATE', 'EARLY_LEAVE', 'LATE_AND_EARLY_LEAVE']).not.toContain(row.attendance_status);
    expect(r.counts.late).toBe(0);
    expect(r.counts.early_leave).toBe(0);
  });
  it('รายงานรายวัน/รายเดือน: ไม่นับเป็นหลังเวลา/ออกก่อนเวลา แต่ยังนับเป็นวันที่ลงเวลา', async () => {
    const daily = await report(U.director, 'DAILY', D, D);
    const d = daily.rows.find((x: any) => x.employee_code && x.full_name && new Date(x.check_in_at ?? 0).toISOString() === T(D, '10:20'));
    expect(d).toBeTruthy();
    expect(['FIELD_AUDIT', 'FIELD_AUDIT_REVIEW']).toContain(d.attendance_status);
    const m = await report(U.director, 'MONTHLY', D, D);
    const tot = m.rows.reduce((a: any, x: any) => ({ late: a.late + Number(x.late ?? 0), early: a.early + Number(x.early_leave ?? 0), ci: a.ci + Number(x.checked_in_days ?? 0) }), { late: 0, early: 0, ci: 0 });
    expect(tot).toEqual({ late: 0, early: 0, ci: 1 });
  });
});

describe('ข้อ 5: ไม่กระทบการลงเวลาปกติที่สำนักงาน', () => {
  const D = '2026-12-22';
  it('สำนักงาน เข้า 09:00 → ยังเป็นหลังเวลาที่กำหนดตามเดิม · ออก 15:00 → ออกก่อนเวลาตามเดิม', async () => {
    const a = await attend(db, U.staff2, T(D, '09:00'), P.office);
    expect(a.ok).toBe(true);
    expect(a.event.attendance_flags).toContain('LATE');
    await attend(db, U.staff2, T(D, '15:00'), { ...P.office, type: 'CHECK_OUT' });
    expect((await summary(U.staff2, D)).s).toBe('LATE_AND_EARLY_LEAVE');
  });
});

describe('ข้อ 5–6: ทำงานร่วมกับ GPS ขัดข้อง (040) — ประเภทออกตรวจ', () => {
  const D = '2026-12-23';
  let req: any;
  it('ยื่นคำขอสำรองประเภทออกตรวจ 10:05 → วันนั้น "รอพิจารณา" (ยังไม่นับเป็นลงเวลาสำเร็จ) · ไม่มีรายการลงเวลา', async () => {
    req = (await asUser(db, U.staff1, `insert into public.gps_fallback_requests(organization_id, event_type, error_code, attempts, platform, is_pwa,
        permission_state, work_type, work_detail, reason, idempotency_key)
      values ($1,'CHECK_IN','TIMEOUT',3,'SAMSUNG_INTERNET',true,'granted','AUDIT_FIELD','ตรวจสอบ อบต.ตัวอย่าง (สมมติ)','อ่านพิกัดไม่ได้ที่หน่วยรับตรวจ','fa041-gps-1') returning *`,
      [ORG], { now: T(D, '10:05') }))[0];
    expect((await summary(U.staff1, D)).s).toBe('PENDING_REVIEW');
    expect((await db.query(`select count(*) from public.attendance_events where user_id=$1 and work_date=$2`, [U.staff1, D])).rows[0].count).toBe('0');
  });
  it('รับรองเวลา + อนุมัติ → เวลาเข้า = เวลาที่รับรอง (10:05) · สถานะออกตรวจ ไม่ใช่มาสาย', async () => {
    await asUser(db, U.director, `update public.gps_fallback_requests set certified_basis='SUBMITTED', certified_reason=$2, certified_evidence=$3 where id=$1`,
      [req.id, 'ตรวจสอบกับหัวหน้าทีมตรวจแล้วว่าอยู่ที่หน่วยรับตรวจจริง', 'หัวหน้าทีมยืนยันทางโทรศัพท์'], { now: T(D, '11:00') });
    const r = (await asUser(db, U.director, `select public.decide_correction_request($1,'APPROVED','ตรวจสอบแล้ว') r`, [req.correction_request_id], { now: T(D, '11:01') }))[0].r;
    expect(r.ok).toBe(true);
    const s = await summary(U.staff1, D);
    expect(new Date(s.check_in_at).toISOString()).toBe(T(D, '10:05'));
    expect(['FIELD_AUDIT', 'FIELD_AUDIT_REVIEW']).toContain(s.s);
  });
});

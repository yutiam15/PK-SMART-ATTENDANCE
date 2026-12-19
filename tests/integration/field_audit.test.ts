// คำสั่ง 039/2569: "ออกตรวจ ณ หน่วยรับตรวจ" (AUDIT_FIELD) ไม่ประเมินมาสาย/ออกก่อน/นอกวันทำการ
// ฐานข้อมูลแยก (pksa_field) · ข้อมูลสมมติจาก supabase/seed · เวลาทำการตัวอย่าง 08:30–16:30 (grace 0)
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { P, U, ack, asUser, attend, createDb, installTestClock, pool } from './db';

const DBNAME = 'pksa_field';
const ORG = '10000000-0000-4000-a000-000000000001';
const T = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString();
const FIELD = { ...P.inProvince, workType: 'AUDIT_FIELD', detail: 'ตรวจสอบ อบต.ตัวอย่าง (สมมติ)' };
const EVAL_FLAGS = ['LATE', 'EARLY_LEAVE', 'NON_WORKING_DAY'];
let db: pg.Pool;

const summary = async (user: string, date: string) =>
  (await db.query(`select attendance_status::text as status, check_in_at, check_out_at, work_type::text, approval_status::text
                     from public.attendance_daily_summary where user_id = $1 and work_date = $2`, [user, date])).rows[0];
const assign = (user: string, date: string, end = date) => db.query(
  `insert into public.work_assignments(organization_id, user_id, work_type, title, location_text, order_ref, start_date, end_date, approved_by, approved_at)
   values ($1, $2, 'AUDIT_FIELD', 'ออกตรวจหน่วยรับตรวจ (สมมติ)', 'อบต.ตัวอย่าง', 'คำสั่งสมมติ 1/2569', $3, $4, $5, now())`, [ORG, user, date, end, U.director]);

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.director, U.hr, U.staff1, U.staff2, U.staff3]) await ack(db, u);
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('มีคำสั่งมอบหมายที่อนุมัติแล้ว (มีหลักฐาน)', () => {
  const D = '2026-12-14'; // จันทร์
  it('เข้า 09:15 / ออก 15:45 → บันทึกเวลาจริง ไม่มีธงมาสาย/ออกก่อน สถานะ FIELD_AUDIT', async () => {
    await assign(U.staff1, D);
    const a = await attend(db, U.staff1, T(D, '09:15'), FIELD);
    expect(a.ok).toBe(true);
    expect(a.event.server_timestamp).toBe(new Date(T(D, '09:15')).toISOString().replace('.000Z', '+00:00').replace('Z', '+00:00'));
    expect(a.event.attendance_flags).toContain('COVERED_BY_ASSIGNMENT');
    for (const f of EVAL_FLAGS) expect(a.event.attendance_flags).not.toContain(f);
    const b = await attend(db, U.staff1, T(D, '15:45'), { ...FIELD, type: 'CHECK_OUT' });
    expect(b.ok).toBe(true);
    for (const f of EVAL_FLAGS) expect(b.event.attendance_flags).not.toContain(f);
    const s = await summary(U.staff1, D);
    expect(s.status).toBe('FIELD_AUDIT');
    expect(new Date(s.check_in_at).toISOString()).toBe(new Date(T(D, '09:15')).toISOString());
    expect(new Date(s.check_out_at).toISOString()).toBe(new Date(T(D, '15:45')).toISOString());
  });
  it('เก็บข้อมูลดิบครบ: พิกัด ระยะ ประเภทงาน รายละเอียด (หน่วยรับตรวจ) และ audit log ยังมีธงที่ระบบคำนวณครั้งแรก', async () => {
    const e = (await db.query(`select latitude, longitude, distance_from_office, location_status::text, work_type::text, work_detail, server_timestamp, effective_time
                                 from public.attendance_events where user_id = $1 and work_date = '2026-12-14' and event_type = 'CHECK_IN'`, [U.staff1])).rows[0];
    expect(e).toMatchObject({ latitude: P.inProvince.lat, longitude: P.inProvince.lng, location_status: 'INSIDE_PROVINCE', work_type: 'AUDIT_FIELD', work_detail: FIELD.detail });
    expect(e.server_timestamp.getTime()).toBe(e.effective_time.getTime());
    const a = (await db.query(`select details from public.audit_logs where actor_id = $1 and action = 'ATTENDANCE_CHECK_IN' order by id desc limit 1`, [U.staff1])).rows[0];
    expect(a.details.flags).toContain('LATE');
  });
  it('วันหยุด (เสาร์) → ไม่ติดธงวันหยุด สถานะ FIELD_AUDIT (ไม่ใช่แจ้งเตือนนอกเวลาราชการ)', async () => {
    const S = '2026-12-19';
    await assign(U.staff2, S);
    const a = await attend(db, U.staff2, T(S, '07:10'), FIELD);
    expect(a.ok).toBe(true);
    for (const f of EVAL_FLAGS) expect(a.event.attendance_flags).not.toContain(f);
    expect((await summary(U.staff2, S)).status).toBe('FIELD_AUDIT');
  });
});

describe('ยังไม่มีหลักฐานยืนยัน (เลือกประเภทงานเอง)', () => {
  const D = '2026-12-15';
  it('ไม่อนุมัติอัตโนมัติ: รายการรอพิจารณา สถานะ "รอตรวจสอบประเภทการปฏิบัติงาน" ไม่ใช่มาสาย', async () => {
    const a = await attend(db, U.staff2, T(D, '10:05'), FIELD);
    expect(a.ok).toBe(true);
    expect(a.event.approval_status).toBe('PENDING');
    for (const f of EVAL_FLAGS) expect(a.event.attendance_flags).not.toContain(f);
    expect((await summary(U.staff2, D)).status).toBe('FIELD_AUDIT_REVIEW');
  });
  it('ผู้มีสิทธิ์อนุมัติรายการแล้ว → FIELD_AUDIT (ตามสิทธิ์เดิม)', async () => {
    const ev = (await db.query(`select id from public.attendance_events where user_id = $1 and work_date = $2`, [U.staff2, D])).rows[0];
    const r = await asUser(db, U.director, `select public.decide_attendance_event($1,'APPROVED','มีบันทึกมอบหมายออกตรวจ') as r`, [ev.id]);
    expect(r[0].r.ok).toBe(true);
    expect((await summary(U.staff2, D)).status).toBe('FIELD_AUDIT');
  });
  it('ไม่อนุมัติ → ไม่ได้รับอนุมัติ (ไม่จัดเป็นมาสาย)', async () => {
    const D2 = '2026-12-16';
    await attend(db, U.staff3, T(D2, '09:40'), FIELD);
    const ev = (await db.query(`select id from public.attendance_events where user_id = $1 and work_date = $2`, [U.staff3, D2])).rows[0];
    await asUser(db, U.director, `select public.decide_attendance_event($1,'REJECTED','ไม่มีคำสั่งมอบหมาย') as r`, [ev.id]);
    expect((await summary(U.staff3, D2)).status).toBe('NOT_APPROVED');
  });
});

describe('ไม่กระทบการลงเวลาปกติ', () => {
  it('สำนักงาน 09:15 → ยังเป็นมาสาย (LATE) ตามหลักเกณฑ์เดิม', async () => {
    const D = '2026-12-17';
    const a = await attend(db, U.staff3, T(D, '09:15'));
    expect(a.event.attendance_flags).toContain('LATE');
    expect((await summary(U.staff3, D)).status).toBe('LATE');
  });
  it('สำนักงาน 08:20 / ออก 16:40 → ON_TIME', async () => {
    const D = '2026-12-18';
    await attend(db, U.staff3, T(D, '08:20'));
    await attend(db, U.staff3, T(D, '16:40'), { type: 'CHECK_OUT' });
    expect((await summary(U.staff3, D)).status).toBe('ON_TIME');
  });
  it('เข้าสำนักงานสาย แล้วออกไปตรวจ: ส่วนที่สำนักงานยังประเมินตามเดิม (LATE) ส่วนออกตรวจไม่ประเมินออกก่อน', async () => {
    const D = '2026-12-21';
    await assign(U.staff1, D);
    await attend(db, U.staff1, T(D, '09:00'));
    const out = await attend(db, U.staff1, T(D, '14:00'), { ...FIELD, type: 'CHECK_OUT' });
    expect(out.event.attendance_flags).not.toContain('EARLY_LEAVE');
    expect((await summary(U.staff1, D)).status).toBe('LATE');
  });
  it('เข้าสำนักงานตรงเวลา แล้วออกไปตรวจก่อนเวลาเลิก → FIELD_AUDIT', async () => {
    const D = '2026-12-22';
    await assign(U.staff1, D);
    await attend(db, U.staff1, T(D, '08:10'));
    await attend(db, U.staff1, T(D, '13:30'), { ...FIELD, type: 'CHECK_OUT' });
    expect((await summary(U.staff1, D)).status).toBe('FIELD_AUDIT');
  });
});

describe('เปลี่ยนประเภทงานย้อนหลังต้องผ่านการอนุมัติตามสิทธิ์เดิม', () => {
  const D = '2026-12-23';
  let reqId: string;
  it('ยื่นคำขอเปลี่ยนเป็นออกตรวจ: ระหว่างรอ สถานะยังเป็น LATE (ไม่เปลี่ยนเอง)', async () => {
    const a = await attend(db, U.staff3, T(D, '09:30'));
    expect((await summary(U.staff3, D)).status).toBe('LATE');
    const r = await asUser(db, U.staff3,
      `select public.submit_correction_request($1,'WRONG_WORK_TYPE','CHECK_IN',$2,'AUDIT_FIELD','ตรวจสอบ อบต.ตัวอย่าง (สมมติ)','เลือกประเภทงานผิด วันนั้นออกตรวจหน่วยรับตรวจ',null,$3) as r`,
      [D, T(D, '09:30'), a.event.id], { now: T(D, '12:00') });
    expect(r[0].r.ok).toBe(true);
    reqId = r[0].r.id;
    expect((await summary(U.staff3, D)).status).toBe('LATE');
  });
  it('ผู้ยื่นอนุมัติเองไม่ได้', async () => {
    const r = await asUser(db, U.staff3, `select public.decide_correction_request($1,'APPROVED','ok') as r`, [reqId]);
    expect(r[0].r.ok).toBe(false);
  });
  it('ผู้อำนวยการอนุมัติ → สถานะเป็น FIELD_AUDIT และรายการเดิมยังอยู่ครบ', async () => {
    const r = await asUser(db, U.director, `select public.decide_correction_request($1,'APPROVED','ตรวจสอบคำสั่งแล้ว') as r`, [reqId], { now: T(D, '13:00') });
    expect(r[0].r.ok).toBe(true);
    expect((await summary(U.staff3, D)).status).toBe('FIELD_AUDIT');
    const ev = (await db.query(`select source::text, work_type::text from public.attendance_events where user_id = $1 and work_date = $2 order by created_at`, [U.staff3, D])).rows;
    expect(ev).toEqual([{ source: 'DEVICE_GPS', work_type: 'OFFICE' }, { source: 'CORRECTION', work_type: 'AUDIT_FIELD' }]);
  });
});

describe('Dashboard และรายงาน', () => {
  it('Dashboard: วันที่มีออกตรวจไม่ถูกนับเป็นมาสาย และแถวแสดง FIELD_AUDIT', async () => {
    const r = (await asUser(db, U.director, `select public.get_dashboard('2026-12-14') as r`))[0].r;
    expect(r.ok).toBe(true);
    const row = r.rows.find((x: any) => x.id === U.staff1);
    expect(row).toMatchObject({ attendance_status: 'FIELD_AUDIT', work_type: 'AUDIT_FIELD' });
    expect(r.counts.late).toBe(r.rows.filter((x: any) => ['LATE', 'LATE_AND_EARLY_LEAVE'].includes(x.attendance_status)).length);
  });
  it('รายงานรายเดือน: วันออกตรวจไม่นับมาสาย/ออกก่อน · รายงานรายวันแสดงเวลาจริงและประเภทงาน', async () => {
    const m = (await asUser(db, U.director, `select public.get_report('MONTHLY','2026-12-14','2026-12-22',null,$1) as r`, [U.staff1]))[0].r;
    expect(m.ok).toBe(true);
    // 21 ธ.ค. เข้าสำนักงานสาย = 1 วัน · 14 และ 22 ธ.ค. (ออกตรวจ) ไม่นับ
    expect(m.rows[0]).toMatchObject({ late: 1, early_leave: 0 });
    const d = (await asUser(db, U.director, `select public.get_report('INDIVIDUAL','2026-12-14','2026-12-14',null,$1) as r`, [U.staff1]))[0].r;
    expect(d.rows[0]).toMatchObject({ attendance_status: 'FIELD_AUDIT', work_type: 'AUDIT_FIELD' });
    expect(new Date(d.rows[0].check_in_at).toISOString()).toBe(new Date(T('2026-12-14', '09:15')).toISOString());
  });
});

describe('ความปลอดภัยและการติดตั้ง', () => {
  it('ไม่เปิดสิทธิ์ใหม่: schema field_audit ไม่มีสิทธิ์ usage สำหรับ anon/authenticated และ anon ยังอ่านตารางไม่ได้', async () => {
    const r = (await db.query(`select has_schema_privilege('anon','field_audit','usage') a, has_schema_privilege('authenticated','field_audit','usage') u`)).rows[0];
    expect(r).toEqual({ a: false, u: false });
    await expect(asUser(db, null, `select * from public.attendance_daily_summary limit 1`)).rejects.toThrow(/permission denied/);
  });
  it('สคริปต์คำนวณใหม่ (ops) แก้เฉพาะสรุปรายวัน ไม่แตะข้อมูลดิบ', async () => {
    // จำลองข้อมูลก่อนติดตั้ง: ปิด trigger ชั่วคราวในฐานทดสอบ แล้วลงเวลาออกตรวจสาย
    const D = '2026-12-24';
    await db.query(`alter table public.attendance_daily_summary disable trigger attendance_daily_summary_field_audit`);
    await assign(U.staff2, D);
    await attend(db, U.staff2, T(D, '09:20'), FIELD);
    expect((await summary(U.staff2, D)).status).toBe('LATE');
    await db.query(`alter table public.attendance_daily_summary enable trigger attendance_daily_summary_field_audit`);
    const before = (await db.query(`select count(*)::int n, md5(string_agg(id::text || attendance_flags::text, ',' order by id)) h from public.attendance_events`)).rows[0];
    const out = execFileSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DBNAME, '-f', 'supabase/ops/039_recompute_field_audit.sql'], { encoding: 'utf8' });
    expect(out).toContain('LATE|FIELD_AUDIT|1');
    expect((await summary(U.staff2, D)).status).toBe('FIELD_AUDIT');
    const after = (await db.query(`select count(*)::int n, md5(string_agg(id::text || attendance_flags::text, ',' order by id)) h from public.attendance_events`)).rows[0];
    expect(after).toEqual(before);
  });
});

// ความเข้ากันได้ช่วงเปลี่ยนผ่าน: หน้าเว็บรุ่น 1.0.0 (ยังเปิดค้างในเครื่องผู้ใช้/ยังไม่ merge) + ฐานข้อมูลรุ่น 1.0.1
// เรียก RPC และตารางด้วย "ชุดพารามิเตอร์เดียวกับ src ของ commit 8a8c5df (v1.0.0)" แบบ named arguments เหมือน PostgREST
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { U, ack, asUser, attend, createDb, installTestClock, key, pool } from './db';

const DBNAME = 'pksa_compat';
const ORG = '10000000-0000-4000-a000-000000000001';
const NOW = '2026-12-15T09:00:00+07:00';
let db: pg.Pool;
const q1 = async (user: string | null, sql: string, params: unknown[] = [], opts: { now?: string; aal?: string } = {}) =>
  (await asUser(db, user, sql, params, { now: NOW, ...opts }))[0];

beforeAll(async () => {
  createDb(DBNAME);
  db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.admin, U.director, U.hr, U.staff1, U.staff2]) await ack(db, u);
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('Frontend 1.0.0 → Database 1.0.1', () => {
  it('get_my_status คืนโครงสร้างที่ 1.0.0 ใช้ (profile, roles, settings, can_approve, organization)', async () => {
    const r = (await q1(U.staff1, `select public.get_my_status() as r`)).r;
    expect(r.ok).toBe(true);
    for (const k of ['profile', 'roles', 'settings', 'organization', 'can_approve']) expect(r).toHaveProperty(k);
    expect(r.profile.status).toBe('ACTIVE');
  });

  it('record_attendance ด้วย payload 11 พารามิเตอร์ของ 1.0.0', async () => {
    const r = (await q1(U.staff1, `select public.record_attendance(p_event_type := $1, p_latitude := $2, p_longitude := $3, p_accuracy := $4,
      p_position_timestamp := $5, p_client_time := $6, p_work_type := $7, p_work_detail := $8, p_outside_reason := $9,
      p_approval_ref := $10, p_idempotency_key := $11) as r`,
      ['CHECK_IN', 14.9213, 100.3529, 18, new Date(new Date(NOW).getTime() - 4000).toISOString(), NOW, 'OFFICE', null, null, null, key()])).r;
    expect(r.ok).toBe(true);
    expect(r.event.location_status).toBe('OFFICE');
  });

  it('admin_save_office 7 พารามิเตอร์ (ไม่มี p_reason) และ confirm_office(p_id) ยังเรียกได้', async () => {
    const s = (await q1(U.admin, `select public.admin_save_office(p_office_code := $1, p_name := $2, p_latitude := $3, p_longitude := $4,
      p_radius_m := $5, p_boundary_geojson := $6, p_effective_from := $7) as r`,
      ['DEMO-HQ', 'สำนักงานสาธิต', 14.9213, 100.3529, 160, null, '2026-12-15'])).r;
    expect(s.ok).toBe(true);
    const c = (await q1(U.director, `select public.confirm_office(p_id := $1::uuid) as r`, [s.id ?? s.office?.id])).r;
    expect(c.ok).toBe(true);
  });

  it('admin_update_settings: 1.0.0 ส่งค่าครบ 15 คีย์ — ผู้ดูแลระบบแก้ค่าเทคนิคได้ ค่านโยบายที่ไม่เปลี่ยนไม่ถูกปฏิเสธ', async () => {
    const st = (await q1(U.admin, `select to_jsonb(s) as s from public.system_settings s`)).s;
    const keys = ['accuracy_threshold_m', 'max_position_age_s', 'clock_skew_flag_s', 'work_start', 'work_end', 'grace_minutes', 'workdays', 'max_speed_kmh',
      'rate_limit_per_minute', 'correction_window_days', 'backup_approver_id', 'require_mfa_for_privileged', 'reverse_geocoding_enabled', 'privacy_notice_version', 'calendar_note'];
    const p: Record<string, unknown> = {};
    keys.forEach((k) => { p[k] = st[k] === '' ? null : st[k]; });
    p.grace_minutes = 5;
    const r = (await q1(U.admin, `select public.admin_update_settings(p := $1::jsonb) as r`, [JSON.stringify(p)])).r;
    expect(r.ok).toBe(true);
    // พฤติกรรมใหม่ที่ตั้งใจ (SEC-012): ผู้ดูแลระบบเปลี่ยนค่าเชิงนโยบายไม่ได้แล้ว แม้ใช้หน้าเว็บ 1.0.0
    const r2 = (await q1(U.admin, `select public.admin_update_settings(p := $1::jsonb) as r`, [JSON.stringify({ ...p, require_mfa_for_privileged: true })])).r;
    expect(r2.ok).toBe(false);
  });

  it('คำขอแก้ไข / ยกเลิก / พิจารณา ด้วยพารามิเตอร์ของ 1.0.0', async () => {
    const s = (await q1(U.staff2, `select public.submit_correction_request(p_work_date := $1::date, p_request_type := $2, p_requested_event_type := $3,
      p_requested_time := $4::timestamptz, p_requested_work_type := $5, p_requested_work_detail := $6, p_reason := $7, p_evidence_note := $8,
      p_target_event_id := $9::uuid) as r`,
      ['2026-12-14', 'FORGOT', 'CHECK_IN', '2026-12-14T08:20:00+07:00', 'OFFICE', null, 'ลืมลงเวลา (ข้อมูลสมมติ)', null, null])).r;
    expect(s.ok).toBe(true);
    const list = (await q1(U.director, `select public.list_pending_approvals() as r`)).r;
    const id = s.id ?? s.request?.id ?? list.corrections?.[0]?.id;
    const d = (await q1(U.director, `select public.decide_correction_request(p_id := $1::uuid, p_decision := $2, p_reason := $3) as r`, [id, 'APPROVED', ''])).r;
    expect(d.ok).toBe(true);
    const s2 = (await q1(U.staff2, `select public.submit_correction_request(p_work_date := $1::date, p_request_type := $2, p_requested_event_type := $3,
      p_requested_time := $4::timestamptz, p_requested_work_type := $5, p_requested_work_detail := $6, p_reason := $7, p_evidence_note := $8,
      p_target_event_id := $9::uuid) as r`,
      ['2026-12-14', 'FORGOT', 'CHECK_OUT', '2026-12-14T16:40:00+07:00', 'OFFICE', null, 'ลืมลงเวลาออก (ข้อมูลสมมติ)', null, null])).r;
    const id2 = s2.id ?? s2.request?.id;
    expect((await q1(U.staff2, `select public.cancel_correction_request(p_id := $1::uuid) as r`, [id2])).r.ok).toBe(true);
  });

  it('get_dashboard ยังมีตัวเลข 10 รายการที่หน้า Dashboard 1.0.0 อ่าน', async () => {
    const r = (await q1(U.director, `select public.get_dashboard(p_date := $1::date, p_work_group_id := $2::uuid) as r`, ['2026-12-15', null])).r;
    expect(r.ok).toBe(true);
    for (const k of ['total', 'checked_in', 'not_checked_in', 'late', 'at_office', 'inside_province', 'outside_province', 'on_leave', 'pending_approval', 'location_unverified'])
      expect(typeof r.counts[k]).toBe('number');
  });

  it('รายงาน: พนักงานส่ง p_user_id = รหัสตนเอง (แบบ 1.0.0) ได้ · log_report_export XLSX/PRINT', async () => {
    const r = (await q1(U.staff1, `select public.get_report(p_kind := $1, p_from := $2::date, p_to := $3::date, p_work_group_id := $4::uuid, p_user_id := $5::uuid) as r`,
      ['INDIVIDUAL', '2026-12-01', '2026-12-31', null, U.staff1])).r;
    expect(r.ok).toBe(true);
    for (const f of ['XLSX', 'PRINT'])   // คืนค่า void (1.0.0 ไม่อ่านผล) — ต้องไม่ error
      await q1(U.staff1, `select public.log_report_export(p_kind := $1, p_format := $2, p_from := $3::date, p_to := $4::date) as r`, ['INDIVIDUAL', f, '2026-12-01', '2026-12-31']);
    const n = (await db.query(`select count(*)::int n from public.audit_logs where action = 'REPORT_EXPORT' and actor_id = $1`, [U.staff1])).rows[0].n;
    expect(n).toBe(2);
  });

  it('get_map_layers / get_event_location / list_pending_approvals', async () => {
    expect((await q1(U.staff1, `select public.get_map_layers() as r`)).r.ok).toBe(true);
    const ev = await attend(db, U.staff2, '2026-12-15T09:05:00+07:00');
    expect(ev.ok).toBe(true);
    expect((await q1(U.staff2, `select public.get_event_location(p_event_id := $1::uuid) as r`, [ev.event.id])).r.ok).toBe(true);
    const l = (await q1(U.director, `select public.list_pending_approvals() as r`)).r;   // 1.0.0 อ่าน data.events / data.corrections
    expect(Array.isArray(l.events) && Array.isArray(l.corrections)).toBe(true);
  });

  it('หน้า HR 1.0.0: เพิ่ม/ลบ วันหยุด วันลา คำสั่งไปราชการ ผ่านตารางโดยตรง', async () => {
    await asUser(db, U.hr, `insert into public.holidays(organization_id, holiday_date, name, kind) values ($1,'2026-12-30','วันหยุดพิเศษ (สมมติ)','PUBLIC')`, [ORG]);
    const [l] = await asUser(db, U.hr, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date,note) values ($1,$2,'SICK','2026-12-16','2026-12-16',null) returning id, recorded_by`, [ORG, U.staff1]);
    expect(l.recorded_by).toBe(U.hr);
    const [a] = await asUser(db, U.hr, `insert into public.work_assignments(organization_id,user_id,work_type,title,location_text,order_ref,start_date,end_date,approved_by,approved_at)
      values ($1,$2,'OFFICIAL_TRAVEL','ประชุม (สมมติ)',null,null,'2026-12-17','2026-12-17',null,null) returning id`, [ORG, U.staff1]);
    await asUser(db, U.hr, `delete from public.leave_records where id = $1`, [l.id]);
    await asUser(db, U.hr, `delete from public.work_assignments where id = $1`, [a.id]);
  });

  it('บัญชีที่ถูกระงับ: 1.0.0 ได้ ok=false แล้วแสดงข้อความ "ไม่พบข้อมูลบุคลากร…" (ไม่เปิดข้อมูล)', async () => {
    await db.query(`update public.profiles set status = 'SUSPENDED' where id = $1`, [U.staff2]);
    const r = (await q1(U.staff2, `select public.get_my_status() as r`)).r;
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty('profile');
    await db.query(`update public.profiles set status = 'ACTIVE' where id = $1`, [U.staff2]);
  });
});

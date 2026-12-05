// Integration tests: ทดสอบกับ PostgreSQL 16 + PostGIS จริง ผ่านบทบาท authenticated + RLS
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { P, U, ack, asUser, attend, createDb, installTestClock, key, pool, enrollMfa } from './db';

let db: pg.Pool;
// วันจันทร์ 7 ธ.ค. 2569 (2026-12-07) เวลาไทย = UTC+7
const T = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString();

beforeAll(async () => {
  createDb();
  db = pool();
  await installTestClock(db);
  for (const u of [U.admin, U.director, U.hr, U.staff1, U.staff2, U.staff3, U.other]) await ack(db, u);
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('Authentication & account', () => {
  it('ไม่ได้ login (anon) เรียก RPC ลงเวลาไม่ได้', async () => {
    await expect(asUser(db, null, `select public.record_attendance('CHECK_IN',14.9,100.3,10,now(),now(),'OFFICE',null,null,null,'abcdefgh12')`))
      .rejects.toThrow(/permission denied/);
  });
  it('anon อ่านตารางบุคลากรไม่ได้', async () => {
    await expect(asUser(db, null, 'select * from public.profiles')).rejects.toThrow(/permission denied/);
  });
  it('บัญชีถูกระงับ ลงเวลาไม่ได้และมองไม่เห็นข้อมูลหน่วยงาน', async () => {
    const r = await asUser(db, U.admin, `select public.admin_set_account_status($1,'SUSPENDED') as r`, [U.staff3]);
    expect(r[0].r.ok).toBe(true);
    const res = await attend(db, U.staff3, T('2026-12-07', '08:10'));
    expect(res.code).toBe('ACCOUNT_INACTIVE');
    const offices = await asUser(db, U.staff3, 'select * from public.office_locations');
    expect(offices).toHaveLength(0);
    await asUser(db, U.admin, `select public.admin_set_account_status($1,'ACTIVE')`, [U.staff3]);
  });
});

describe('Authorization & RLS', () => {
  it('Frontend เขียน attendance_events โดยตรงไม่ได้', async () => {
    await expect(asUser(db, U.staff1, `insert into public.attendance_events(reference_no, organization_id, user_id, event_type, server_timestamp, effective_time, work_date, location_status, work_type, approval_status, idempotency_key)
      values ('X', '10000000-0000-4000-a000-000000000001', $1, 'CHECK_IN', now(), now(), current_date, 'OFFICE', 'OFFICE', 'NOT_REQUIRED', 'abcdefgh')`, [U.staff1]))
      .rejects.toThrow(/permission denied/);
  });
  it('ผู้ใช้เปลี่ยน role ของตนเองไม่ได้ (ทั้งตารางตรงและ RPC)', async () => {
    await expect(asUser(db, U.staff1, `insert into public.user_roles(organization_id,user_id,role) values ('10000000-0000-4000-a000-000000000001',$1,'DIRECTOR')`, [U.staff1]))
      .rejects.toThrow(/permission denied/);
    const r = await asUser(db, U.staff1, `select public.admin_set_role($1,'DIRECTOR',true) as r`, [U.staff1]);
    expect(r[0].r.code).toBe('NOT_AUTHORIZED');
    const r2 = await asUser(db, U.admin, `select public.admin_set_role($1,'DIRECTOR',true) as r`, [U.admin]);
    expect(r2[0].r.code).toBe('SELF_ROLE_CHANGE_FORBIDDEN');
  });
  it('พนักงานแก้ไข profile/สถานะตนเองโดยตรงไม่ได้', async () => {
    await expect(asUser(db, U.staff1, `update public.profiles set status='ACTIVE' where id=$1`, [U.staff1])).rejects.toThrow(/permission denied/);
  });
  it('พนักงานเห็นเฉพาะข้อมูลของตนเอง', async () => {
    const now = T('2026-12-01', '08:00');
    expect((await attend(db, U.staff2, now)).ok).toBe(true);
    const rows = await asUser(db, U.staff1, 'select user_id from public.attendance_events');
    expect(rows.every((r) => r.user_id === U.staff1)).toBe(true);
    const profiles = await asUser(db, U.staff1, 'select id from public.profiles');
    expect(profiles.map((p) => p.id)).toEqual([U.staff1]);
  });
  it('ผู้ใช้ต่างหน่วยงาน (แม้เป็น Director) มองไม่เห็นข้อมูลข้ามหน่วยงาน', async () => {
    const ev = await asUser(db, U.other, 'select * from public.attendance_events');
    expect(ev).toHaveLength(0);
    const pr = await asUser(db, U.other, `select * from public.profiles where organization_id='10000000-0000-4000-a000-000000000001'`);
    expect(pr).toHaveLength(0);
    const dash = await asUser(db, U.other, `select public.get_dashboard('2026-12-01') as r`);
    expect(dash[0].r.counts.total).toBe(1); // เห็นเฉพาะบุคลากรของหน่วยงานตนเอง
  });
  it('System Admin (ด้านเทคนิค) ไม่เห็นพิกัด/รายการลงเวลาของบุคลากรอื่น และอนุมัติไม่ได้', async () => {
    const ev = await asUser(db, U.admin, `select * from public.attendance_events where user_id <> $1`, [U.admin]);
    expect(ev).toHaveLength(0);
    const r = await asUser(db, U.admin, `select public.get_dashboard('2026-12-01') as r`);
    expect(r[0].r.code).toBe('NOT_AUTHORIZED');
  });
  it('anon/authenticated เรียกฟังก์ชัน service_* ไม่ได้', async () => {
    await expect(asUser(db, U.admin, `select public.service_provision_profile($1,$1,'10000000-0000-4000-a000-000000000001','A','a','b',null,null,'a@b.co','{EMPLOYEE}')`, [U.admin]))
      .rejects.toThrow(/permission denied/);
  });
  it('audit_logs แก้ไข/ลบไม่ได้ แม้ผู้ดูแลฐานข้อมูล', async () => {
    await expect(db.query('delete from public.audit_logs')).rejects.toThrow(/IMMUTABLE_RECORD/);
    await expect(db.query(`update public.attendance_events set latitude = 0`)).rejects.toThrow(/IMMUTABLE_RECORD/);
  });
});

describe('Check-in / Check-out & geofencing', () => {
  const D = '2026-12-07';
  it('ลงเวลาภายในสำนักงาน → OFFICE, ไม่ต้องอนุมัติ, ใช้เวลาเซิร์ฟเวอร์', async () => {
    const now = T(D, '08:20');
    const r = await attend(db, U.staff1, now);
    expect(r.ok).toBe(true);
    expect(r.event.location_status).toBe('OFFICE');
    expect(r.event.approval_status).toBe('NOT_REQUIRED');
    expect(new Date(r.event.server_timestamp).toISOString()).toBe(now);
    expect(r.event.reference_no).toMatch(/^PKSA-20261207-\d{6}$/);
    expect(r.event.distance_from_office).toBeLessThan(1);
    expect(r.event.boundary_version).toContain('geoBoundaries');
  });
  it('กดลงเวลาซ้ำ (idempotency key เดิม) → คืนรายการเดิม ไม่สร้างซ้ำ', async () => {
    const now = T(D, '08:25'); const idem = key();
    const a = await attend(db, U.staff2, now, { idem });
    const b = await attend(db, U.staff2, now, { idem });
    expect(a.ok && b.ok).toBe(true);
    expect(b.code).toBe('REPLAYED');
    expect(b.event.id).toBe(a.event.id);
    const c = await attend(db, U.staff2, T(D, '08:26'));
    expect(c.code).toBe('ALREADY_CHECKED_IN');
  });
  it('ส่งคำขอพร้อมกัน 5 คำขอ (คนละ key) → สำเร็จเพียง 1', async () => {
    const now = T(D, '08:15');
    const rs = await Promise.all(Array.from({ length: 5 }, () => attend(db, U.hr, now)));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.filter((r) => r.code === 'ALREADY_CHECKED_IN')).toHaveLength(4);
  });
  it('ลงเวลาออกก่อนลงเวลาเข้า → CHECK_IN_REQUIRED', async () => {
    const r = await attend(db, U.staff3, T(D, '16:40'), { type: 'CHECK_OUT' });
    expect(r.code).toBe('CHECK_IN_REQUIRED');
  });
  it('ลงเวลาออกหลังเวลาเลิกงาน → สรุป ON_TIME; ลงเวลาออกซ้ำไม่ได้', async () => {
    const r = await attend(db, U.staff1, T(D, '16:35'), { type: 'CHECK_OUT' });
    expect(r.ok).toBe(true);
    const s = await asUser(db, U.staff1, `select attendance_status from public.attendance_daily_summary where user_id=$1 and work_date=$2`, [U.staff1, D]);
    expect(s[0].attendance_status).toBe('ON_TIME');
    const again = await attend(db, U.staff1, T(D, '16:50'), { type: 'CHECK_OUT' });
    expect(again.code).toBe('ALREADY_CHECKED_OUT');
  });
  it('ภายในจังหวัดแต่นอกสำนักงาน: ต้องระบุประเภทภารกิจ แล้วบันทึกเป็น INSIDE_PROVINCE รออนุมัติ', async () => {
    const D2 = '2026-12-08'; const now = T(D2, '08:10');
    const a = await attend(db, U.staff1, now, { ...P.inProvince });
    expect(a.code).toBe('WORK_TYPE_REQUIRED');
    const b = await attend(db, U.staff1, now, { ...P.inProvince, workType: 'AUDIT_FIELD' });
    expect(b.code).toBe('WORK_DETAIL_REQUIRED');
    const c = await attend(db, U.staff1, now, { ...P.inProvince, workType: 'AUDIT_FIELD', detail: 'ตรวจสอบ อบต.ตัวอย่าง' });
    expect(c.ok).toBe(true);
    expect(c.event.location_status).toBe('INSIDE_PROVINCE');
    expect(c.event.approval_status).toBe('PENDING');
    expect(c.event.distance_from_office).toBeGreaterThan(3000);
  });
  it('มีคำสั่งไปราชการที่อนุมัติแล้ว → ไม่ต้องรออนุมัติ', async () => {
    const D2 = '2026-12-08';
    await asUser(db, U.hr, `insert into public.work_assignments(organization_id,user_id,work_type,title,start_date,end_date,approved_by,approved_at)
      values ('10000000-0000-4000-a000-000000000001',$1,'AUDIT_FIELD','ตรวจสอบหน่วยรับตรวจ (สมมติ)',$2,$2,$3,now())`, [U.staff2, D2, U.hr]);
    const r = await attend(db, U.staff2, T(D2, '08:05'), { ...P.inProvince, workType: 'AUDIT_FIELD', detail: 'ตรวจสอบหน่วยรับตรวจ' });
    expect(r.ok).toBe(true);
    expect(r.event.approval_status).toBe('NOT_REQUIRED');
    expect(r.event.attendance_flags).toContain('COVERED_BY_ASSIGNMENT');
  });
  it('นอกจังหวัด: ไม่ปฏิเสธ แต่ต้องมีเหตุผล และรอพิจารณา', async () => {
    const D3 = '2026-12-09'; const now = T(D3, '08:00');
    const a = await attend(db, U.staff1, now, { ...P.bangkok, workType: 'OFFICIAL_TRAVEL', detail: 'ประชุมที่ส่วนกลาง' });
    expect(a.code).toBe('OUTSIDE_REASON_REQUIRED');
    const b = await attend(db, U.staff1, now, { ...P.bangkok, workType: 'OFFICIAL_TRAVEL', detail: 'ประชุมที่ส่วนกลาง', reason: 'เดินทางไปราชการตามคำสั่ง', ref: 'ที่ สมมติ 1/2569' });
    expect(b.ok).toBe(true);
    expect(b.event.location_status).toBe('OUTSIDE_PROVINCE');
    expect(b.event.approval_status).toBe('PENDING');
  });
  it('บริเวณเส้นเขตจังหวัด (วงคลาดเคลื่อนทับเส้น) → LOCATION_UNCERTAIN', async () => {
    const r = await attend(db, U.staff2, T('2026-12-09', '08:00'), { ...P.provinceEdge, acc: 50, workType: 'OFFSITE', detail: 'ปฏิบัติงานนอกสถานที่' });
    expect(r.ok).toBe(true);
    expect(r.event.location_status).toBe('LOCATION_UNCERTAIN');
    expect(r.event.attendance_flags).toContain('NEAR_PROVINCE_EDGE');
    expect(r.event.approval_status).toBe('PENDING');
  });
  it('บริเวณขอบรัศมีสำนักงาน → LOCATION_UNCERTAIN (ไม่สรุปเด็ดขาด)', async () => {
    const r = await attend(db, U.hr, T('2026-12-09', '08:00'), { ...P.officeEdge, acc: 30 });
    expect(r.ok).toBe(true);
    expect(r.event.location_status).toBe('LOCATION_UNCERTAIN');
    expect(r.event.attendance_flags).toContain('NEAR_OFFICE_EDGE');
  });
  it('พิกัดคลาดเคลื่อนสูงเกินเกณฑ์ 100 ม. → ACCURACY_TOO_LOW (ไม่บันทึก)', async () => {
    const r = await attend(db, U.director, T('2026-12-09', '08:00'), { acc: 250 });
    expect(r.code).toBe('ACCURACY_TOO_LOW');
    expect(r.threshold_m).toBe(100);
  });
  it('พิกัดเก่า (อ่านไว้นานกว่า 120 วินาที) → POSITION_STALE', async () => {
    const now = T('2026-12-09', '08:01');
    const r = await attend(db, U.director, now, { posTime: new Date(new Date(now).getTime() - 10 * 60_000).toISOString() });
    expect(r.code).toBe('POSITION_STALE');
  });
  it('ไม่มีพิกัด (ปฏิเสธ GPS / Timeout / โน้ตบุ๊กไม่มี GPS) → LOCATION_UNAVAILABLE', async () => {
    const r = await attend(db, U.director, T('2026-12-09', '08:02'), { lat: null, lng: null, acc: null, posTime: null });
    expect(r.code).toBe('LOCATION_UNAVAILABLE');
  });
  it('ปรับเวลาบนอุปกรณ์ (เร็วไป 3 ชม.) → ใช้เวลาเซิร์ฟเวอร์ และติดธง DEVICE_CLOCK_SKEW', async () => {
    const now = T('2026-12-09', '08:03');
    const fake = new Date(new Date(now).getTime() + 3 * 3600_000);
    const r = await attend(db, U.director, now, { clientTime: fake.toISOString(), posTime: new Date(fake.getTime() - 3000).toISOString() });
    expect(r.ok).toBe(true);
    expect(new Date(r.event.server_timestamp).toISOString()).toBe(now);
    expect(r.event.attendance_flags).toContain('DEVICE_CLOCK_SKEW');
  });
  it('ลงเวลาหลังเวลาที่กำหนด → LATE', async () => {
    const r = await attend(db, U.staff3, T('2026-12-10', '09:05'));
    expect(r.event.attendance_flags).toContain('LATE');
    const s = await asUser(db, U.staff3, `select attendance_status from public.attendance_daily_summary where user_id=$1 and work_date='2026-12-10'`, [U.staff3]);
    expect(s[0].attendance_status).toBe('LATE');
  });
  it('ออกก่อนเวลา → EARLY_LEAVE', async () => {
    const r = await attend(db, U.staff3, T('2026-12-10', '15:00'), { type: 'CHECK_OUT' });
    expect(r.event.attendance_flags).toContain('EARLY_LEAVE');
    const s = await asUser(db, U.staff3, `select attendance_status from public.attendance_daily_summary where user_id=$1 and work_date='2026-12-10'`, [U.staff3]);
    expect(s[0].attendance_status).toBe('LATE_AND_EARLY_LEAVE');
  });
  it('เดินทางเร็วผิดธรรมชาติ → ธง SPEED_ANOMALY และรอตรวจสอบ (ไม่ใช่หลักฐานทุจริต)', async () => {
    await attend(db, U.staff2, T('2026-12-10', '08:00'));
    const r = await attend(db, U.staff2, T('2026-12-10', '08:30'), { type: 'CHECK_OUT', ...P.bangkok, workType: 'OFFICIAL_TRAVEL', detail: 'ทดสอบความเร็ว', reason: 'ทดสอบความเร็วผิดปกติ' });
    expect(r.ok).toBe(true);
    expect(r.event.attendance_flags).toContain('SPEED_ANOMALY');
    expect(r.event.approval_status).toBe('PENDING');
  });
  it('วันหยุดราชการ → ลงเวลาได้ ติดธง NON_WORKING_DAY', async () => {
    const r = await attend(db, U.staff1, T('2026-12-31', '09:00'));
    expect(r.ok).toBe(true);
    expect(r.event.attendance_flags).toContain('NON_WORKING_DAY');
    const st = await asUser(db, U.staff1, 'select public.get_my_status() as r', [], { now: T('2026-12-31', '10:00') });
    expect(st[0].r.is_working_day).toBe(false);
    expect(st[0].r.holiday).toContain('วันหยุดตัวอย่าง');
  });
  it('ข้ามวัน: 23:59 และ 00:01 เวลาไทย อยู่คนละ work_date', async () => {
    const a = await attend(db, U.staff3, T('2026-12-11', '23:59'));
    const b = await attend(db, U.staff3, T('2026-12-12', '00:01'));
    expect(a.event.work_date).toBe('2026-12-11');
    expect(b.event.work_date).toBe('2026-12-12');
    expect(b.ok).toBe(true);
  });
  it('ต้องรับทราบ Privacy Notice ก่อนลงเวลา', async () => {
    // v1.0.1: เวอร์ชันประกาศความเป็นส่วนตัวเป็นค่าเชิงนโยบาย → ผู้อำนวยการเป็นผู้เปลี่ยน
    await asUser(db, U.director, `select public.admin_update_settings('{"privacy_notice_version":"1.0.1-draft"}'::jsonb)`);
    const r = await attend(db, U.staff1, T('2026-12-14', '08:00'));
    expect(r.code).toBe('PRIVACY_NOTICE_REQUIRED');
    await asUser(db, U.director, `select public.admin_update_settings('{"privacy_notice_version":"1.0.0-draft"}'::jsonb)`);
  });
  it('Rate limiting: เกิน 6 ครั้ง/นาที → RATE_LIMITED', async () => {
    const now = T('2026-12-15', '08:00');
    const codes: string[] = [];
    for (let i = 0; i < 8; i++) codes.push((await attend(db, U.director, now, { acc: 500 })).code);
    expect(codes.slice(0, 6).every((c) => c === 'ACCURACY_TOO_LOW')).toBe(true);
    expect(codes[6]).toBe('RATE_LIMITED');
  });
  it('ตรวจ input ฝั่ง server: ค่าพิกัด/ประเภทผิด, LEAVE ลงเวลาไม่ได้', async () => {
    expect((await attend(db, U.hr, T('2026-12-16', '08:00'), { lat: 95 })).code).toBe('INVALID_INPUT');
    expect((await attend(db, U.hr, T('2026-12-16', '08:00'), { workType: 'HACK' })).code).toBe('INVALID_INPUT');
    expect((await attend(db, U.hr, T('2026-12-16', '08:00'), { workType: 'LEAVE' })).code).toBe('INVALID_WORK_TYPE');
    expect((await attend(db, U.hr, T('2026-12-16', '08:00'), { idem: 'bad key!' })).code).toBe('INVALID_INPUT');
  });
});

describe('Corrections & approvals', () => {
  let reqId: string;
  it('ยื่นคำขอลืมลงเวลา (ไม่แก้ข้อมูลต้นฉบับ)', async () => {
    const r = await asUser(db, U.staff1, `select public.submit_correction_request('2026-12-10','FORGOT','CHECK_IN',$1,'OFFICE',null,'ลืมกดลงเวลาเข้าเนื่องจากเข้าประชุมด่วน',null) as r`,
      [T('2026-12-10', '08:20')], { now: T('2026-12-11', '09:00') });
    expect(r[0].r.ok).toBe(true);
    reqId = r[0].r.id;
    const dup = await asUser(db, U.staff1, `select public.submit_correction_request('2026-12-10','FORGOT','CHECK_IN',$1,'OFFICE',null,'ยื่นซ้ำเพื่อทดสอบระบบกันซ้ำ',null) as r`,
      [T('2026-12-10', '08:20')], { now: T('2026-12-11', '09:00') });
    expect(dup[0].r.code).toBe('DUPLICATE_PENDING');
  });
  it('ยื่นคำขอสำหรับเวลาในอนาคตไม่ได้', async () => {
    const r = await asUser(db, U.staff1, `select public.submit_correction_request('2026-12-11','FORGOT','CHECK_OUT',$1,'OFFICE',null,'ทดสอบเวลาในอนาคตของคำขอ',null) as r`,
      [T('2026-12-11', '16:30')], { now: T('2026-12-11', '09:00') });
    expect(r[0].r.code).toBe('INVALID_TIME');
  });
  it('พนักงานทั่วไป/HR/Admin อนุมัติไม่ได้', async () => {
    for (const u of [U.staff2, U.admin]) {
      const r = await asUser(db, u, `select public.decide_correction_request($1,'APPROVED','ok') as r`, [reqId]);
      expect(r[0].r.code).toMatch(/NOT_AUTHORIZED|NOT_FOUND/);
    }
  });
  it('ไม่อนุมัติต้องมีเหตุผล', async () => {
    const r = await asUser(db, U.director, `select public.decide_correction_request($1,'REJECTED','') as r`, [reqId]);
    expect(r[0].r.code).toBe('REASON_REQUIRED');
  });
  it('Director อนุมัติ → สร้างรายการ CORRECTION ใหม่, ต้นฉบับไม่ถูกแก้, มี approval record + audit', async () => {
    const r = await asUser(db, U.director, `select public.decide_correction_request($1,'APPROVED','ตรวจสอบแล้วมีการประชุมจริง') as r`, [reqId], { now: T('2026-12-11', '10:00') });
    expect(r[0].r.ok).toBe(true);
    const ev = await asUser(db, U.staff1, `select source, effective_time, approval_status from public.attendance_events where correction_request_id=$1`, [reqId]);
    expect(ev[0].source).toBe('CORRECTION');
    expect(new Date(ev[0].effective_time).toISOString()).toBe(T('2026-12-10', '08:20'));
    const again = await asUser(db, U.director, `select public.decide_correction_request($1,'REJECTED','เปลี่ยนใจ') as r`, [reqId]);
    expect(again[0].r.code).toBe('ALREADY_DECIDED');
    const audit = await asUser(db, U.director, `select action from public.audit_logs where entity_id=$1`, [reqId]);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['CORRECTION_SUBMITTED', 'CORRECTION_APPROVED']));
  });
  it('Director อนุมัติรายการของตนเองไม่ได้ → ผู้อนุมัติสำรองพิจารณาแทน', async () => {
    const s = await asUser(db, U.director, `select public.submit_correction_request('2026-12-10','GPS_UNAVAILABLE','CHECK_IN',$1,'OFFICE',null,'อุปกรณ์อ่านพิกัดไม่ได้ในวันดังกล่าว',null) as r`,
      [T('2026-12-10', '08:10')], { now: T('2026-12-11', '09:00') });
    const id = s[0].r.id;
    const self = await asUser(db, U.director, `select public.decide_correction_request($1,'APPROVED','ok') as r`, [id]);
    expect(self[0].r.code).toBe('SELF_APPROVAL_FORBIDDEN');
    const backup = await asUser(db, U.hr, `select public.decide_correction_request($1,'REJECTED','ไม่มีหลักฐานประกอบ') as r`, [id]);
    expect(backup[0].r.ok).toBe(true);
  });
  it('อนุมัติ/ไม่อนุมัติรายการลงเวลาที่รอพิจารณา (นอกจังหวัด)', async () => {
    const list = await asUser(db, U.director, `select public.list_pending_approvals() as r`);
    const ev = list[0].r.events.find((e: any) => e.location_status === 'OUTSIDE_PROVINCE' && e.work_date === '2026-12-09');
    expect(ev).toBeTruthy();
    const r = await asUser(db, U.director, `select public.decide_attendance_event($1,'APPROVED','มีคำสั่งเดินทางไปราชการ') as r`, [ev.id]);
    expect(r[0].r.ok).toBe(true);
    const s = await asUser(db, U.staff1, `select approval_status from public.attendance_daily_summary where user_id=$1 and work_date='2026-12-09'`, [U.staff1]);
    expect(s[0].approval_status).toBe('APPROVED');
    const raw = await asUser(db, U.staff1, `select approval_status from public.attendance_events where id=$1`, [ev.id]);
    expect(raw[0].approval_status).toBe('PENDING'); // ต้นฉบับไม่ถูกแก้ ผลอยู่ใน approval_records
  });
});

describe('Dashboard, reports & admin', () => {
  it('Dashboard สำหรับ Director แสดงตัวเลขสรุปและรายบุคคล', async () => {
    const r = await asUser(db, U.director, `select public.get_dashboard('2026-12-07') as r`);
    const d = r[0].r;
    expect(d.ok).toBe(true);
    expect(d.counts.total).toBe(6);
    expect(d.counts.checked_in).toBeGreaterThanOrEqual(3);
    expect(d.rows[0]).toHaveProperty('group_name');
  });
  it('พนักงานดู Dashboard ไม่ได้ แต่ดูรายงานรายบุคคลของตนเองได้', async () => {
    const r = await asUser(db, U.staff1, `select public.get_dashboard('2026-12-07') as r`);
    expect(r[0].r.code).toBe('NOT_AUTHORIZED');
    const own = await asUser(db, U.staff1, `select public.get_report('INDIVIDUAL','2026-12-07','2026-12-10',null,$1) as r`, [U.staff1]);
    expect(own[0].r.ok).toBe(true);
    const others = await asUser(db, U.staff1, `select public.get_report('INDIVIDUAL','2026-12-07','2026-12-10',null,$1) as r`, [U.staff2]);
    expect(others[0].r.code).toBe('NOT_AUTHORIZED');
  });
  it('รายงานครบ 8 ประเภท', async () => {
    for (const k of ['DAILY', 'MONTHLY', 'INDIVIDUAL', 'BY_GROUP', 'OUTSIDE_OFFICE', 'OUTSIDE_PROVINCE', 'ANOMALY', 'CORRECTIONS']) {
      const r = await asUser(db, U.hr, `select public.get_report($1,'2026-12-01','2026-12-31',null,null) as r`, [k]);
      expect(r[0].r.ok, k).toBe(true);
      expect(Array.isArray(r[0].r.rows), k).toBe(true);
    }
    const op = await asUser(db, U.hr, `select public.get_report('OUTSIDE_PROVINCE','2026-12-01','2026-12-31') as r`);
    expect(op[0].r.rows.length).toBeGreaterThanOrEqual(1);
    expect(op[0].r.rows[0]).toHaveProperty('latitude');
  });
  it('ยังไม่ลงเวลา ≠ ขาดราชการ (ระบบไม่มีสถานะขาดราชการอัตโนมัติ)', async () => {
    const r = await asUser(db, U.hr, `select public.get_report('DAILY','2026-12-07','2026-12-07') as r`);
    const statuses = r[0].r.rows.map((x: any) => x.attendance_status);
    expect(statuses).toContain('NOT_CHECKED_IN');
    expect(statuses.join()).not.toMatch(/ABSENT/);
  });
  it('ตั้งค่าสำนักงานใหม่ต้องยืนยันก่อนมีผล และเก็บประวัติเวอร์ชัน', async () => {
    const s = await asUser(db, U.admin, `select public.admin_save_office('DEMO-HQ','สำนักงานสาธิต (ย้ายที่ตั้ง)',14.9461,100.3287,200,null,'2027-01-01') as r`);
    expect(s[0].r.version).toBe(2);
    const emp = await asUser(db, U.staff1, `select public.confirm_office($1) as r`, [s[0].r.id]);
    expect(emp[0].r.code).toBe('NOT_AUTHORIZED');
    const c = await asUser(db, U.director, `select public.confirm_office($1) as r`, [s[0].r.id]);
    expect(c[0].r.ok).toBe(true);
    const v1 = await asUser(db, U.admin, `select effective_to from public.office_locations where office_code='DEMO-HQ' and version=1`);
    expect(v1[0].effective_to).toBeTruthy();
    // ลงเวลาในปี 2027 ที่ตำแหน่งใหม่ = OFFICE, version 2
    const r = await attend(db, U.staff2, T('2027-01-04', '08:00'), { ...P.inProvince });
    expect(r.event.location_status).toBe('OFFICE');
    expect(r.event.office_config_version).toBe('DEMO-HQ@v2');
  });
  it('ตั้งค่าระบบนอกช่วงที่อนุญาต/คีย์แปลก → ถูกปฏิเสธ; พนักงานแก้ไม่ได้', async () => {
    const a = await asUser(db, U.admin, `select public.admin_update_settings('{"accuracy_threshold_m": 5}'::jsonb) as r`);
    expect(a[0].r.code).toBe('INVALID_INPUT');
    const b = await asUser(db, U.admin, `select public.admin_update_settings('{"organization_id": "x"}'::jsonb) as r`);
    expect(b[0].r.code).toBe('INVALID_INPUT');
    const c = await asUser(db, U.staff1, `select public.admin_update_settings('{"accuracy_threshold_m": 500}'::jsonb) as r`);
    expect(c[0].r.code).toBe('NOT_AUTHORIZED');
  });
  it('MFA: เมื่อบังคับ MFA ผู้ดูแลที่ยังเป็น aal1 ใช้สิทธิ์ระดับสูงไม่ได้', async () => {
    await enrollMfa(db, [U.admin, U.director, U.hr]);   // v1.0.1 (HR = ผู้อนุมัติสำรองใน seed): ต้องตั้ง MFA ครบก่อนเปิดบังคับ
    await asUser(db, U.director, `select public.admin_update_settings('{"require_mfa_for_privileged": true}'::jsonb)`);
    const r = await asUser(db, U.director, `select public.get_dashboard('2026-12-07') as r`, [], { aal: 'aal1' });
    expect(r[0].r.code).toBe('NOT_AUTHORIZED');
    const ok = await asUser(db, U.director, `select public.get_dashboard('2026-12-07') as r`, [], { aal: 'aal2' });
    expect(ok[0].r.ok).toBe(true);
    // ปิด MFA: ต้องเป็นผู้อำนวยการที่ยืนยัน MFA (aal2) แล้ว — aal1 ทำไม่ได้
    const denied = await asUser(db, U.director, `select public.admin_update_settings('{"require_mfa_for_privileged": false}'::jsonb) as r`, [], { aal: 'aal1' });
    expect(denied[0].r.ok).toBe(false);
    await asUser(db, U.director, `select public.admin_update_settings('{"require_mfa_for_privileged": false}'::jsonb)`, [], { aal: 'aal2' });
  });
  it('HR บันทึกวันลาให้ผู้อื่นได้ แต่บันทึกให้ตนเองไม่ได้; สรุปเป็น ON_LEAVE', async () => {
    await expect(asUser(db, U.hr, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date) values ('10000000-0000-4000-a000-000000000001',$1,'SICK','2026-12-17','2026-12-17')`, [U.hr]))
      .rejects.toThrow(/row-level security/);
    await asUser(db, U.hr, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date) values ('10000000-0000-4000-a000-000000000001',$1,'SICK','2026-12-17','2026-12-17')`, [U.staff3]);
    const d = await asUser(db, U.director, `select public.get_dashboard('2026-12-17') as r`);
    expect(d[0].r.counts.on_leave).toBe(1);
  });
  it('การเปลี่ยนสิทธิ์และการส่งออกรายงานถูกบันทึก audit', async () => {
    await asUser(db, U.admin, `select public.admin_set_role($1,'HR_OFFICER',true)`, [U.staff2]);
    await asUser(db, U.admin, `select public.admin_set_role($1,'HR_OFFICER',false)`, [U.staff2]);
    await asUser(db, U.hr, `select public.log_report_export('DAILY','XLSX','2026-12-01','2026-12-01')`);
    const a = await asUser(db, U.admin, `select action, entity_type from public.audit_logs order by id desc limit 5`);
    expect(a.map((x) => `${x.action}:${x.entity_type}`)).toEqual(expect.arrayContaining(['INSERT:user_roles', 'DELETE:user_roles', 'REPORT_EXPORT:report']));
  });
  it('Retention: ไม่ทำงานจนกว่านโยบายได้รับอนุมัติ; เมื่ออนุมัติแล้วลบพิกัดแต่คงเวลา', async () => {
    const r0 = await db.query('select app.run_retention_purge() as r');
    expect(r0.rows[0].r.purged).toBe(0);
    await db.query(`update public.system_settings set retention_days = 365, retention_policy_approved = true where organization_id = '10000000-0000-4000-a000-000000000001'`);
    const old = await db.query(`select id from public.attendance_events where user_id=$1 and work_date='2026-12-07' and event_type='CHECK_IN'`, [U.staff1]);
    const c = await db.connect();
    try {
      await c.query('begin'); await c.query(`select set_config('pk.retention_purge','on',true)`);
      await c.query(`update public.attendance_events set work_date='2024-01-02' where id=$1`, [old.rows[0].id]);
      await c.query('commit');
    } finally { c.release(); }
    const r1 = await db.query('select app.run_retention_purge() as r');
    expect(r1.rows[0].r.purged).toBe(1);
    const ev = await db.query('select latitude, server_timestamp, location_purged_at from public.attendance_events where id=$1', [old.rows[0].id]);
    expect(ev.rows[0].latitude).toBeNull();
    expect(ev.rows[0].server_timestamp).toBeTruthy();
  });
});

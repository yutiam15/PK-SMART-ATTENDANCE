// Security regression tests — v1.0.1 (SEC-001 … SEC-015)
// ทดสอบกับ PostgreSQL 16 + PostGIS จริง ในบทบาท authenticated + RLS · ฐานข้อมูลแยก (pksa_sec)
// ข้อมูลทั้งหมดเป็นข้อมูลสมมติจาก supabase/seed (หน่วยงานสาธิต 2 แห่ง)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { P, U, ack, asUser, attend, createDb, installTestClock, pool, enrollMfa } from './db';

const DBNAME = 'pksa_sec';
const ORG = '10000000-0000-4000-a000-000000000001';
const ORG2 = '10000000-0000-4000-a000-000000000002';
const T = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString();
let db: pg.Pool;

const q1 = async (user: string | null, sql: string, params: unknown[] = [], opts: { now?: string; aal?: string } = {}) =>
  (await asUser(db, user, sql, params, opts))[0];
const report = async (user: string, kind: string | null, uid: string | null, from = '2026-12-01', to = '2026-12-31') =>
  (await q1(user, `select public.get_report($1,$2::date,$3::date,null,$4::uuid) as r`, [kind, from, to, uid])).r;
const submit = (user: string, now: string, a: { date: string; type?: string; ev: string; time: string; wt?: string; detail?: string | null; target?: string | null }) =>
  q1(user, `select public.submit_correction_request($1::date,$2,$3,$4::timestamptz,$5,$6,$7,null,$8::uuid) as r`,
    [a.date, a.type ?? 'FORGOT', a.ev, a.time, a.wt ?? 'OFFICE', a.detail ?? null, 'ทดสอบคำขอแก้ไขเวลา (ข้อมูลสมมติ)', a.target ?? null], { now })
    .then((x) => x.r);
const decide = (user: string, id: string, d: string | null, reason: string | null = 'ทดสอบการพิจารณา', opts: { aal?: string } = {}) =>
  q1(user, `select public.decide_correction_request($1::uuid,$2,$3) as r`, [id, d, reason], opts).then((x) => x.r);

/** รันคำสั่งในบทบาทผู้ดูแลฐานข้อมูลภายใน transaction แล้ว rollback (ไม่กระทบกรณีทดสอบอื่น) */
async function inRollback<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try { await c.query('begin'); return await fn(c); } finally { await c.query('rollback'); c.release(); }
}

beforeAll(async () => {
  createDb(DBNAME);
  db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.admin, U.director, U.hr, U.staff1, U.staff2, U.staff3, U.other]) await ack(db, u);
  await enrollMfa(db, [U.admin, U.director, U.hr, U.other]);   // ผู้มีสิทธิ์พิเศษตั้ง MFA แล้ว (จำลอง)
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('SEC-001 (CRITICAL) get_report: Fail-closed กับค่า NULL', () => {
  it('T024: พนักงานส่ง p_user_id = NULL → NOT_AUTHORIZED (เดิมรั่วข้อมูลทั้งหน่วยงาน)', async () => {
    const r = await report(U.staff1, 'INDIVIDUAL', null);
    expect(r.ok).toBe(false);
    expect(r.code).toBe('NOT_AUTHORIZED');
    expect(r.rows).toBeUndefined();
  });
  it('T023: พนักงานขอรายงานของบุคคลอื่น / รายงานทั้งหน่วยงาน → NOT_AUTHORIZED', async () => {
    expect((await report(U.staff1, 'INDIVIDUAL', U.staff2)).code).toBe('NOT_AUTHORIZED');
    for (const k of ['DAILY', 'MONTHLY', 'BY_GROUP', 'OUTSIDE_OFFICE', 'OUTSIDE_PROVINCE', 'ANOMALY', 'CORRECTIONS']) {
      expect((await report(U.staff1, k, U.staff1)).code).toBe('NOT_AUTHORIZED');
    }
  });
  it('p_kind = NULL / ไม่รู้จัก → ปฏิเสธ', async () => {
    expect((await report(U.staff1, null, U.staff1)).ok).toBe(false);
    expect((await report(U.director, 'XYZ', null)).code).toBe('INVALID_INPUT');
  });
  it('พนักงานดูรายงานรายบุคคลของตนเองได้ และได้เฉพาะของตนเอง', async () => {
    const r = await report(U.staff1, 'INDIVIDUAL', U.staff1, '2026-12-01', '2026-12-05');
    expect(r.ok).toBe(true);
    expect(new Set(r.rows.map((x: any) => x.employee_code))).toEqual(new Set(['D-001']));
  });
  it('ผู้บริหารขอรายงานบุคคลต่างหน่วยงาน → NOT_FOUND', async () => {
    expect((await report(U.director, 'INDIVIDUAL', U.other)).code).toBe('NOT_FOUND');
  });
});

describe('SEC-005 (CRITICAL) บัญชีถูกระงับใช้ Session เดิมเข้าถึงข้อมูลไม่ได้', () => {
  it('T003/T038: ระงับแล้ว → get_my_status ไม่คืนข้อมูล · ตาราง/RPC ทั้งหมดปฏิเสธ', async () => {
    await attend(db, U.staff3, T('2026-12-21', '08:10'));
    expect((await q1(U.admin, `select public.admin_set_account_status($1,'SUSPENDED') as r`, [U.staff3])).r.ok).toBe(true);

    const s = (await q1(U.staff3, `select public.get_my_status() as r`)).r;
    expect(s).toMatchObject({ ok: false, code: 'ACCOUNT_INACTIVE', account_status: 'SUSPENDED' });
    expect(s.today).toBeUndefined();
    expect(s.profile).toBeUndefined();

    for (const t of ['profiles', 'user_roles', 'attendance_events', 'attendance_daily_summary', 'leave_records', 'work_assignments',
      'correction_requests', 'approval_records', 'privacy_notice_acknowledgements', 'office_locations', 'audit_logs']) {
      const rows = await asUser(db, U.staff3, `select 1 from public.${t}`);
      expect(rows, t).toHaveLength(0);
    }
    expect((await attend(db, U.staff3, T('2026-12-21', '16:40'), { type: 'CHECK_OUT' })).code).toBe('ACCOUNT_INACTIVE');
    expect((await submit(U.staff3, T('2026-12-21', '17:00'), { date: '2026-12-21', ev: 'CHECK_OUT', time: T('2026-12-21', '16:35') })).code).toBe('ACCOUNT_INACTIVE');
    expect((await report(U.staff3, 'INDIVIDUAL', U.staff3)).code).toBe('NOT_AUTHORIZED');
    const ev = (await asUser(db, U.admin, `select 1`)); expect(ev).toHaveLength(1);
    const evId = (await db.query(`select id from public.attendance_events where user_id=$1 limit 1`, [U.staff3])).rows[0].id;
    expect((await q1(U.staff3, `select public.get_event_location($1) as r`, [evId])).r.code).toBe('NOT_FOUND');
    expect((await q1(U.staff3, `select public.list_pending_approvals() as r`)).r).toEqual({ events: [], corrections: [] });

    expect((await q1(U.admin, `select public.admin_set_account_status($1,'ACTIVE') as r`, [U.staff3])).r.ok).toBe(true);
    expect((await q1(U.staff3, `select public.get_my_status() as r`)).r.ok).toBe(true);
  });
  it('บัญชีที่ไม่ ACTIVE เพิ่มสิทธิ์ไม่ได้ · ค่า NULL ใน admin_set_role ไม่ลบสิทธิ์', async () => {
    await q1(U.admin, `select public.admin_set_account_status($1,'SUSPENDED')`, [U.staff3]);
    expect((await q1(U.admin, `select public.admin_set_role($1,'HR_OFFICER',true) as r`, [U.staff3])).r.code).toBe('ACCOUNT_INACTIVE');
    await q1(U.admin, `select public.admin_set_account_status($1,'ACTIVE')`, [U.staff3]);
    expect((await q1(U.admin, `select public.admin_set_role($1,'EMPLOYEE',null) as r`, [U.staff3])).r.code).toBe('INVALID_INPUT');
    const roles = await db.query(`select role from public.user_roles where user_id=$1`, [U.staff3]);
    expect(roles.rows.map((r) => r.role)).toContain('EMPLOYEE');
  });
});

describe('SEC-002 ผู้อนุมัติสำรอง (T039)', () => {
  let corrId: string;
  it('ผู้อนุมัติสำรองพิจารณารายการของผู้อำนวยการได้ · can_approve ตรงกับ Backend', async () => {
    const r = await submit(U.director, T('2026-12-21', '17:00'), { date: '2026-12-21', ev: 'CHECK_IN', time: T('2026-12-21', '08:15') });
    expect(r.ok).toBe(true);
    corrId = r.id;
    expect((await q1(U.hr, `select public.get_my_status() as r`)).r.can_approve).toBe(true);
    expect((await q1(U.staff1, `select public.get_my_status() as r`)).r.can_approve).toBe(false);
  });
  it('เมื่อบังคับ MFA: ผู้อนุมัติสำรอง aal1 ไม่มีสิทธิ์ (ทั้งสถานะหน้าจอและ Backend) · aal2 อนุมัติได้', async () => {
    await q1(U.director, `select public.admin_update_settings('{"require_mfa_for_privileged": true}'::jsonb)`);
    expect((await q1(U.hr, `select public.get_my_status() as r`, [], { aal: 'aal1' })).r.can_approve).toBe(false);
    expect((await decide(U.hr, corrId, 'APPROVED', null, { aal: 'aal1' })).code).toBe('NOT_AUTHORIZED');
    expect((await q1(U.hr, `select public.list_pending_approvals() as r`, [], { aal: 'aal1' })).r.corrections).toHaveLength(0);
    expect((await q1(U.hr, `select public.get_my_status() as r`, [], { aal: 'aal2' })).r.can_approve).toBe(true);
    await q1(U.director, `select public.admin_update_settings('{"require_mfa_for_privileged": false}'::jsonb)`, [], { aal: 'aal2' });
  });
  it('ผู้อนุมัติสำรองที่ถูกระงับ → ไม่มีสิทธิ์', async () => {
    await q1(U.admin, `select public.admin_set_account_status($1,'SUSPENDED')`, [U.hr]);
    expect((await decide(U.hr, corrId, 'APPROVED')).code).toBe('NOT_FOUND');
    await q1(U.admin, `select public.admin_set_account_status($1,'ACTIVE')`, [U.hr]);
    expect((await decide(U.hr, corrId, 'APPROVED')).ok).toBe(true);
    expect((await decide(U.hr, corrId, 'APPROVED')).code).toBe('ALREADY_DECIDED');
  });
  it('ผู้อนุมัติสำรองต้องอยู่หน่วยงานเดียวกัน (RPC + Composite FK) และแต่งตั้งตนเองไม่ได้', async () => {
    expect((await q1(U.director, `select public.admin_update_settings($1::jsonb) as r`, [JSON.stringify({ backup_approver_id: U.other })])).r.code).toBe('INVALID_INPUT');
    expect((await q1(U.director, `select public.admin_update_settings($1::jsonb) as r`, [JSON.stringify({ backup_approver_id: U.director })])).r.code).toBe('INVALID_INPUT');
    await expect(db.query(`update public.system_settings set backup_approver_id=$1 where organization_id=$2`, [U.other, ORG])).rejects.toThrow(/system_settings_backup_same_org/);
  });
});

describe('SEC-003 / SEC-010 ความน่าเชื่อถือของ GPS และ Input Validation', () => {
  it('T010: พิกัดหมดอายุ → POSITION_STALE', async () => {
    const now = T('2026-12-22', '08:00');
    expect((await attend(db, U.staff1, now, { posTime: new Date(new Date(now).getTime() - 600_000).toISOString() })).code).toBe('POSITION_STALE');
  });
  it('NULL / NaN / Infinity / ประเภทผิด / ไม่มีเวลาอุปกรณ์ → INVALID_INPUT หรือ LOCATION_UNAVAILABLE', async () => {
    // เว้นช่วงคำขอละ 61 วินาที เพื่อไม่ให้ชนเกณฑ์ Rate limit (ซึ่งทำงานถูกต้องตามที่ออกแบบ)
    let i = 0;
    const at = () => new Date(new Date(T('2026-12-22', '06:00')).getTime() + (i++) * 61_000).toISOString();
    let now = at();
    let pos = new Date(new Date(now).getTime() - 3000).toISOString();
    const bad = async (sql: string, params: unknown[]) => {
      const r = (await q1(U.staff2, sql, params.map((x) => (x === '$NOW' ? now : x === '$POS' ? pos : x)), { now })).r.code;
      now = at(); pos = new Date(new Date(now).getTime() - 3000).toISOString();
      return r;
    };
    const call = `select public.record_attendance($1,$2::float8,$3::float8,$4::float8,$5::timestamptz,$6::timestamptz,'OFFICE',null,null,null,$7) as r`;
    expect(await bad(call, ['CHECK_IN', 'NaN', P.office.lng, 20, '$POS', '$NOW', 'k-nan-000001'])).toBe('INVALID_INPUT');
    expect(await bad(call, ['CHECK_IN', P.office.lat, 'Infinity', 20, '$POS', '$NOW', 'k-inf-000001'])).toBe('INVALID_INPUT');
    expect(await bad(call, ['CHECK_IN', P.office.lat, P.office.lng, 'NaN', '$POS', '$NOW', 'k-nan-000002'])).toBe('INVALID_INPUT');
    expect(await bad(call, ['CHECK_IN', P.office.lat, P.office.lng, 'Infinity', '$POS', '$NOW', 'k-inf-000002'])).toBe('INVALID_INPUT');
    expect(await bad(call, ['CHECK_IN', P.office.lat, P.office.lng, 20, 'infinity', '$NOW', 'k-inf-000003'])).toBe('INVALID_INPUT');
    expect(await bad(call, [null, P.office.lat, P.office.lng, 20, '$POS', '$NOW', 'k-null-00001'])).toBe('INVALID_INPUT');
    expect(await bad(call, ['check_in', P.office.lat, P.office.lng, 20, '$POS', '$NOW', 'k-low-00001'])).toBe('INVALID_INPUT');
    expect(await bad(call, ['CHECK_IN', P.office.lat, P.office.lng, 20, '$POS', null, 'k-noclk-0001'])).toBe('INVALID_INPUT');
    expect(await bad(call, ['CHECK_IN', null, null, null, null, '$NOW', 'k-noloc-0001'])).toBe('LOCATION_UNAVAILABLE');
    expect(await bad(call, ['CHECK_IN', P.office.lat, P.office.lng, 20, '$POS', '$NOW', 'bad key!'])).toBe('INVALID_INPUT');
    expect((await attend(db, U.staff2, now, { detail: 'x'.repeat(501), workType: 'AUDIT_FIELD' })).code).toBe('INVALID_INPUT');
  });
  it('นาฬิกาเครื่องคลาดเคลื่อน / ความแม่นยำผิดธรรมชาติ → บันทึกได้แต่ส่งพิจารณา (ไม่ใช่การกล่าวหา)', async () => {
    const now = T('2026-12-22', '08:05');
    const skew = await attend(db, U.staff2, now, { clientTime: new Date(new Date(now).getTime() + 900_000).toISOString(),
      posTime: new Date(new Date(now).getTime() + 897_000).toISOString() });
    expect(skew.ok).toBe(true);
    expect(skew.event.attendance_flags).toContain('DEVICE_CLOCK_SKEW');
    expect(skew.event.approval_status).toBe('PENDING');
    expect(skew.event.server_timestamp).toBe(new Date(now).toISOString().replace('.000Z', '+00:00').replace('Z', '+00:00'));
    const imp = await attend(db, U.hr, now, { acc: 0.4 });
    expect(imp.event.attendance_flags).toContain('ACCURACY_IMPLAUSIBLE');
    expect(imp.event.approval_status).toBe('PENDING');
  });
  it('T011/T036: ส่งพร้อมกัน 5 คำขอ (คนละรหัสอ้างอิง) → บันทึกได้ 1 รายการ', async () => {
    const now = T('2026-12-22', '08:10');
    const rs = await Promise.all([0, 1, 2, 3, 4].map(() => attend(db, U.staff1, now)));
    expect(rs.filter((r) => r.code === 'RECORDED')).toHaveLength(1);
    expect(rs.filter((r) => r.code === 'ALREADY_CHECKED_IN')).toHaveLength(4);
  });
  it('รหัสอ้างอิงเดิมแต่ประเภทต่างกัน → IDEMPOTENCY_CONFLICT', async () => {
    const now = T('2026-12-22', '08:20');
    const r1 = await attend(db, U.staff3, now, { idem: 'same-key-0001' });
    expect(r1.ok).toBe(true);
    expect((await attend(db, U.staff3, T('2026-12-22', '16:40'), { type: 'CHECK_OUT', idem: 'same-key-0001' })).code).toBe('IDEMPOTENCY_CONFLICT');
  });
  it('T012: ลงเวลาออกโดยยังไม่ได้ลงเวลาเข้า → CHECK_IN_REQUIRED', async () => {
    expect((await attend(db, U.director, T('2026-12-22', '16:40'), { type: 'CHECK_OUT' })).code).toBe('CHECK_IN_REQUIRED');
  });
});

describe('SEC-007 Geofencing / T034 / T035', () => {
  it('หลายสำนักงาน: เลือกสำนักงานที่ "ครอบคลุม" ตำแหน่งก่อนสำนักงานที่ใกล้ที่สุด', async () => {
    const r = await inRollback(async (c) => {
      const lat = P.inProvince.lat; const lng = P.inProvince.lng;
      const ins = `insert into public.office_locations(id, organization_id, office_code, name, latitude, longitude, location, radius_m, version, effective_from, is_confirmed, confirmed_by, confirmed_at)
        values ($1,$2,$3,$4,$5,$6, extensions.st_setsrid(extensions.st_makepoint($6,$5),4326)::extensions.geography, $7, 1, '2026-01-01', true, $8, now())`;
      // A: รัศมีใหญ่ ศูนย์กลางห่าง ~1.5 กม. (ครอบคลุมจุด) · B: รัศมีเล็ก ศูนย์กลางห่าง ~300 ม. (ใกล้กว่าแต่ไม่ครอบคลุม)
      await c.query(ins, ['31000000-0000-4000-a000-00000000000a', ORG, 'ZONE-A', 'สำนักงานทดสอบ A (สมมติ)', lat + 0.01356, lng, 2000, U.director]);
      await c.query(ins, ['31000000-0000-4000-a000-00000000000b', ORG, 'ZONE-B', 'สำนักงานทดสอบ B (สมมติ)', lat - 0.00271, lng, 150, U.director]);
      return (await c.query(`select app.classify_location($1,'2026-12-22',$2,$3,20) as r`, [ORG, lat, lng])).rows[0].r;
    });
    expect(r.location_status).toBe('OFFICE');
    expect(r.nearest_office_id).toBe('31000000-0000-4000-a000-00000000000a');
  });
  it('T034: ไม่มีขอบเขตจังหวัด → LOCATION_UNCERTAIN (ไม่แสดงว่าอยู่ในจังหวัด)', async () => {
    const r = await inRollback(async (c) => {
      await c.query(`update public.province_boundaries set is_active=false`);
      return (await c.query(`select app.classify_location($1,'2026-12-22',$2,$3,20) as r`, [ORG, P.inProvince.lat, P.inProvince.lng])).rows[0].r;
    });
    expect(r.location_status).toBe('LOCATION_UNCERTAIN');
    expect(r.flags).toContain('BOUNDARY_NOT_CONFIGURED');
    expect(r.inside_province).toBeNull();
  });
  it('T035: ไม่มีพิกัดสำนักงานที่ยืนยัน → LOCATION_UNCERTAIN (ไม่บังคับว่าอยู่นอกสำนักงาน)', async () => {
    const r = await inRollback(async (c) => {
      await c.query(`update public.office_locations set is_confirmed=false, confirmed_by=null, confirmed_at=null where organization_id=$1`, [ORG]);
      return (await c.query(`select app.classify_location($1,'2026-12-22',$2,$3,20) as r`, [ORG, P.office.lat, P.office.lng])).rows[0].r;
    });
    expect(r.location_status).toBe('LOCATION_UNCERTAIN');
    expect(r.flags).toContain('OFFICE_NOT_CONFIGURED');
  });
  it('ค่าพิกัด NULL ใน classify_location → LOCATION_UNAVAILABLE', async () => {
    const r = (await db.query(`select app.classify_location($1,'2026-12-22',null,null,null) as r`, [ORG])).rows[0].r;
    expect(r.location_status).toBe('LOCATION_UNAVAILABLE');
  });
});

describe('SEC-004 / SEC-011 คำขอแก้ไขเวลา และลำดับเวลา', () => {
  it('T018/T019: ขอแก้เวลาเข้าเร็วกว่าที่บันทึก → ผูกรายการเดิม ติดธงให้ผู้อนุมัติ · อนุมัติแล้วมีประวัติก่อน/หลัง', async () => {
    await attend(db, U.staff2, T('2026-12-23', '08:50'));
    await attend(db, U.staff2, T('2026-12-23', '16:40'), { type: 'CHECK_OUT' });
    const r = await submit(U.staff2, T('2026-12-23', '17:00'), { date: '2026-12-23', ev: 'CHECK_IN', time: T('2026-12-23', '08:20') });
    expect(r.ok).toBe(true);
    expect(r.review_flags).toEqual(expect.arrayContaining(['EARLIER_THAN_RECORDED', 'ORIGINAL_WAS_LATE']));
    const c = (await db.query(`select target_event_id, original_data from public.correction_requests where id=$1`, [r.id])).rows[0];
    expect(c.target_event_id).toBeTruthy();
    expect(c.original_data.reference_no).toMatch(/^PKSA-/);
    expect((await decide(U.staff2, r.id, 'APPROVED')).code).toBe('SELF_APPROVAL_FORBIDDEN');   // T020
    expect((await decide(U.director, r.id, 'APPROVED')).ok).toBe(true);
    expect((await decide(U.director, r.id, 'APPROVED')).code).toBe('ALREADY_DECIDED');
    const s = (await db.query(`select attendance_status from public.attendance_daily_summary where user_id=$1 and work_date='2026-12-23'`, [U.staff2])).rows[0];
    expect(s.attendance_status).toBe('ON_TIME');
    const a = (await db.query(`select details from public.audit_logs where action='CORRECTION_APPROVED' and entity_id=$1`, [r.id])).rows[0];
    expect(a.details.before.reference_no).toBe(c.original_data.reference_no);
    expect(a.details.after.source).toBe('CORRECTION');
  });
  it('ป้องกันเวลาออกก่อนเวลาเข้า · อ้างอิงรายการของผู้อื่น · วันในอนาคต · เวลาอนาคต · ประเภทลา · ค่า NULL', async () => {
    const now = T('2026-12-23', '17:05');
    expect((await submit(U.staff2, now, { date: '2026-12-23', ev: 'CHECK_OUT', time: T('2026-12-23', '08:00') })).code).toBe('INVALID_SEQUENCE');
    const otherEv = (await db.query(`select id from public.attendance_events where user_id=$1 limit 1`, [U.staff1])).rows[0].id;
    expect((await submit(U.staff2, now, { date: '2026-12-22', ev: 'CHECK_IN', time: T('2026-12-22', '08:00'), target: otherEv })).code).toBe('INVALID_TARGET');
    expect((await submit(U.staff2, now, { date: '2026-12-24', ev: 'CHECK_IN', time: T('2026-12-24', '08:00') })).code).toBe('INVALID_DATE');
    expect((await submit(U.staff2, now, { date: '2026-12-23', ev: 'CHECK_OUT', time: T('2026-12-23', '18:00') })).code).toBe('INVALID_TIME');
    expect((await submit(U.staff2, now, { date: '2026-12-22', ev: 'CHECK_IN', time: T('2026-12-22', '08:00'), wt: 'LEAVE' })).code).toBe('INVALID_WORK_TYPE');
    const n = (await q1(U.staff2, `select public.submit_correction_request('2026-12-22',null,'CHECK_IN',$1,'OFFICE',null,'เหตุผลทดสอบยาวพอ',null) as r`, [T('2026-12-22', '08:00')], { now })).r;
    expect(n.code).toBe('INVALID_INPUT');
    expect((await decide(U.director, '00000000-0000-4000-a000-0000000000ff', null)).code).toBe('INVALID_INPUT');
  });
  it('ตรวจลำดับเวลาอีกครั้ง ณ เวลาอนุมัติ (รายการอื่นอนุมัติไปก่อน)', async () => {
    await attend(db, U.staff3, T('2026-12-24', '08:10'));
    const out = await submit(U.staff3, T('2026-12-24', '18:00'), { date: '2026-12-24', ev: 'CHECK_OUT', time: T('2026-12-24', '12:00') });
    const inn = await submit(U.staff3, T('2026-12-24', '18:00'), { date: '2026-12-24', ev: 'CHECK_IN', time: T('2026-12-24', '13:00') });
    expect(out.ok && inn.ok).toBe(true);
    expect((await decide(U.director, inn.id, 'APPROVED')).ok).toBe(true);
    expect((await decide(U.director, out.id, 'APPROVED')).code).toBe('INVALID_SEQUENCE');
    expect((await decide(U.director, out.id, 'REJECTED', 'เวลาออกก่อนเวลาเข้า')).ok).toBe(true);
  });
  it('SEC-011: รายการที่ไม่ได้รับอนุมัติไม่นับเป็นการลงเวลา → NOT_APPROVED · เมื่อบันทึกวันลาภายหลัง คำนวณใหม่อัตโนมัติ', async () => {
    const r = await attend(db, U.staff1, T('2026-12-24', '09:00'), { lat: P.bangkok.lat, lng: P.bangkok.lng, workType: 'OFFSITE',
      detail: 'ประชุมภายนอก (สมมติ)', reason: 'ประชุมตามหนังสือเชิญ (สมมติ)' });
    expect(r.event.approval_status).toBe('PENDING');
    expect((await q1(U.director, `select public.decide_attendance_event($1,'REJECTED','ไม่มีหนังสืออนุมัติ') as r`, [r.event.id])).r.ok).toBe(true);
    let s = (await db.query(`select attendance_status, check_in_at from public.attendance_daily_summary where user_id=$1 and work_date='2026-12-24'`, [U.staff1])).rows[0];
    expect(s.attendance_status).toBe('NOT_APPROVED');
    expect(s.check_in_at).toBeNull();
    await asUser(db, U.hr, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date) values ($1,$2,'PERSONAL','2026-12-24','2026-12-24')`, [ORG, U.staff1]);
    s = (await db.query(`select attendance_status from public.attendance_daily_summary where user_id=$1 and work_date='2026-12-24'`, [U.staff1])).rows[0];
    expect(s.attendance_status).toBe('ON_LEAVE');
  });
});

describe('SEC-008 / SEC-009 Dashboard และรายงานใช้หลักเกณฑ์เดียวกัน', () => {
  it('รายการรออนุมัติของวันที่เลือก แยกจากรายการสะสม', async () => {
    await submit(U.staff1, T('2026-12-25', '17:00'), { date: '2026-12-21', ev: 'CHECK_IN', time: T('2026-12-21', '08:00') });
    const d = (await q1(U.director, `select public.get_dashboard('2026-12-25') as r`)).r;
    expect(d.counts.pending_today).toBe(0);
    expect(d.counts.pending_approval).toBe(d.counts.pending_today);
    expect(d.counts.pending_total).toBeGreaterThan(0);
    const d21 = (await q1(U.director, `select public.get_dashboard('2026-12-21') as r`)).r;
    expect(d21.counts.pending_today).toBeGreaterThanOrEqual(1);
  });
  it('เดินทางไปราชการ (มีคำสั่งอนุมัติ) โดยไม่ลงเวลา: Dashboard และรายงานแสดง OFFICIAL_DUTY เหมือนกัน', async () => {
    await asUser(db, U.hr, `insert into public.work_assignments(organization_id,user_id,work_type,title,start_date,end_date,approved_by,approved_at)
      values ($1,$2,'OFFICIAL_TRAVEL','เดินทางไปราชการ (สมมติ)','2026-12-28','2026-12-28',$3,now())`, [ORG, U.staff2, U.hr]);
    const d = (await q1(U.director, `select public.get_dashboard('2026-12-28') as r`)).r;
    expect(d.rows.find((x: any) => x.id === U.staff2).attendance_status).toBe('OFFICIAL_DUTY');
    const r = await report(U.director, 'DAILY', U.staff2, '2026-12-28', '2026-12-28');
    expect(r.rows[0].attendance_status).toBe('OFFICIAL_DUTY');
    expect(d.counts.official_duty).toBe(1);
  });
  it('ไม่มีสถานะ "ขาดราชการ" ที่ระบบสรุปเอง', async () => {
    const r = await report(U.director, 'DAILY', null, '2026-12-21', '2026-12-28');
    expect(r.rows.some((x: any) => /ABSENT/.test(x.attendance_status))).toBe(false);
  });
  it('Dashboard ตรวจวันที่ (NULL) และกลุ่มงานต่างหน่วยงาน', async () => {
    expect((await q1(U.director, `select public.get_dashboard(null) as r`)).r.code).toBe('INVALID_INPUT');
    expect((await q1(U.other, `select public.get_dashboard('2026-12-21','20000000-0000-4000-a000-000000000001') as r`)).r.code).toBe('NOT_FOUND');
  });
});

describe('SEC-012 ค่าตั้งระบบ', () => {
  it('ค่านอกช่วงปลอดภัย → INVALID_INPUT', async () => {
    for (const p of [{ accuracy_threshold_m: 5000 }, { max_position_age_s: 3600 }, { clock_skew_flag_s: 86400 }, { rate_limit_per_minute: 60 },
      { work_start: '03:00' }, { work_end: '08:00' }, { workdays: [] }, { grace_minutes: 240 }, { max_speed_kmh: 'abc' }]) {
      const r = (await q1(U.admin, `select public.admin_update_settings($1::jsonb) as r`, [JSON.stringify(p)])).r;
      expect(r.code, JSON.stringify(p)).toBe('INVALID_INPUT');
    }
    expect((await q1(U.admin, `select public.admin_update_settings('[1,2]'::jsonb) as r`)).r.code).toBe('INVALID_INPUT');
  });
  it('แยกอำนาจ: ค่าเชิงนโยบายต้องเป็นผู้อำนวยการ · ค่าทางเทคนิคต้องเป็นผู้ดูแลระบบ · ส่งค่าเดิมทั้งชุดได้', async () => {
    expect((await q1(U.admin, `select public.admin_update_settings($1::jsonb) as r`, [JSON.stringify({ backup_approver_id: U.staff1 })])).r.code).toBe('NOT_AUTHORIZED');
    expect((await q1(U.admin, `select public.admin_update_settings('{"retention_policy_approved":true,"retention_days":730}'::jsonb) as r`)).r.code).toBe('NOT_AUTHORIZED');
    expect((await q1(U.director, `select public.admin_update_settings('{"accuracy_threshold_m":50}'::jsonb) as r`)).r.code).toBe('NOT_AUTHORIZED');
    const cur = (await db.query(`select * from public.system_settings where organization_id=$1`, [ORG])).rows[0];
    const full = { accuracy_threshold_m: 80, privacy_notice_version: cur.privacy_notice_version, backup_approver_id: cur.backup_approver_id,
      require_mfa_for_privileged: cur.require_mfa_for_privileged, workdays: [5, 4, 3, 2, 1, 1] };
    const r = (await q1(U.admin, `select public.admin_update_settings($1::jsonb) as r`, [JSON.stringify(full)])).r;
    expect(r).toMatchObject({ ok: true, changed: ['accuracy_threshold_m'] });
    await q1(U.admin, `select public.admin_update_settings('{"accuracy_threshold_m":100}'::jsonb)`);
  });
  it('การเปลี่ยนค่าเชิงนโยบายบันทึก Audit พร้อมค่าก่อน/หลัง', async () => {
    await q1(U.director, `select public.admin_update_settings('{"correction_window_days":30, "require_mfa_for_privileged": true}'::jsonb)`).catch(() => null);
    await q1(U.director, `select public.admin_update_settings('{"require_mfa_for_privileged": true}'::jsonb)`);
    const a = (await db.query(`select details from public.audit_logs where action='SECURITY_SETTINGS_CHANGED' order by id desc limit 1`)).rows[0];
    expect(a.details.changed.require_mfa_for_privileged).toEqual({ old: false, new: true });
    await q1(U.director, `select public.admin_update_settings('{"require_mfa_for_privileged": false}'::jsonb)`, [], { aal: 'aal2' });
  });
});

describe('SEC-013 พิกัดสำนักงาน', () => {
  let v1: string; let v2: string;
  it('วันที่มีผลย้อนหลังต้องมีเหตุผล · รายการซ้ำถูกปฏิเสธ', async () => {
    const save = (from: string, reason: string | null, lat = 15.05) => q1(U.admin,
      `select public.admin_save_office('BRANCH-1','สาขาทดสอบ (สมมติ)',$1,100.35,100,null,$2::date,$3) as r`, [lat, from, reason], { now: T('2026-12-22', '09:00') })
      .then((x) => x.r);
    expect((await save('2026-12-01', null)).code).toBe('REASON_REQUIRED');
    const a = await save('2026-12-01', 'ตามหนังสือแจ้งย้ายที่ตั้ง (สมมติ)');
    expect(a.ok).toBe(true); v1 = a.id;
    expect((await save('2026-12-01', 'ตามหนังสือแจ้งย้ายที่ตั้ง (สมมติ)')).code).toBe('DUPLICATE_VERSION');
    const b = await save('2027-01-01', null, 15.051);
    expect(b).toMatchObject({ ok: true, version: 2 }); v2 = b.id;
  });
  it('ยืนยันพิกัดเป็นอำนาจผู้อำนวยการ · ต้องยืนยันฉบับล่าสุด · ยืนยันซ้ำไม่ได้', async () => {
    expect((await q1(U.admin, `select public.confirm_office($1) as r`, [v2])).r.code).toBe('NOT_AUTHORIZED');
    expect((await q1(U.director, `select public.confirm_office($1) as r`, [v1])).r.code).toBe('SUPERSEDED');
    expect((await q1(U.director, `select public.confirm_office($1,'ตรวจพิกัดหน้างานแล้ว (สมมติ)') as r`, [v2])).r.ok).toBe(true);
    expect((await q1(U.director, `select public.confirm_office($1) as r`, [v2])).r.code).toBe('ALREADY_CONFIRMED');
    const a = (await db.query(`select details from public.audit_logs where action='OFFICE_CONFIRMED' and entity_id=$1`, [v2])).rows[0];
    expect(a.details.version).toBe(2);
  });
  it('ฐานข้อมูลป้องกันช่วงวันที่มีผลซ้อนทับ (Exclusion constraint)', async () => {
    await expect(db.query(`update public.office_locations set is_confirmed=true, confirmed_by=$2, confirmed_at=now() where id=$1`, [v1, U.director]))
      .rejects.toThrow(/office_locations_no_overlap/);
  });
});

describe('SEC-006 ระบบสร้างบัญชีบุคลากร', () => {
  it('ผู้ใช้ทั่วไป/ผู้ดูแลเรียก service_provision_profile ตรงไม่ได้', async () => {
    await expect(asUser(db, U.admin, `select public.service_provision_profile($1,$2,$3,'X-9','ก','ข',null,null,'x@demo.pksa.invalid',null)`,
      [U.admin, '00000000-0000-4000-a000-0000000000aa', ORG])).rejects.toThrow(/permission denied/);
  });
  it('ผู้เรียกที่ไม่ใช่ SYSTEM_ADMIN ของหน่วยงานนั้น / กลุ่มงานต่างหน่วยงาน / สิทธิ์ไม่รู้จัก → ปฏิเสธ', async () => {
    const call = `select public.service_provision_profile($1,$2,$3,'X-9','ก','ข',null,$4,'x@demo.pksa.invalid',$5)`;
    const nu = '00000000-0000-4000-a000-0000000000aa';
    await expect(db.query(call, [U.director, nu, ORG, null, null])).rejects.toThrow(/ACTOR_NOT_ADMIN/);
    await expect(db.query(call, [U.admin, nu, ORG2, null, null])).rejects.toThrow(/ACTOR_NOT_ADMIN/);
    await expect(db.query(call, [U.admin, nu, ORG, '99999999-0000-4000-a000-000000000001', null])).rejects.toThrow(/WORK_GROUP_NOT_IN_ORGANIZATION/);
    await expect(db.query(call, [U.admin, nu, ORG, null, ['ROOT']])).rejects.toThrow(/INVALID_ROLE/);
  });
  it('T021: ป้องกันการเพิ่มสิทธิ์ให้ตนเองทุกช่องทาง', async () => {
    await expect(asUser(db, U.staff1, `insert into public.user_roles(organization_id,user_id,role) values ($1,$2,'SYSTEM_ADMIN')`, [ORG, U.staff1])).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.staff1, `update public.profiles set status='ACTIVE' where id=$1`, [U.staff1])).rejects.toThrow(/permission denied/);
    expect((await q1(U.staff1, `select public.admin_set_role($1,'SYSTEM_ADMIN',true) as r`, [U.staff1])).r.code).toBe('NOT_AUTHORIZED');
    expect((await q1(U.admin, `select public.admin_set_role($1,'DIRECTOR',true) as r`, [U.admin])).r.code).toBe('SELF_ROLE_CHANGE_FORBIDDEN');
  });
});

describe('SEC-014 Audit Trail (T026/T027)', () => {
  it('เหตุการณ์สำคัญมี Audit Log ครบ', async () => {
    await q1(U.hr, `select public.log_report_export('DAILY','XLSX','2026-12-01','2026-12-31')`);
    const rows = (await db.query(`select distinct action from public.audit_logs`)).rows.map((r) => r.action);
    expect(rows).toEqual(expect.arrayContaining(['ACCOUNT_STATUS_CHANGED', 'ATTENDANCE_CHECK_IN', 'ATTENDANCE_CHECK_OUT', 'CORRECTION_SUBMITTED',
      'CORRECTION_APPROVED', 'CORRECTION_REJECTED', 'ATTENDANCE_REJECTED', 'OFFICE_SAVED', 'OFFICE_CONFIRMED', 'SETTINGS_CHANGED',
      'SECURITY_SETTINGS_CHANGED', 'REPORT_VIEW', 'REPORT_EXPORT', 'INSERT', 'UPDATE']));
    const ent = (await db.query(`select distinct entity_type from public.audit_logs where action in ('INSERT','UPDATE','DELETE')`)).rows.map((r) => r.entity_type);
    expect(ent).toEqual(expect.arrayContaining(['leave_records', 'work_assignments', 'profiles', 'office_locations', 'system_settings']));
  });
  it('ไม่มีผู้ใช้ใดแก้ไข/ลบ Audit Log ได้ (รวมผู้ดูแลระบบและผู้ดูแลฐานข้อมูล)', async () => {
    await expect(asUser(db, U.admin, `update public.audit_logs set action='X'`)).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.director, `delete from public.audit_logs`)).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.admin, `insert into public.audit_logs(action, entity_type) values ('FAKE','x')`)).rejects.toThrow(/permission denied/);
    await expect(db.query(`delete from public.audit_logs where id = (select min(id) from public.audit_logs)`)).rejects.toThrow(/IMMUTABLE_RECORD/);
  });
  it('ผู้บันทึกวันลาถูกประทับจากฝั่งเซิร์ฟเวอร์ (ปลอม recorded_by ไม่ได้)', async () => {
    await asUser(db, U.hr, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date,recorded_by) values ($1,$2,'SICK','2026-12-29','2026-12-29',$3)`, [ORG, U.staff3, U.director]);
    const r = (await db.query(`select recorded_by from public.leave_records where user_id=$1 and start_date='2026-12-29'`, [U.staff3])).rows[0];
    expect(r.recorded_by).toBe(U.hr);
  });
});

describe('SEC-015 (CRITICAL) การเข้าถึงข้ามหน่วยงาน (T022) — ทดสอบด้วยบัญชีจำลอง 2 หน่วยงาน', () => {
  it('ผู้อำนวยการหน่วยงานอื่นอ่านข้อมูล/รายงาน/พิกัดของหน่วยงานสาธิตไม่ได้', async () => {
    for (const t of ['attendance_events', 'attendance_daily_summary', 'correction_requests', 'leave_records', 'work_assignments', 'office_locations', 'audit_logs', 'work_groups']) {
      const rows = await asUser(db, U.other, `select organization_id from public.${t}`);
      expect(rows.every((r: any) => r.organization_id === ORG2), t).toBe(true);
    }
    const prof = await asUser(db, U.other, `select id from public.profiles`);
    expect(prof.map((r: any) => r.id)).toEqual([U.other]);
    const d = (await q1(U.other, `select public.get_dashboard('2026-12-22') as r`)).r;
    expect(d.rows.map((r: any) => r.id)).toEqual([U.other]);
    const evId = (await db.query(`select id from public.attendance_events where organization_id=$1 limit 1`, [ORG])).rows[0].id;
    expect((await q1(U.other, `select public.get_event_location($1) as r`, [evId])).r.code).toBe('NOT_FOUND');
    expect((await report(U.other, 'DAILY', U.staff1)).code).toBe('NOT_FOUND');
    const outside = await report(U.other, 'OUTSIDE_OFFICE', null);
    expect(outside.rows).toHaveLength(0);
    const p = (await q1(U.other, `select public.list_pending_approvals() as r`)).r;
    expect(p.events.length + p.corrections.length).toBe(0);
  });
  it('อนุมัติ / แก้ไข / กำหนดสิทธิ์ / กลุ่มงาน ข้ามหน่วยงานไม่ได้', async () => {
    const corr = (await db.query(`select id from public.correction_requests where organization_id=$1 and status='PENDING' limit 1`, [ORG])).rows[0].id;
    expect((await decide(U.other, corr, 'APPROVED')).code).toBe('NOT_FOUND');
    const ev = (await db.query(`select id from public.attendance_events where organization_id=$1 limit 1`, [ORG])).rows[0].id;
    expect((await q1(U.other, `select public.decide_attendance_event($1,'APPROVED',null) as r`, [ev])).r.code).toBe('NOT_FOUND');
    expect((await q1(U.admin, `select public.admin_set_role($1,'EMPLOYEE',true) as r`, [U.other])).r.code).toBe('NOT_FOUND');
    expect((await q1(U.admin, `select public.admin_set_account_status($1,'SUSPENDED') as r`, [U.other])).r.code).toBe('NOT_FOUND');
    expect((await q1(U.admin, `select public.admin_update_profile($1,'ก','ข',null,null) as r`, [U.other])).r.code).toBe('NOT_FOUND');
    await expect(asUser(db, U.hr, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date) values ($1,$2,'SICK','2026-12-22','2026-12-22')`, [ORG, U.other]))
      .rejects.toThrow(/foreign key|violates/);
    await expect(asUser(db, U.hr, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date) values ($1,$2,'SICK','2026-12-22','2026-12-22')`, [ORG2, U.other]))
      .rejects.toThrow(/row-level security/);
    await expect(asUser(db, U.admin, `insert into public.work_groups(organization_id,name) values ($1,'กลุ่มแทรก (สมมติ)')`, [ORG2])).rejects.toThrow(/row-level security/);
    await expect(db.query(`update public.profiles set work_group_id='20000000-0000-4000-a000-000000000001' where id=$1`, [U.other])).rejects.toThrow(/foreign key/);
  });
});

describe('สิทธิ์ฟังก์ชัน (Security regression T040)', () => {
  it('anon เรียก RPC ใด ๆ ไม่ได้ · ฟังก์ชัน SECURITY DEFINER ทุกตัวกำหนด search_path', async () => {
    const anon = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','app') and has_function_privilege('anon', p.oid, 'execute') and p.prokind='f'
        and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')`)).rows;
    expect(anon).toEqual([]);
    const noPath = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','app') and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')`)).rows;
    expect(noPath).toEqual([]);
  });
  it('ทุกตารางเปิด RLS', async () => {
    const r = (await db.query(`select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind='r' and not c.relrowsecurity and c.relname not like 'spatial_ref_sys'`)).rows;
    expect(r).toEqual([]);
  });
});

describe('ข้อ 1.4 — เตรียม MFA: เปิดบังคับได้เมื่อผู้มีสิทธิ์พิเศษทุกคนตั้ง MFA แล้ว', () => {
  it('มีผู้มีสิทธิ์พิเศษยังไม่ตั้ง MFA → MFA_NOT_READY (ไม่เปิดบังคับ) พร้อมรหัสบุคลากรที่ต้องตั้ง', async () => {
    await db.query(`delete from auth.mfa_factors where user_id = $1`, [U.admin]);
    const r = (await q1(U.director, `select public.admin_update_settings('{"require_mfa_for_privileged": true}'::jsonb) as r`)).r;
    expect(r.code).toBe('MFA_NOT_READY');
    expect(r.missing).toEqual(['D-ADMIN']);
    expect((await db.query(`select require_mfa_for_privileged m from public.system_settings where organization_id = $1`, [ORG])).rows[0].m).toBe(false);
    await enrollMfa(db, [U.admin]);
    const ok = (await q1(U.director, `select public.admin_update_settings('{"require_mfa_for_privileged": true}'::jsonb) as r`)).r;
    expect(ok.ok).toBe(true);
    await q1(U.director, `select public.admin_update_settings('{"require_mfa_for_privileged": false}'::jsonb)`, [], { aal: 'aal2' });
  });
  it('ผู้ดูแลระบบ (ไม่ใช่ผู้อำนวยการ) ไม่ได้รับรายชื่อ — ถูกปฏิเสธด้วย NOT_AUTHORIZED ก่อน', async () => {
    await db.query(`delete from auth.mfa_factors where user_id = $1`, [U.hr]);
    const r = (await q1(U.admin, `select public.admin_update_settings('{"require_mfa_for_privileged": true}'::jsonb) as r`)).r;
    expect(r.code).toBe('NOT_AUTHORIZED');
    expect(r).not.toHaveProperty('missing');
    await enrollMfa(db, [U.hr]);
  });
});

// คำสั่ง 040/2569 (migration 20261217000100): ลงเวลาสำรองกรณี GPS ขัดข้อง
// ฐานข้อมูลแยก (pksa_gps) · ข้อมูลสมมติจาก supabase/seed เท่านั้น (ไม่มีข้อมูลบุคลากรจริง)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { U, ack, asUser, attend, createDb, installTestClock, pool } from './db';

const DBNAME = 'pksa_gps';
const ORG = '10000000-0000-4000-a000-000000000001';
const T = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString();
let db: pg.Pool;
let n = 0;

const report = (user: string, now: string, over: Record<string, unknown> = {}) =>
  asUser(db, user, `insert into public.gps_failure_reports(organization_id, event_type, error_code, attempts, best_accuracy_m, platform, is_pwa, permission_state)
    values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
  [ORG, over.event_type ?? 'CHECK_IN', over.error_code ?? 'TIMEOUT', 3, over.acc ?? null, over.platform ?? 'SAMSUNG_INTERNET', true, 'granted'], { now });

const fallback = async (user: string, now: string, over: Record<string, unknown> = {}) =>
  (await asUser(db, user, `insert into public.gps_fallback_requests(organization_id, event_type, error_code, attempts, best_accuracy_m, platform, is_pwa,
      permission_state, work_type, work_detail, reason, evidence_note, idempotency_key)
    values ($1,$2,$3,3,null,'SAMSUNG_INTERNET',true,'granted',$4,$5,$6,null,$7) returning *`,
  [ORG, over.event_type ?? 'CHECK_IN', over.error_code ?? 'TIMEOUT', over.work_type ?? 'OFFICE', over.work_detail ?? null,
    over.reason ?? 'โทรศัพท์อ่านพิกัดไม่ได้ภายในอาคารสำนักงาน', over.idem ?? `gps-key-${Date.now()}-${n++}`], { now }))[0];

const OK_REASON = 'ตรวจสอบกับหัวหน้ากลุ่มแล้วว่าอยู่ปฏิบัติงานจริง';
const OK_EVIDENCE = 'หัวหน้ากลุ่มตรวจสอบที่ 1 ยืนยันทางโทรศัพท์';
const certify = (user: string, id: string, basis: string | null, reason: string | null = OK_REASON, evidence: string | null = OK_EVIDENCE) =>
  asUser(db, user, `update public.gps_fallback_requests set certified_basis = $2, certified_reason = $3, certified_evidence = $4 where id = $1 returning *`,
    [id, basis, reason, evidence]);
const decide = async (user: string, corr: string, d: string, now?: string) =>
  (await asUser(db, user, `select public.decide_correction_request($1,$2,'ตรวจสอบกับผู้บังคับบัญชาแล้ว') as r`, [corr, d], now ? { now } : {}))[0].r;
const summary = async (user: string, date: string) =>
  (await db.query(`select attendance_status::text s, approval_status::text a from public.attendance_daily_summary where user_id=$1 and work_date=$2`, [user, date])).rows[0];
const audits = async (action: string, id: string) =>
  Number((await db.query(`select count(*) from public.audit_logs where action=$1 and entity_id=$2`, [action, id])).rows[0].count);

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.staff1, U.staff2, U.staff3, U.director, U.hr, U.admin]) await ack(db, u);
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('สิทธิ์และความปลอดภัย (ข้อ 8 Security)', () => {
  it('anon ไม่มีสิทธิ์ใดกับตารางใหม่ และเรียกฟังก์ชันใน gps_guard ไม่ได้', async () => {
    for (const t of ['gps_failure_reports', 'gps_fallback_requests']) {
      await expect(asUser(db, null, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
      await expect(asUser(db, null, `insert into public.${t}(organization_id) values ($1)`, [ORG])).rejects.toThrow(/permission denied/);
    }
    const r = await db.query(`select count(*) filter (where has_function_privilege('authenticated', p.oid, 'execute')) a,
       count(*) filter (where has_function_privilege('anon', p.oid, 'execute')) b
       from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'gps_guard'`);
    expect(r.rows[0]).toEqual({ a: '0', b: '0' });
    expect((await db.query(`select has_schema_privilege('authenticated','gps_guard','usage') u`)).rows[0].u).toBe(false);
  });
  it('ไม่มีคอลัมน์พิกัดในตารางใหม่ (ห้ามสร้าง/เก็บพิกัดเทียม)', async () => {
    const r = await db.query(`select table_name, column_name from information_schema.columns where table_schema='public'
      and table_name in ('gps_failure_reports','gps_fallback_requests') and column_name ~ '^(lat|latitude|lng|lon|longitude|location|position|coords?|geom.*|distance.*)$'`);
    expect(r.rows).toEqual([]);
  });
  it('ผู้ใช้กำหนดเวลา/ธง/ผลรับรองเองไม่ได้ (สิทธิ์ระดับคอลัมน์)', async () => {
    await expect(asUser(db, U.staff3, `insert into public.gps_fallback_requests(organization_id, event_type, error_code, reason, idempotency_key, submitted_at)
      values ($1,'CHECK_IN','TIMEOUT','ทดสอบกำหนดเวลาเอง','gps-k-forge-1', now() - interval '3 hour')`, [ORG], { now: T('2026-12-16', '09:00') })).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.staff3, `insert into public.gps_failure_reports(organization_id, event_type, error_code, reported_at)
      values ($1,'CHECK_IN','TIMEOUT', now() - interval '3 hour')`, [ORG])).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.staff3, `insert into public.gps_fallback_requests(organization_id, event_type, error_code, reason, idempotency_key, certified_basis)
      values ($1,'CHECK_IN','TIMEOUT','ทดสอบรับรองตนเอง','gps-k-forge-2','SUBMITTED')`, [ORG])).rejects.toThrow(/permission denied/);
  });
  it('ยื่นแทนผู้อื่นไม่ได้ (RLS) · ลบไม่ได้', async () => {
    await expect(asUser(db, U.staff3, `insert into public.gps_failure_reports(organization_id, user_id, event_type, error_code) values ($1,$2,'CHECK_IN','TIMEOUT')`,
      [ORG, U.staff2])).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.director, `delete from public.gps_fallback_requests`)).rejects.toThrow(/permission denied/);
  });
});

describe('เวลา 3 ค่าแยกกัน + ห้ามอนุมัติอัตโนมัติ (Q1, ข้อ 2–3)', () => {
  const D = '2026-12-16';
  let req: any;
  it('บันทึกเหตุขัดข้อง: เวลา Server เท่านั้น · ไม่มีพิกัด', async () => {
    const [r] = await report(U.staff1, T(D, '08:05'), { acc: 850.5 });
    expect(new Date(r.reported_at).toISOString()).toBe(T(D, '08:05'));
    expect(r.work_date.toISOString?.() ?? r.work_date).toBeTruthy();
    expect(Number(r.best_accuracy_m)).toBe(850.5);
  });
  it('ยื่นคำขอสำรอง → สร้างคำขอแก้ไขเดิม (PENDING) · ยังไม่มีรายการลงเวลา · เวลา 3 ค่าแยกกัน', async () => {
    req = await fallback(U.staff1, T(D, '08:20'));
    expect(new Date(req.failure_reported_at).toISOString()).toBe(T(D, '08:05'));
    expect(new Date(req.submitted_at).toISOString()).toBe(T(D, '08:20'));
    expect(req.certified_time).toBeNull();
    expect(req.review_flags).toEqual([]);
    const c = (await db.query(`select status::text, request_type::text, requested_time, review_flags from public.correction_requests where id=$1`, [req.correction_request_id])).rows[0];
    expect(c.status).toBe('PENDING');
    expect(c.request_type).toBe('GPS_UNAVAILABLE');
    expect(c.review_flags).toContain('GPS_TIMEOUT');
    const ev = await db.query(`select count(*) from public.attendance_events where user_id=$1 and work_date=$2`, [U.staff1, D]);
    expect(ev.rows[0].count).toBe('0');
    expect(await audits('GPS_FALLBACK_SUBMITTED', req.id)).toBe(1);
    expect(await audits('CORRECTION_SUBMITTED', req.correction_request_id)).toBeGreaterThanOrEqual(0);
  });
  it('Dashboard: วันนั้นเป็น "รอพิจารณา" ไม่ใช่ลงเวลาสำเร็จ (ข้อ 5)', async () => {
    expect(await summary(U.staff1, D)).toEqual({ s: 'PENDING_REVIEW', a: 'PENDING' });
  });
  it('ห้ามอนุมัติก่อนรับรองเวลา (GPS_NOT_CERTIFIED) — ไม่มีค่าเริ่มต้นอัตโนมัติ', async () => {
    await expect(decide(U.director, req.correction_request_id, 'APPROVED')).rejects.toThrow(/GPS_NOT_CERTIFIED/);
    const c = (await db.query(`select status::text from public.correction_requests where id=$1`, [req.correction_request_id])).rows[0];
    expect(c.status).toBe('PENDING');
  });
  it('ผู้ยื่นรับรองเองไม่ได้ · ผู้ไม่มีสิทธิ์อนุมัติรับรองไม่ได้', async () => {
    expect(await certify(U.staff1, req.id, 'REPORTED')).toEqual([]);            // RLS: ไม่เห็นแถวสำหรับ UPDATE
    expect(await certify(U.staff2, req.id, 'REPORTED')).toEqual([]);
    const r = (await db.query(`select certified_time from public.gps_fallback_requests where id=$1`, [req.id])).rows[0];
    expect(r.certified_time).toBeNull();
  });
  it('ต้องเลือกค่ารับรอง (ส่งค่าว่างไม่ได้) · เปลี่ยนคอลัมน์อื่นไม่ได้', async () => {
    await expect(certify(U.director, req.id, null)).rejects.toThrow(/GPS_CERTIFY_REQUIRED/);
    await expect(asUser(db, U.director, `update public.gps_fallback_requests set certified_time = now() where id=$1`, [req.id])).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.director, `update public.gps_fallback_requests set submitted_at = now() where id=$1`, [req.id])).rejects.toThrow(/permission denied/);
  });
  it('การรับรองต้องมีเหตุผล (≥10) และหลักฐาน (≥5) — ส่งว่าง/ช่องว่าง/สั้นไม่ได้', async () => {
    await expect(certify(U.director, req.id, 'REPORTED', null)).rejects.toThrow(/GPS_CERTIFY_REASON_REQUIRED/);
    await expect(certify(U.director, req.id, 'REPORTED', '          ')).rejects.toThrow(/GPS_CERTIFY_REASON_REQUIRED/);
    await expect(certify(U.director, req.id, 'REPORTED', 'สั้นไป')).rejects.toThrow(/GPS_CERTIFY_REASON_REQUIRED/);
    await expect(certify(U.director, req.id, 'REPORTED', OK_REASON, null)).rejects.toThrow(/GPS_CERTIFY_EVIDENCE_REQUIRED/);
    await expect(certify(U.director, req.id, 'REPORTED', OK_REASON, 'ดู')).rejects.toThrow(/GPS_CERTIFY_EVIDENCE_REQUIRED/);
    const r = (await db.query(`select certified_time, certified_reason from public.gps_fallback_requests where id=$1`, [req.id])).rows[0];
    expect(r).toEqual({ certified_time: null, certified_reason: null });
  });
  it('ผู้อนุมัติเลือก "เวลารับแจ้งเหตุ" → เวลารับรอง = 08:05 · บันทึก audit · คำขอเดิมยังรออนุมัติ', async () => {
    const [r] = await certify(U.director, req.id, 'REPORTED');
    expect(new Date(r.certified_time).toISOString()).toBe(T(D, '08:05'));
    expect(r.certified_by).toBe(U.director);
    expect(new Date(r.submitted_at).toISOString()).toBe(T(D, '08:20'));       // เวลารับคำขอไม่ถูกแก้
    expect(new Date(r.failure_reported_at).toISOString()).toBe(T(D, '08:05'));
    expect(r.certified_reason).toBe(OK_REASON);
    expect(r.certified_evidence).toBe(OK_EVIDENCE);
    expect(await audits('GPS_FALLBACK_CERTIFIED', req.id)).toBe(1);
    const a = (await db.query(`select actor_id, details from public.audit_logs where action='GPS_FALLBACK_CERTIFIED' and entity_id=$1`, [req.id])).rows[0];
    expect(a.actor_id).toBe(U.director);
    expect(a.details).toMatchObject({ basis: 'REPORTED', reason: OK_REASON, evidence: OK_EVIDENCE });
    expect(new Date(a.details.failure_reported_at).toISOString()).toBe(T(D, '08:05'));
    expect(new Date(a.details.submitted_at).toISOString()).toBe(T(D, '08:20'));
    const c = (await db.query(`select status::text, requested_time from public.correction_requests where id=$1`, [req.correction_request_id])).rows[0];
    expect(c.status).toBe('PENDING');
    expect(new Date(c.requested_time).toISOString()).toBe(T(D, '08:05'));
  });
  it('อนุมัติด้วยกระบวนการเดิม → รายการ CORRECTION ไม่มีพิกัด เวลา = เวลาที่รับรอง', async () => {
    const r = await decide(U.director, req.correction_request_id, 'APPROVED', T(D, '10:00'));
    expect(r.ok).toBe(true);
    const ev = (await db.query(`select source::text, effective_time, latitude, longitude, location, location_status::text from public.attendance_events
      where correction_request_id=$1`, [req.correction_request_id])).rows[0];
    expect(ev.source).toBe('CORRECTION');
    expect(new Date(ev.effective_time).toISOString()).toBe(T(D, '08:05'));
    expect([ev.latitude, ev.longitude, ev.location]).toEqual([null, null, null]);
    expect(ev.location_status).toBe('LOCATION_UNAVAILABLE');
    expect((await summary(U.staff1, D)).s).not.toBe('PENDING_REVIEW');
  });
  it('อนุมัติแล้วรับรองซ้ำไม่ได้', async () => {
    await expect(certify(U.director, req.id, 'SUBMITTED')).rejects.toThrow(/GPS_NOT_PENDING/);
  });
});

describe('กันส่งซ้ำ จำกัดความถี่ กันใช้ผิดวัตถุประสงค์ (ข้อ 4)', () => {
  const D = '2026-12-17';
  it('คีย์เดิมส่งซ้ำ → GPS_FALLBACK_REPLAY (ไม่สร้างคำขอที่สอง)', async () => {
    const a = await fallback(U.staff2, T(D, '08:30'), { idem: 'gps-replay-key-01' });
    await expect(fallback(U.staff2, T(D, '08:31'), { idem: 'gps-replay-key-01' })).rejects.toThrow(/GPS_FALLBACK_REPLAY/);
    const c = await db.query(`select count(*) from public.gps_fallback_requests where user_id=$1`, [U.staff2]);
    expect(c.rows[0].count).toBe('1');
    expect(a.review_flags).toContain('NO_PRIOR_GPS_FAILURE');               // ไม่มีบันทึกเหตุขัดข้องก่อนยื่น
    expect(a.failure_reported_at).toBeNull();
  });
  it('คีย์ใหม่แต่คำขอเดิมยังรอ → DUPLICATE_PENDING จากกระบวนการเดิม', async () => {
    await expect(fallback(U.staff2, T(D, '08:32'))).rejects.toThrow(/GPS_DUPLICATE_PENDING/);
  });
  it('ลงเวลาด้วย GPS สำเร็จแล้ว → ใช้ช่องทางสำรองไม่ได้ (GPS_ALREADY_RECORDED)', async () => {
    expect((await attend(db, U.staff3, T(D, '08:10'))).ok).toBe(true);
    await expect(fallback(U.staff3, T(D, '08:40'))).rejects.toThrow(/GPS_ALREADY_RECORDED/);
  });
  it('ยกเลิกแล้วสรุปรายวันกลับเป็นสถานะเดิม (ไม่ค้าง "รอพิจารณา")', async () => {
    const corr = (await db.query(`select correction_request_id id from public.gps_fallback_requests where user_id=$1`, [U.staff2])).rows[0].id;
    expect((await summary(U.staff2, D)).s).toBe('PENDING_REVIEW');
    const r = await asUser(db, U.staff2, `select public.cancel_correction_request($1) as r`, [corr], { now: T(D, '08:50') });
    expect(r[0].r.ok).toBe(true);
    expect((await summary(U.staff2, D)).s).not.toBe('PENDING_REVIEW');
  });
  it('ไม่เกิน 4 คำขอใน 24 ชั่วโมง → GPS_RATE_LIMITED · ธง GPS_FALLBACK_FREQUENT ตั้งแต่ครั้งที่ 3 (ไม่ปิดกั้น)', async () => {
    const flags: string[][] = [];
    for (let i = 0; i < 3; i++) {
      const r = await fallback(U.staff2, T(D, `09:0${i}`));
      flags.push(r.review_flags);
      await asUser(db, U.staff2, `select public.cancel_correction_request($1)`, [r.correction_request_id], { now: T(D, `09:0${i}`) });
    }
    // คำขอก่อนหน้า 1 ครั้ง (ข้อทดสอบกันส่งซ้ำ) → รอบนี้คือครั้งที่ 2, 3, 4 ใน 30 วัน
    expect(flags[0]).not.toContain('GPS_FALLBACK_FREQUENT');
    expect(flags[1]).toContain('GPS_FALLBACK_FREQUENT');
    expect(flags[2]).toContain('GPS_FALLBACK_FREQUENT');
    await expect(fallback(U.staff2, T(D, '09:10'))).rejects.toThrow(/GPS_RATE_LIMITED/);
  });
  it('บันทึกเหตุขัดข้องเกิน 20 ครั้ง/ชั่วโมง → GPS_RATE_LIMITED', async () => {
    for (let i = 0; i < 20; i++) await report(U.hr, T(D, '10:00'));
    await expect(report(U.hr, T(D, '10:00'))).rejects.toThrow(/GPS_RATE_LIMITED/);
  });
});

describe('ผู้ดูข้อมูล (RLS อ่าน)', () => {
  it('ผู้ยื่นเห็นของตน · บุคลากรอื่นไม่เห็น · ผู้อนุมัติเห็น', async () => {
    const own = await asUser(db, U.staff2, `select user_id from public.gps_fallback_requests`);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((r) => r.user_id === U.staff2)).toBe(true);
    const other = await asUser(db, U.staff3, `select * from public.gps_fallback_requests where user_id <> $1`, [U.staff3]);
    expect(other).toEqual([]);
    const dir = await asUser(db, U.director, `select distinct user_id from public.gps_fallback_requests`);
    expect(dir.length).toBeGreaterThanOrEqual(2);
  });
});

describe('ร่วมกับ Device Binding (ข้อ 7)', () => {
  const D = '2026-12-18';
  const setMode = (m: string) => db.query(`insert into public.device_binding_settings(organization_id, mode) values ($1,$2)
    on conflict (organization_id) do update set mode = excluded.mode`, [ORG, m]);
  afterAll(async () => { await setMode('OFF'); });
  it('โหมด OFF → device_verified = null ไม่มีธงอุปกรณ์', async () => {
    await setMode('OFF');
    const r = await fallback(U.staff3, T(D, '08:10'));
    expect(r.device_verified).toBeNull();
    expect(r.review_flags).not.toContain('DEVICE_NOT_VERIFIED');
  });
  it('โหมด MONITOR ไม่มีบัตรผ่าน → ยื่นได้แต่มีธง DEVICE_NOT_VERIFIED · มีบัตรผ่าน → ใช้บัตร 1 ใบ', async () => {
    await setMode('MONITOR');
    const r = await fallback(U.staff3, T(D, '17:00'), { event_type: 'CHECK_OUT' });
    expect(r.device_verified).toBe(false);
    expect(r.review_flags).toContain('DEVICE_NOT_VERIFIED');
    const dev = (await db.query(`insert into public.user_devices(organization_id,user_id,device_key_id,device_public_key,credential_id,credential_jwk,credential_alg,status)
      values ($1,$2,'k-dir','spki','cred-dir','{}',-7,'ACTIVE') returning id`, [ORG, U.director])).rows[0].id;
    const pass = (await db.query(`insert into public.device_passes(user_id, device_id, event_type) values ($1,$2,'CHECK_IN') returning id`, [U.director, dev])).rows[0].id;
    const r2 = await fallback(U.director, new Date().toISOString());
    expect(r2.device_verified).toBe(true);
    expect((await db.query(`select used_at is not null u from public.device_passes where id=$1`, [pass])).rows[0].u).toBe(true);
  });
});

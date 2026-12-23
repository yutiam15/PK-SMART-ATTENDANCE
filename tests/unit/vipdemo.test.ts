// VIP Demo (คำสั่ง VIP Demo Only): ทดสอบการแยกข้อมูล · ข้ามหน่วยงาน · ยกระดับสิทธิ์ · อายุ/เพิกถอนสิทธิ์ · Audit Log
// เรียก Backend จำลองโดยตรงแบบเดียวกับการยิง API ตรง (ไม่ผ่านหน้าจอ) — ข้อมูลสมมติทั้งหมด
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkGrant, normalizeCode, sha256Hex, type GrantFile } from '../../src/vipdemo/grants';
import { OTHER_ORG, VIP_ORG, getSession, loadState, setGrantSource, vipDemoFetch } from '../../src/vipdemo/backend';

const H = 'https://vipdemo.pksa.invalid';
const CODE = 'VIP-TESTCODE0001';
const DAY = 86400000;
let file: GrantFile;
async function grantFile(over: Partial<GrantFile['grants'][number]> = {}, enabled = true): Promise<GrantFile> {
  const now = Date.now();
  return { pilot: 'T', enabled, grants: [{ id: 'G01', label: 'TEST-01', code_sha256: await sha256Hex(normalizeCode(CODE)), issued_at: new Date(now - DAY).toISOString(), expires_at: new Date(now + 29 * DAY).toISOString(), revoked_at: null, ...over }] };
}
async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await vipDemoFetch(`${H}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
}
const login = (email: string, password = CODE) => call('POST', '/auth/v1/token?grant_type=password', { email, password });
const DIR = 'vip.director@demo.pksa.invalid', STAFF = 'vip.staff@demo.pksa.invalid';
const auditOf = () => loadState(getSession()!.grant.id).t.audit_logs.filter((a) => a.organization_id === VIP_ORG).map((a) => a.action);

beforeEach(async () => { file = await grantFile(); setGrantSource(async () => file); await call('POST', '/auth/v1/logout'); });
afterEach(() => { vi.useRealTimers(); });

describe('สิทธิ์ทดลอง (รหัสเชิญ · 30 วัน · เพิกถอน)', () => {
  it('รหัสถูก → เข้าได้ · รหัสผิด/อีเมลไม่ใช่บัญชีทดลอง → ปฏิเสธ', async () => {
    expect((await login(DIR, 'VIP-WRONG')).status).toBe(400);
    expect((await login('director@demo.pksa.invalid')).status).toBe(400);   // บัญชีของระบบอื่นใช้ไม่ได้
    const ok = await login(DIR);
    expect(ok.status).toBe(200);
    expect(getSession()?.grant.id).toBe('G01');
  });
  it('หมดอายุ / ยังไม่เริ่ม / เพิกถอน / ปิดทั้งระบบ / อายุเกิน 30 วัน / ไฟล์สิทธิ์อ่านไม่ได้ → ปฏิเสธ', async () => {
    const now = Date.now();
    const cases: [GrantFile | null, string][] = [
      [await grantFile({ issued_at: new Date(now - 31 * DAY).toISOString(), expires_at: new Date(now - DAY).toISOString() }), 'VIP_EXPIRED'],
      [await grantFile({ issued_at: new Date(now + DAY).toISOString(), expires_at: new Date(now + 20 * DAY).toISOString() }), 'VIP_NOT_YET'],
      [await grantFile({ revoked_at: new Date().toISOString() }), 'VIP_REVOKED'],
      [await grantFile({}, false), 'VIP_DISABLED'],
      [await grantFile({ expires_at: new Date(now + 90 * DAY).toISOString() }), 'VIP_EXPIRED'],
      [null, 'VIP_GRANTS_UNAVAILABLE'],
    ];
    for (const [f, code] of cases) {
      expect((await checkGrant(f, CODE)).ok ? 'OK' : (await checkGrant(f, CODE) as { code: string }).code).toBe(code);
      file = f as GrantFile; setGrantSource(async () => f);
      expect((await login(DIR)).status).toBe(400);
    }
  });
  it('เพิกถอนระหว่างใช้งาน → ภายในรอบตรวจซ้ำ (5 นาที) ถูกออกจากระบบ ข้อมูลเรียกไม่ได้', async () => {
    await login(DIR);
    expect((await call('POST', '/rest/v1/rpc/get_my_status', {})).body.ok).toBe(true);
    file = await grantFile({ revoked_at: new Date().toISOString() });
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 6 * 60_000);
    const st = await call('POST', '/rest/v1/rpc/get_my_status', {});
    expect(st.body.ok).toBe(false);
    expect((await call('GET', '/rest/v1/profiles?select=*')).status).toBe(401);
    expect(getSession()).toBeNull();
  });
  it('ครบ 30 วันระหว่างใช้งาน → ออกจากระบบทันทีแม้อ่านไฟล์สิทธิ์ไม่ได้', async () => {
    await login(DIR);
    setGrantSource(async () => null);
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 30 * DAY);
    expect((await call('POST', '/rest/v1/rpc/get_my_status', {})).body.ok).toBe(false);
  });
});

describe('การแยกข้อมูลตามหน่วยงาน (Cross-Organization) — ยิง API ตรง', () => {
  beforeEach(async () => { await login(DIR); });
  const TABLES = ['profiles', 'user_roles', 'attendance_events', 'correction_requests', 'leave_requests', 'leave_records', 'office_locations', 'audit_logs', 'work_groups', 'organizations', 'director_removals'];
  it('อ่านทุกตาราง: ไม่พบแถวของหน่วยงานอื่นเลย แม้ระบุ organization_id ของหน่วยงานอื่นตรง ๆ', async () => {
    expect(loadState('G01').t.profiles.some((p) => p.organization_id === OTHER_ORG)).toBe(true);   // ข้อมูลหน่วยงานอื่นมีอยู่จริงในที่เก็บ
    for (const t of TABLES) {
      const all = await call('GET', `/rest/v1/${t}?select=*`);
      expect(all.status, t).toBe(200);
      expect(all.body.every((r: any) => (t === 'organizations' ? r.id : r.organization_id) === VIP_ORG), t).toBe(true);
      const key = t === 'organizations' ? 'id' : 'organization_id';
      expect((await call('GET', `/rest/v1/${t}?select=*&${key}=eq.${OTHER_ORG}`)).body, t).toEqual([]);
      expect((await call('GET', `/rest/v1/${t}?select=*&or=(${key}.eq.${OTHER_ORG},${key}.neq.x)`)).body.every((r: any) => r[key] === VIP_ORG), t).toBe(true);
    }
  });
  it('RPC: Dashboard/รายงาน/รายการรออนุมัติ/พิกัด ไม่มีข้อมูลหน่วยงานอื่น · ขอรายงานบุคคลหน่วยงานอื่น → NOT_FOUND', async () => {
    const st = loadState('G01');
    const otherIds = new Set(st.t.profiles.filter((p) => p.organization_id === OTHER_ORG).map((p) => p.id));
    const otherEv = st.t.attendance_events.find((e) => e.organization_id === OTHER_ORG)!;
    const dash = (await call('POST', '/rest/v1/rpc/get_dashboard', {})).body;
    expect(dash.ok).toBe(true);
    expect(dash.rows.some((r: any) => otherIds.has(r.id))).toBe(false);
    const pend = (await call('POST', '/rest/v1/rpc/list_pending_approvals', {})).body;
    expect([...pend.events, ...pend.corrections].some((x: any) => otherIds.has(x.user_id))).toBe(false);
    expect(pend.events.length + pend.corrections.length).toBeGreaterThan(0);
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    const rep = (await call('POST', '/rest/v1/rpc/get_report', { p_kind: 'OUTSIDE_OFFICE', p_from: '2026-01-01', p_to: today })).body;
    expect(rep.ok === false || rep.rows.every((r: any) => !/หน่วยงานอื่น/.test(r.full_name))).toBe(true);
    expect((await call('POST', '/rest/v1/rpc/get_report', { p_kind: 'INDIVIDUAL', p_from: today, p_to: today, p_user_id: [...otherIds][0] })).body.code).toBe('NOT_FOUND');
    expect((await call('POST', '/rest/v1/rpc/get_event_location', { p_event_id: otherEv.id })).body.code).toBe('NOT_FOUND');
  });
  it('เขียน/แก้/ลบข้ามหน่วยงาน → ปฏิเสธ หรือไม่กระทบแถวใด · บันทึก DENIED_CROSS_ORG', async () => {
    const st = loadState('G01');
    const otherReq = st.t.leave_requests.find((r) => r.organization_id === OTHER_ORG)!;
    const otherPerson = st.t.profiles.find((p) => p.organization_id === OTHER_ORG)!;
    const otherCorr = st.t.correction_requests.find((r) => r.organization_id === OTHER_ORG)!;
    expect((await call('POST', '/rest/v1/leave_records', { organization_id: OTHER_ORG, user_id: otherPerson.id, leave_type: 'SICK', start_date: '2026-12-01', end_date: '2026-12-01', days: 1 })).status).toBe(403);
    expect((await call('PATCH', `/rest/v1/leave_requests?id=eq.${otherReq.id}`, { status: 'APPROVED' }, { prefer: 'return=representation' })).body).toEqual([]);
    expect((await call('DELETE', `/rest/v1/leave_records?organization_id=eq.${OTHER_ORG}`)).status).toBe(204);
    expect((await call('POST', '/rest/v1/rpc/decide_correction_request', { p_id: otherCorr.id, p_decision: 'APPROVED', p_reason: 'x' })).body.code).toBe('NOT_FOUND');
    expect((await call('POST', '/rest/v1/director_removals', { target_kind: 'PERSON', target_id: otherPerson.id, reason: 'ทดสอบข้ามหน่วยงาน' })).status).toBe(400);
    const after = loadState('G01');
    expect(after.t.leave_requests.find((r) => r.id === otherReq.id)!.status).toBe('PENDING');
    expect(after.t.correction_requests.find((r) => r.id === otherCorr.id)!.status).toBe('PENDING');
    expect(after.t.profiles.some((p) => p.id === otherPerson.id && !p.removed_at)).toBe(true);
    expect(after.t.leave_records.filter((r) => r.organization_id === OTHER_ORG)).toEqual(before(after));
    expect(auditOf()).toContain('DENIED_CROSS_ORG');
    function before(s: typeof after) { return s.t.leave_records.filter((r) => r.organization_id === OTHER_ORG); }
  });
  it('ย้ายแถวของตนไปหน่วยงานอื่น (แก้ organization_id) → ปฏิเสธ', async () => {
    const g = loadState('G01').t.work_groups.find((x) => x.organization_id === VIP_ORG)!;
    expect((await call('PATCH', `/rest/v1/work_groups?id=eq.${g.id}`, { organization_id: OTHER_ORG })).status).toBe(403);
    expect(loadState('G01').t.work_groups.find((x) => x.id === g.id)!.organization_id).toBe(VIP_ORG);
  });
});

describe('การป้องกันยกระดับสิทธิ์ (Privilege Escalation)', () => {
  beforeEach(async () => { await login(DIR); });
  it('ผู้ทดลองไม่มี SYSTEM_ADMIN · ตั้งสิทธิ์/เพิ่มผู้ดูแล/เปลี่ยนค่าระบบ/แก้บัญชี/เชิญผู้ใช้จริง → ปฏิเสธทั้งหมด และบันทึก DENIED_PRIVILEGE', async () => {
    const me = (await call('POST', '/rest/v1/rpc/get_my_status', {})).body;
    expect(me.roles).not.toContain('SYSTEM_ADMIN');
    expect(me.vip.role).toBe('VIP_DIRECTOR');
    const target = loadState('G01').t.profiles.find((p) => p.employee_code === 'DEMO-001')!.id;
    for (const [fn, args] of [['admin_set_role', { p_user: me.profile.id, p_role: 'SYSTEM_ADMIN', p_grant: true }], ['admin_set_role', { p_user: target, p_role: 'DIRECTOR', p_grant: true }],
      ['admin_update_settings', { p: { require_mfa_for_privileged: false } }], ['admin_save_office', { p_office_code: 'X', p_latitude: 1, p_longitude: 1 }],
      ['admin_set_account_status', { p_user: target, p_status: 'SUSPENDED' }], ['admin_update_profile', { p_user: target, p_first_name: 'x' }]] as const) {
      const r = await call('POST', `/rest/v1/rpc/${fn}`, args);
      expect(r.body.ok, fn).toBe(false);
      expect(r.body.code, fn).toBe('VIP_FORBIDDEN');
      expect(r.body.message, fn).toMatch(/^VIP_FORBIDDEN/);
    }
    for (const [t, b] of [['user_roles', { user_id: me.profile.id, organization_id: VIP_ORG, role: 'SYSTEM_ADMIN' }], ['profiles', { organization_id: VIP_ORG, first_name: 'x' }],
      ['organizations', { id: VIP_ORG, name_th: 'x' }], ['audit_logs', { organization_id: VIP_ORG, action: 'FAKE' }], ['attendance_events', { organization_id: VIP_ORG, user_id: target, event_type: 'CHECK_IN' }]] as const) {
      expect((await call('POST', `/rest/v1/${t}`, b)).status, t).toBe(403);
    }
    expect((await call('PATCH', `/rest/v1/system_settings?organization_id=eq.${VIP_ORG}`, { require_mfa_for_privileged: false })).status).toBe(403);
    expect((await call('PATCH', `/rest/v1/profiles?id=eq.${target}`, { status: 'DISABLED' })).status).toBe(403);
    expect((await call('PATCH', '/rest/v1/attendance_events?work_date=gte.2000-01-01', { approval_status: 'APPROVED' })).status).toBe(403);
    expect((await call('DELETE', '/rest/v1/audit_logs?id=gte.0')).status).toBe(403);
    expect((await call('POST', '/functions/v1/admin-invite-user', { action: 'invite', email: 'x@y.z', role: 'SYSTEM_ADMIN' })).status).toBe(403);
    const st = loadState('G01');
    expect(st.t.user_roles.some((r) => r.role === 'SYSTEM_ADMIN')).toBe(false);
    expect(auditOf().filter((a) => a === 'DENIED_PRIVILEGE').length).toBeGreaterThanOrEqual(10);
    expect(st.t.audit_logs.some((a) => a.action === 'FAKE')).toBe(false);
  });
  it('บัญชีทดลองฝั่งบุคลากร: ไม่เห็น Dashboard/รายงานหน่วยงาน/บุคคลอื่น · อนุมัติไม่ได้ · ปลอมผู้อนุมัติในใบลาไม่ได้', async () => {
    await login(STAFF);
    const me = (await call('POST', '/rest/v1/rpc/get_my_status', {})).body;
    expect(me.roles).toEqual(['EMPLOYEE']);
    expect((await call('POST', '/rest/v1/rpc/get_dashboard', {})).body.code).toBe('NOT_AUTHORIZED');
    expect((await call('POST', '/rest/v1/rpc/get_report', { p_kind: 'MONTHLY', p_from: '2026-12-01', p_to: '2026-12-22' })).body.code).toBe('NOT_AUTHORIZED');
    expect((await call('GET', '/rest/v1/profiles?select=*')).body.map((p: any) => p.id)).toEqual([me.profile.id]);
    expect((await call('GET', '/rest/v1/audit_logs?select=*')).body).toEqual([]);
    const lr = loadState('G01').t.leave_requests.find((r) => r.organization_id === VIP_ORG)!;
    expect((await call('PATCH', `/rest/v1/leave_requests?id=eq.${lr.id}`, { status: 'APPROVED', decided_by: me.profile.id }, { prefer: 'return=representation' })).body).toEqual([]);
    expect((await call('POST', '/rest/v1/rpc/decide_correction_request', { p_id: loadState('G01').t.correction_requests[0].id, p_decision: 'APPROVED', p_reason: '' })).body.code).toBe('NOT_AUTHORIZED');
    expect((await call('POST', '/rest/v1/leave_requests', { user_id: loadState('G01').t.profiles.find((p) => p.employee_code === 'DEMO-001')!.id, leave_type: 'SICK', start_date: '2026-12-30', end_date: '2026-12-30', days: 1, reason: 'แอบยื่นแทนผู้อื่น' })).status).toBe(403);
  });
});

describe('ฟังก์ชันผู้บริหารบนข้อมูลจำลอง + Audit Log', () => {
  it('ลงเวลา → Dashboard นับ · อนุมัติคำขอ · ไม่อนุมัติต้องมีเหตุผล · อนุมัติของตนเองไม่ได้ · ทุกการกระทำมีบันทึก', async () => {
    await login(STAFF);
    expect((await call('POST', '/rest/v1/rpc/record_attendance', { p_event_type: 'CHECK_IN', p_latitude: 14.1, p_longitude: 100.6, p_accuracy: 12, p_work_type: 'OFFICE', p_idempotency_key: 'k1' })).body.ok).toBe(true);
    const sub = (await call('POST', '/rest/v1/rpc/submit_correction_request', { p_work_date: '2026-12-01', p_request_type: 'FORGOT_CHECK_OUT', p_requested_event_type: 'CHECK_OUT', p_requested_time: '2026-12-01T09:35:00Z', p_requested_work_type: 'OFFICE', p_reason: 'ลืมลงเวลาออก (ทดสอบ)' })).body;
    expect(sub.ok).toBe(true);
    await login(DIR);
    const dash = (await call('POST', '/rest/v1/rpc/get_dashboard', {})).body;
    expect(dash.rows.find((r: any) => r.employee_code === 'DEMO-000').check_in_at).toBeTruthy();
    expect((await call('POST', '/rest/v1/rpc/decide_correction_request', { p_id: sub.id, p_decision: 'REJECTED', p_reason: '' })).body.code).toBe('REASON_REQUIRED');
    expect((await call('POST', '/rest/v1/rpc/decide_correction_request', { p_id: sub.id, p_decision: 'APPROVED', p_reason: '' })).body.ok).toBe(true);
    expect((await call('POST', '/rest/v1/rpc/decide_correction_request', { p_id: sub.id, p_decision: 'APPROVED', p_reason: '' })).body.code).toBe('ALREADY_DECIDED');
    await call('POST', '/rest/v1/rpc/record_attendance', { p_event_type: 'CHECK_IN', p_latitude: 15.5, p_longitude: 100.6, p_accuracy: 12, p_work_type: 'OFFSITE', p_outside_reason: 'ทดสอบนอกพื้นที่', p_idempotency_key: 'k2' });
    const mine = loadState('G01').t.attendance_events.find((e) => e.idempotency_key === 'k2')!;
    expect(mine.approval_status).toBe('PENDING');
    expect((await call('POST', '/rest/v1/rpc/decide_attendance_event', { p_event_id: mine.id, p_decision: 'APPROVED', p_reason: '' })).body.code).toBe('SELF_APPROVAL');
    const rep = (await call('POST', '/rest/v1/rpc/get_report', { p_kind: 'MONTHLY', p_from: '2026-12-01', p_to: '2026-12-22' })).body;
    expect(rep.ok).toBe(true);
    expect(rep.organization).toMatch('ระบบทดลอง — ข้อมูลจำลอง ไม่ใช่ข้อมูลการปฏิบัติราชการจริง');
    expect(rep.rows.length).toBeGreaterThanOrEqual(9);
    const a = auditOf();
    for (const x of ['VIP_LOGIN', 'ATTENDANCE_RECORDED', 'CORRECTION_SUBMITTED', 'APPROVED', 'DEMO_OFFICE_PLACED']) expect(a, x).toContain(x);
  });
  it('จัดการข้อมูลตัวอย่าง: ลบรายชื่อ (มีประวัติ → ซ่อน) · ลบพิกัดที่ผิด · ต้องเหลือพิกัดอย่างน้อย 1 · ลบบัญชีผู้ทดลองไม่ได้', async () => {
    await login(DIR);
    const st = loadState('G01');
    const p8 = st.t.profiles.find((p) => p.employee_code === 'DEMO-008')!;
    const [o1, o2] = st.t.office_locations.filter((o) => o.organization_id === VIP_ORG);
    expect((await call('POST', '/rest/v1/director_removals', { target_kind: 'PERSON', target_id: p8.id, reason: 'ทดสอบลบรายชื่อ' })).body.result_mode).toBe('HIDDEN');
    expect((await call('POST', '/rest/v1/director_removals', { target_kind: 'OFFICE', target_id: o2.id, reason: 'พิกัดบันทึกผิด' })).body.result_mode).toBe('DELETED');
    expect((await call('POST', '/rest/v1/director_removals', { target_kind: 'OFFICE', target_id: o1.id, reason: 'ลองลบพิกัดสุดท้าย' })).body.message).toMatch(/^RM_LAST_ACTIVE_OFFICE/);
    expect((await call('POST', '/rest/v1/director_removals', { target_kind: 'PERSON', target_id: getSession() && loadState('G01').t.profiles.find((p) => p.employee_code === 'DEMO-DIR')!.id, reason: 'ลบตัวเอง' })).body.message).toMatch(/^RM_PROTECTED/);
    expect((await call('GET', '/rest/v1/profiles?select=*')).body.find((p: any) => p.id === p8.id).removed_at).toBeTruthy();
    expect(auditOf()).toContain('DIRECTOR_REMOVED');
  });
  it('ผู้ทดลองแต่ละรหัสเชิญมีข้อมูลแยกกัน (G01 ไม่เห็นการกระทำของ G02)', async () => {
    const h2 = await sha256Hex(normalizeCode('VIP-SECONDCODE02'));
    file = { ...file, grants: [...file.grants, { ...file.grants[0], id: 'G02', label: 'TEST-02', code_sha256: h2 }] };
    await login(STAFF);
    await call('POST', '/rest/v1/rpc/record_attendance', { p_event_type: 'CHECK_IN', p_latitude: 14.1, p_longitude: 100.6, p_accuracy: 12, p_work_type: 'OFFICE', p_idempotency_key: 'only-g01' });
    await login(STAFF, 'VIP-SECONDCODE02');
    expect(getSession()!.grant.id).toBe('G02');
    expect(loadState('G02').t.attendance_events.some((e) => e.idempotency_key === 'only-g01')).toBe(false);
    expect((await call('GET', '/rest/v1/attendance_events?select=*')).body.some((e: any) => e.idempotency_key === 'only-g01')).toBe(false);
  });
});

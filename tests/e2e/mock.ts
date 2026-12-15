// Mock ของ Supabase HTTP API สำหรับ E2E (ทดสอบพฤติกรรมหน้าจอ) — ตรรกะ Backend ทดสอบจริงใน tests/integration
import type { Page, Route } from '@playwright/test';
import { makeHandler, makeKioskHandler } from '../../supabase/functions/device-auth/handler.ts';
import { consumePass, memoryStore, type MemState } from '../support/deviceAuth.ts';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const fakeJwt = (sub: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, role: 'authenticated', aal: 'aal1', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

export const USERS: Record<string, { id: string; password: string; roles: string[]; first: string; status?: string }> = {
  'staff1@demo.pksa.invalid': { id: '00000000-0000-4000-a000-000000000004', password: 'Demo-Pass-2026', roles: ['EMPLOYEE'], first: 'สมชาย' },
  'director@demo.pksa.invalid': { id: '00000000-0000-4000-a000-000000000002', password: 'Demo-Pass-2026', roles: ['EMPLOYEE', 'DIRECTOR'], first: 'ผู้อำนวยการ' },
  'admin@demo.pksa.invalid': { id: '00000000-0000-4000-a000-000000000008', password: 'Demo-Pass-2026', roles: ['EMPLOYEE', 'SYSTEM_ADMIN'], first: 'ผู้ดูแล' },
  'staff2@demo.pksa.invalid': { id: '00000000-0000-4000-a000-000000000005', password: 'Demo-Pass-2026', roles: ['EMPLOYEE'], first: 'สมหญิง' },
  'hr@demo.pksa.invalid': { id: '00000000-0000-4000-a000-000000000003', password: 'Demo-Pass-2026', roles: ['EMPLOYEE', 'HR_OFFICER'], first: 'เจ้าหน้าที่' },
  'suspended@demo.pksa.invalid': { id: '00000000-0000-4000-a000-000000000006', password: 'Demo-Pass-2026', roles: ['EMPLOYEE'], first: 'มานะ', status: 'SUSPENDED' },
};

export const DEVICE_ORIGIN = 'http://localhost:4173';

export interface MockState {
  user?: (typeof USERS)[string] & { email: string };
  today: any[];
  recordHandler?: (body: any, route: Route) => Promise<void> | void;
  officeSetup?: { confirmed: boolean; pending: number; boundary: boolean };
  recordCalls: any[];
  inviteCalls: any[];
  profiles?: any[];
  leaves: any[];
  requests: any[];
  groups?: any[];
  profileCalls: any[];
  privacyAck: boolean;
  /** จำลอง Production ก่อน deploy เครื่องกลาง: device-auth ไม่มีฟิลด์เครื่องกลาง และไม่มีฟังก์ชัน kiosk */
  legacyDeviceAuth?: boolean;
  /** สถานะ device-auth ร่วมกันระหว่างหลายเบราว์เซอร์/หลายเครื่องในการทดสอบเดียว (handler จริง + ที่เก็บในหน่วยความจำ) */
  device?: MemState;
  /** โมดูล OT (คำสั่ง 037/2569) — ไม่กำหนด = จำลอง Production ที่ยังไม่ติดตั้ง (ตาราง ot_* ไม่มี → PGRST205) */
  ot?: OtMock;
}

export interface OtMock {
  settings: any | null; orders: any[]; slots: any[]; members: any[]; records: any[]; daily: any[];
  posts: Record<string, any[]>; patches: Record<string, any[]>;
}
export const otMock = (o: Partial<OtMock> = {}): OtMock => ({ settings: null, orders: [], slots: [], members: [], records: [], daily: [], posts: {}, patches: {}, ...o });

export function eventFor(body: any, over: Record<string, any> = {}) {
  const ts = new Date().toISOString();
  return {
    id: 'e1', reference_no: 'PKSA-20261207-000123', event_type: body.p_event_type, source: 'DEVICE_GPS', server_timestamp: ts, effective_time: ts,
    work_date: '2026-12-07', latitude: body.p_latitude, longitude: body.p_longitude, accuracy_meters: body.p_accuracy, distance_from_office: 12.3,
    location_status: 'OFFICE', work_type: body.p_work_type, work_detail: body.p_work_detail, approval_status: 'NOT_REQUIRED', attendance_flags: [],
    boundary_version: 'geoBoundaries-gbOpen-THA-ADM1-2023-12-12', office_config_version: 'DEMO-HQ@v1', ...over,
  };
}

export async function installMock(page: Page, opts: Partial<MockState> = {}) {
  const st: MockState = { today: [], recordCalls: [], inviteCalls: [], leaves: [], requests: [], profileCalls: [], privacyAck: true, ...opts };
  await page.route('https://*.tile.openstreetmap.org/**', (r) => r.abort());
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await page.route('https://e2e-mock.supabase.co/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const p = url.pathname;
    if (p === '/auth/v1/token') {
      const body = req.postDataJSON();
      const u = USERS[body.email];
      if (!u || u.password !== body.password) return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      st.user = { ...u, email: body.email };
      const user = { id: u.id, aud: 'authenticated', role: 'authenticated', email: body.email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
      return json(200, { access_token: fakeJwt(u.id), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user });
    }
    if (p === '/auth/v1/user') return st.user ? json(200, { id: st.user.id, email: st.user.email, aud: 'authenticated', role: 'authenticated' }) : json(401, {});
    if (p === '/auth/v1/logout') { st.user = undefined; return route.fulfill({ status: 204 }); }
    if (p === '/auth/v1/factors' || p.startsWith('/auth/v1/factors')) return json(200, { totp: [], all: [] });
    if (p === '/rest/v1/rpc/get_my_status') {
      const u = st.user!;
      // v1.0.1: บัญชีไม่ ACTIVE ได้รับเฉพาะรหัสสถานะ (ไม่มีข้อมูลอื่น)
      if (u.status && u.status !== 'ACTIVE') {
        return json(200, { ok: false, code: 'ACCOUNT_INACTIVE', account_status: u.status, message: 'บัญชีของท่านถูกระงับหรือปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ' });
      }
      return json(200, {
        office_setup: st.officeSetup ?? { confirmed: true, pending: 0, boundary: true }, is_backup_approver: false,
        ok: true, server_time: new Date().toISOString(), work_date: '2026-12-07',
        profile: { id: u.id, employee_code: 'D-001', first_name: u.first, last_name: 'ทดสอบ', position: 'ผู้ตรวจสอบ (สมมติ)', status: u.status ?? 'ACTIVE', work_group: 'กลุ่มตรวจสอบที่ 1 (สมมติ)' },
        organization: { id: 'o1', name_th: 'สำนักงานสาธิต PK-SA (ข้อมูลสมมติ)', is_demo: true, timezone: 'Asia/Bangkok' },
        roles: u.roles, settings: { accuracy_threshold_m: 100, max_position_age_s: 120, work_start: '08:30:00', work_end: '16:30:00', grace_minutes: 0,
          privacy_notice_version: '1.0.0-draft', reverse_geocoding_enabled: false, require_mfa_for_privileged: false, calendar_note: 'ค่าเริ่มต้น' },
        privacy_acknowledged: st.privacyAck, is_working_day: true, holiday: null, today: st.today, summary: null, can_approve: u.roles.includes('DIRECTOR'),
      });
    }
    if (p === '/rest/v1/rpc/get_map_layers') return json(200, { ok: true, province: null, offices: [] });
    if (p === '/rest/v1/rpc/acknowledge_privacy_notice') { st.privacyAck = true; return json(200, { ok: true }); }
    if (p === '/rest/v1/rpc/record_attendance') {
      const body = req.postDataJSON();
      st.recordCalls.push(body);
      if (st.recordHandler) return st.recordHandler(body, route);
      if (st.device) { // จำลอง Trigger device_guard.require_device_pass
        const org = st.device.profiles[0]?.organization_id ?? '';
        const mode = st.device.mode[org] ?? 'OFF';
        if (mode !== 'OFF' && !consumePass(st.device, st.user!.id, body.p_event_type)) {
          if (mode === 'ENFORCE') return json(403, { code: '42501', message: 'DEVICE_NOT_VERIFIED: ต้องยืนยันอุปกรณ์ที่ลงทะเบียนไว้ก่อนลงเวลา', details: null, hint: null });
          st.device.events.push({ organization_id: org, user_id: st.user!.id, event_type: 'NO_DEVICE_PASS', result: 'INFO' });
        }
      }
      const ev = eventFor(body);
      st.today = [...st.today, ev];
      return json(200, { ok: true, code: 'RECORDED', message: 'บันทึกเวลาเรียบร้อย', event: ev });
    }
    if (p === '/rest/v1/rpc/get_dashboard') {
      if (!st.user?.roles.includes('DIRECTOR')) return json(200, { ok: false, code: 'NOT_AUTHORIZED', message: 'ไม่มีสิทธิ์ดู Dashboard' });
      const row = (id: string, first: string, extra: Record<string, unknown>) => ({ id, first_name: first, last_name: 'สาธิต', employee_code: id.toUpperCase(),
        position: 'ผู้ตรวจสอบ (สมมติ)', group_name: 'กลุ่มตรวจสอบที่ 1 (สมมติ)', check_in_at: null, check_out_at: null, work_type: null,
        location_status_in: null, location_status_out: null, approval_status: null, attendance_status: 'NOT_CHECKED_IN', pending_items: 0, ...extra });
      const rows = [
        row('d-001', 'สมชาย', { check_in_event_id: 'ev-1', check_in_at: '2026-12-07T01:20:00Z', work_type: 'OFFICE', location_status_in: 'OFFICE', approval_status: 'NOT_REQUIRED', attendance_status: 'ON_TIME' }),
        row('d-002', 'สมหญิง', { check_in_at: '2026-12-07T01:45:00Z', work_type: 'OFFICE', location_status_in: 'OFFICE', approval_status: 'NOT_REQUIRED', attendance_status: 'LATE' }),
        row('d-003', 'มานะ', { check_in_event_id: 'ev-missing', check_in_at: '2026-12-07T01:10:00Z', work_type: 'AUDIT_FIELD', location_status_in: 'OUTSIDE_PROVINCE', approval_status: 'PENDING', attendance_status: 'PENDING_REVIEW', pending_items: 1 }),
        row('d-004', 'มานี', { attendance_status: 'ON_LEAVE' }),
        row('d-005', 'ปิติ', {}),
      ];
      return json(200, { ok: true, date: '2026-12-07', is_working_day: true, rows, counts: { total: 5, checked_in: 3, not_checked_in: 1, late: 1, early_leave: 0,
        at_office: 2, inside_province: 0, outside_province: 1, on_leave: 1, offsite: 1, official_duty: 0, pending_approval: 1, pending_today: 1, pending_total: 4,
        not_approved: 0, location_unverified: 0 } });
    }
    if (p === '/rest/v1/rpc/get_event_location') {
      const id = req.postDataJSON().p_event_id;
      if (id !== 'ev-1') return json(200, { ok: false, code: 'NOT_FOUND' });
      return json(200, { ok: true, event: { id, reference_no: 'PKSA-20261207-000001', event_type: 'CHECK_IN', user_name: 'สมชาย สาธิต', server_timestamp: '2026-12-07T01:20:00Z',
        effective_time: '2026-12-07T01:20:00Z', latitude: 14.8906, longitude: 100.4024, accuracy_meters: 15, distance_from_office: 12.3, location_status: 'OFFICE',
        work_type: 'OFFICE', approval_status: 'NOT_REQUIRED', office: { name: 'สำนักงานสาธิต (สมมติ)', latitude: 14.8907, longitude: 100.4025, radius_m: 150 } } });
    }
    if (p === '/rest/v1/rpc/list_pending_approvals') return json(200, { events: [], corrections: [] });
    if (p === '/functions/v1/device-auth' && st.device) {
      const h = makeHandler({ env: (k) => (k === 'ALLOWED_ORIGIN' ? DEVICE_ORIGIN : undefined), verifyJwt: async () => st.user?.id ?? null, store: memoryStore(st.device) });
      const res = await h(new Request(req.url(), { method: req.method(), headers: { ...req.headers(), origin: req.headers().origin ?? DEVICE_ORIGIN }, body: req.method() === 'POST' ? req.postData() : undefined }));
      let text = await res.text();
      if (st.legacyDeviceAuth) {   // จำลอง device-auth รุ่นก่อนเครื่องกลาง (ยังไม่ deploy รุ่นใหม่)
        const j = JSON.parse(text) as Record<string, unknown>;
        for (const k of ['kiosk', 'kiosk_pin', 'this_kiosk', 'kiosks', 'kiosk_pins', 'kiosk_settings']) delete j[k];
        text = JSON.stringify(j);
      }
      return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body: text });
    }
    if (p === '/functions/v1/kiosk' && st.device && !st.legacyDeviceAuth) {
      const h = makeKioskHandler({ env: (k) => (k === 'ALLOWED_ORIGIN' ? DEVICE_ORIGIN : undefined), store: memoryStore(st.device) });
      const res = await h(new Request(req.url(), { method: req.method(), headers: { ...req.headers(), origin: req.headers().origin ?? DEVICE_ORIGIN }, body: req.method() === 'POST' ? req.postData() : undefined }));
      return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() });
    }
    if (p === '/functions/v1/admin-invite-user') {
      const body = req.postDataJSON();
      st.inviteCalls.push(body);
      if (String(body.email).startsWith('limit')) return json(429, { ok: false, message: 'email rate limit exceeded' });
      if (body.action === 'update_email') {
        const u = (st.profiles ?? []).find((x) => x.id === body.user_id);
        if (String(body.email).startsWith('taken')) return json(409, { ok: false, message: 'อีเมลนี้มีบัญชีอื่นใช้อยู่แล้ว' });
        if (u) u.email = String(body.email).toLowerCase();
        return json(200, { ok: true, message: `แก้อีเมลเป็น ${body.email} และส่งลิงก์ตั้งรหัสผ่านแล้ว` });
      }
      if (body.action === 'send_reset') return json(200, { ok: true, message: 'ส่งลิงก์ตั้งรหัสผ่านแล้ว' });
      return json(200, { ok: true, message: `ส่งคำเชิญถึง ${body.email} แล้ว` });
    }
    if (p === '/rest/v1/profiles' && st.profiles) return json(200, st.profiles);
    if (p === '/rest/v1/work_groups' && st.groups) return json(200, st.groups);
    if (p === '/rest/v1/rpc/admin_update_profile') {
      const body = req.postDataJSON(); st.profileCalls.push(body);
      if (body.p_work_group_id === 'g-off') return json(200, { ok: false, code: 'INVALID_INPUT', message: 'กลุ่มงานไม่ถูกต้อง' });
      return json(200, { ok: true });
    }
    if (p === '/rest/v1/leave_records') {
      const k = (r: any) => `${r.user_id}|${r.leave_type}|${r.start_date}|${r.end_date}`;
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        const rows = (Array.isArray(body) ? body : [body]).map((r: any, i: number) => ({ id: `lv${st.leaves.length + i + 1}`, source: 'MANUAL', ...r }));
        const keys = new Set(st.leaves.map(k));
        if (rows.some((r) => keys.has(k(r)))) return json(409, { code: '23505', message: 'duplicate key value violates unique constraint "leave_records_unique_period"' });
        st.leaves.push(...rows);
        return route.fulfill({ status: 201 });
      }
      if (req.method() === 'DELETE') { const id = url.searchParams.get('id')?.replace(/^eq\./, ''); st.leaves = st.leaves.filter((r) => r.id !== id); return route.fulfill({ status: 204 }); }
      const uid = url.searchParams.get('user_id')?.replace(/^eq\./, '');
      return json(200, uid ? st.leaves.filter((r) => r.user_id === uid) : st.leaves);
    }
    if (p === '/rest/v1/leave_requests') {
      const eq = (k: string) => { const v = url.searchParams.get(k); return v?.startsWith('eq.') ? v.slice(3) : undefined; };
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        st.requests.push({ id: `rq${st.requests.length + 1}`, user_id: st.user!.id, status: 'PENDING', decided_by: null, decided_at: null, decision_note: null, contact: null, created_at: new Date().toISOString(), ...body });
        return route.fulfill({ status: 201 });
      }
      if (req.method() === 'PATCH') {
        const body = req.postDataJSON();
        const hit = st.requests.filter((r) => r.id === eq('id') && (!eq('status') || r.status === eq('status')));
        hit.forEach((r) => Object.assign(r, body));
        return json(200, hit.map((r) => ({ id: r.id })));
      }
      let rows = st.requests;
      if (eq('user_id')) rows = rows.filter((r) => r.user_id === eq('user_id'));
      const neq = url.searchParams.get('user_id')?.startsWith('neq.') ? url.searchParams.get('user_id')!.slice(4) : null;
      if (neq) rows = rows.filter((r) => r.user_id !== neq);
      if (req.method() === 'HEAD') {
        const n = rows.filter((r) => !eq('status') || r.status === eq('status')).length;
        return route.fulfill({ status: 200, headers: { 'content-range': `*/${n}`, 'access-control-expose-headers': 'content-range' } });
      }
      return json(200, rows);
    }
    if (p.startsWith('/rest/v1/ot_')) {
      const table = p.slice('/rest/v1/'.length);
      if (!st.ot) return json(404, { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache`, details: null, hint: null });
      const ot = st.ot;
      const one = /vnd\.pgrst\.object/.test(req.headers().accept ?? '');
      const filt = (rows: any[]) => rows.filter((r) => [...url.searchParams.entries()].every(([k, v]) => {
        if (['select', 'order', 'limit'].includes(k)) return true;
        const [op, ...rest] = v.split('.'); const val = rest.join('.');
        if (op === 'eq') return String(r[k]) === val;
        if (op === 'neq') return String(r[k]) !== val;
        if (op === 'gte') return String(r[k]) >= val;
        if (op === 'lte') return String(r[k]) <= val;
        if (op === 'in') return val.replace(/[()]/g, '').split(',').includes(String(r[k]));
        return true;
      }));
      if (req.method() === 'GET') {
        const src: Record<string, any[]> = { ot_settings: ot.settings ? [ot.settings] : [], ot_orders: ot.orders, ot_slots: ot.slots, ot_members: ot.members, ot_records: ot.records, ot_daily_totals: ot.daily };
        const rows = filt(src[table] ?? []);
        return one ? (rows[0] ? json(200, rows[0]) : json(406, { code: 'PGRST116', message: 'no rows' })) : json(200, rows);
      }
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        const rows = Array.isArray(body) ? body : [body];
        (ot.posts[table] ??= []).push(...rows);
        if (table === 'ot_reviews' && rows.some((r) => r.decision === 'REJECTED' && !r.note))
          return json(400, { code: '23514', message: 'new row for relation "ot_reviews" violates check constraint "ot_reviews_reject_note"' });
        if (table === 'ot_events') {
          const r = rows[0]; const u = st.user!;
          if (!ot.settings?.enabled) return json(403, { code: '42501', message: 'OT_DISABLED: ระบบลงเวلา OT ปิดอยู่หรือสิ้นสุดระยะเวลาเปิดใช้แล้ว' });
          const slot = ot.slots.find((x) => x.id === r.slot_id)!; const order = ot.orders.find((o) => o.id === slot.order_id)!;
          const now = new Date().toISOString();
          if (r.event_type === 'START') ot.records.push({ organization_id: 'o1', order_id: order.id, order_title: order.title, order_ref: order.order_ref, order_status: 'ACTIVE',
            slot_id: slot.id, work_date: slot.work_date, slot_start: slot.start_at, slot_end: slot.end_at, user_id: u.id, employee_code: 'D-001', first_name: u.first, last_name: 'ทดสอบ',
            start_at: now, end_at: null, start_note: null, work_detail: null, start_location_status: 'OFFICE', end_location_status: null, flags: [], status: 'OPEN',
            decision: null, review_note: null, reviewed_by: null, reviewed_at: null, actual_minutes: null, within_minutes: null });
          else Object.assign(ot.records.find((x) => x.slot_id === r.slot_id && x.user_id === u.id), { end_at: now, work_detail: r.work_detail, end_location_status: 'OFFICE', status: 'SUBMITTED', actual_minutes: 0, within_minutes: 0 });
        }
        if (table === 'ot_reviews') for (const r of rows) Object.assign(ot.records.find((x) => x.slot_id === r.slot_id && x.user_id === r.user_id) ?? {}, { status: r.decision, review_note: r.note });
        if (table === 'ot_orders') {
          const o = { id: `ord${ot.orders.length + 1}`, status: 'ACTIVE', approved_by: st.user!.id, approved_at: new Date().toISOString(), cancel_reason: null, cancelled_at: null, ...rows[0] };
          ot.orders.unshift(o);
          return one ? json(201, o) : json(201, [o]);
        }
        if (table === 'ot_settings') ot.settings = { ...rows[0] };
        return route.fulfill({ status: 201 });
      }
      if (req.method() === 'PATCH') {
        const body = req.postDataJSON();
        (ot.patches[table] ??= []).push(body);
        if (table === 'ot_settings') ot.settings = { ...ot.settings, ...body };
        if (table === 'ot_orders') filt(ot.orders).forEach((o) => Object.assign(o, body));
        return route.fulfill({ status: 204 });
      }
    }
    if (p.startsWith('/rest/v1/')) return json(200, []);
    return json(404, {});
  });
  return st;
}

export async function login(page: Page, email = 'staff1@demo.pksa.invalid', password = 'Demo-Pass-2026') {
  await page.goto('./');
  await page.getByLabel('อีเมล').fill(email);
  await page.getByLabel('รหัสผ่าน').fill(password);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
}

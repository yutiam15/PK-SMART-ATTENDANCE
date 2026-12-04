// Mock ของ Supabase HTTP API สำหรับ E2E (ทดสอบพฤติกรรมหน้าจอ) — ตรรกะ Backend ทดสอบจริงใน tests/integration
import type { Page, Route } from '@playwright/test';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const fakeJwt = (sub: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, role: 'authenticated', aal: 'aal1', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

export const USERS: Record<string, { id: string; password: string; roles: string[]; first: string; status?: string }> = {
  'staff1@demo.pksa.invalid': { id: '00000000-0000-4000-a000-000000000004', password: 'Demo-Pass-2026', roles: ['EMPLOYEE'], first: 'สมชาย' },
  'director@demo.pksa.invalid': { id: '00000000-0000-4000-a000-000000000002', password: 'Demo-Pass-2026', roles: ['EMPLOYEE', 'DIRECTOR'], first: 'ผู้อำนวยการ' },
  'suspended@demo.pksa.invalid': { id: '00000000-0000-4000-a000-000000000006', password: 'Demo-Pass-2026', roles: ['EMPLOYEE'], first: 'มานะ', status: 'SUSPENDED' },
};

export interface MockState {
  user?: (typeof USERS)[string] & { email: string };
  today: any[];
  recordHandler?: (body: any, route: Route) => Promise<void> | void;
  recordCalls: any[];
  privacyAck: boolean;
}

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
  const st: MockState = { today: [], recordCalls: [], privacyAck: true, ...opts };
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
      return json(200, {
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
      const ev = eventFor(body);
      st.today = [...st.today, ev];
      return json(200, { ok: true, code: 'RECORDED', message: 'บันทึกเวลาเรียบร้อย', event: ev });
    }
    if (p === '/rest/v1/rpc/get_dashboard') return json(200, { ok: false, code: 'NOT_AUTHORIZED', message: 'ไม่มีสิทธิ์ดู Dashboard' });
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

/* eslint-disable @typescript-eslint/no-explicit-any -- Backend จำลองรับ/ส่ง JSON แบบไม่กำหนดชนิด (เฉพาะ build Sandbox ไม่อยู่ใน build ปกติ) */
// สภาพแวดล้อมทดสอบบนเครื่องจริง (คำสั่ง 040/2569 รอบตรวจรับ ข้อ 4) — "Sandbox"
// Backend จำลองทำงานในเบราว์เซอร์ทั้งหมด: ไม่ส่งข้อมูลออกนอกเครื่อง ไม่เชื่อม Supabase/Production ใด ๆ · ข้อมูลสมมติเท่านั้น
// ใช้เฉพาะ build ที่ VITE_APP_ENV=sandbox (ใน build ปกติโค้ดนี้ถูกตัดทิ้ง — ตรวจโดย scripts/check-sandbox-excluded.mjs)
// จำลองกติกาฝั่งฐานข้อมูลของคำสั่ง 040 แบบย่อ เพื่อทดสอบพฤติกรรมหน้าจอ/GPS/เครือข่ายบนโทรศัพท์จริง — ตรรกะฐานข้อมูลจริงทดสอบใน tests/integration

const KEY = 'pksa.sandbox.v1';
const ORG = '10000000-0000-4000-a000-000000000001';
export const SANDBOX_USERS: Record<string, { id: string; password: string; roles: string[]; first: string; last: string }> = {
  'staff@sandbox.pksa.invalid': { id: '00000000-0000-4000-a000-0000000000a1', password: 'Sandbox-2026', roles: ['EMPLOYEE'], first: 'ทดลอง', last: 'ผู้ปฏิบัติงาน' },
  'director@sandbox.pksa.invalid': { id: '00000000-0000-4000-a000-0000000000a2', password: 'Sandbox-2026', roles: ['EMPLOYEE', 'DIRECTOR'], first: 'ทดลอง', last: 'ผู้อำนวยการ' },
};

interface State {
  session: string | null;                 // อีเมลที่เข้าสู่ระบบ
  ack: Record<string, boolean>;
  events: any[]; reports: any[]; fallbacks: any[]; corrections: any[];
  log: { at: string; action: string; detail: Record<string, unknown> }[];
}
const empty = (): State => ({ session: null, ack: {}, events: [], reports: [], fallbacks: [], corrections: [], log: [] });
function load(): State { try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return empty(); } }
function save(s: State) { localStorage.setItem(KEY, JSON.stringify(s)); }

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const uid = () => (crypto.randomUUID?.() ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`);
const b64 = (o: object) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (sub: string) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub, role: 'authenticated', aal: 'aal1', exp: Math.floor(Date.now() / 1000) + 86400 })}.sandbox`;
const res = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const pgErr = (msg: string) => res(400, { code: 'P0001', message: msg, details: null, hint: null });
const nameOf = (id: string) => { const u = Object.values(SANDBOX_USERS).find((x) => x.id === id); return u ? `${u.first} ${u.last}` : id; };

/** บันทึกการทดสอบ (ไม่มีพิกัด ไม่มีข้อมูลบุคคลจริง) — ส่งออกเป็นหลักฐานได้ */
function audit(s: State, action: string, detail: Record<string, unknown>) {
  s.log.push({ at: new Date().toISOString(), action, detail });
  if (s.log.length > 500) s.log.splice(0, s.log.length - 500);
}

export function sandboxExport(build: string): string {
  const s = load();
  return JSON.stringify({
    kind: 'PKSA-040-SANDBOX-EVIDENCE', build, exported_at: new Date().toISOString(),
    user_agent: navigator.userAgent, standalone: matchMedia?.('(display-mode: standalone)').matches ?? false,
    note: 'ผลจาก Sandbox บนเครื่องจริง (Backend จำลองในเบราว์เซอร์) · ไม่มีพิกัด · ข้อมูลสมมติ',
    log: s.log,
    fallbacks: s.fallbacks.map(({ reason, evidence_note, work_detail, ...r }) => ({ ...r, reason_len: String(reason ?? '').length, has_evidence_note: Boolean(evidence_note), has_detail: Boolean(work_detail) })),
    events: s.events.map((e) => ({ event_type: e.event_type, source: e.source, server_timestamp: e.server_timestamp, accuracy_meters: e.accuracy_meters, location_status: e.location_status })),
  }, null, 2);
}
export function sandboxReset() { localStorage.removeItem(KEY); }

function myStatus(s: State, u: (typeof SANDBOX_USERS)[string]) {
  const t = today();
  const evs = s.events.filter((e) => e.user_id === u.id && e.work_date === t);
  const pending = s.fallbacks.some((f) => f.user_id === u.id && f.work_date === t && s.corrections.find((c) => c.id === f.correction_request_id)?.status === 'PENDING');
  const att = pending ? 'PENDING_REVIEW' : evs.some((e) => e.event_type === 'CHECK_IN') ? 'ON_TIME' : 'NOT_CHECKED_IN';
  return {
    ok: true, server_time: new Date().toISOString(), work_date: t,
    profile: { id: u.id, employee_code: u.roles.includes('DIRECTOR') ? 'SBX-DIR' : 'SBX-001', first_name: u.first, last_name: u.last, position: 'ตำแหน่งสมมติ', status: 'ACTIVE', work_group: 'กลุ่มทดสอบ (สมมติ)' },
    organization: { id: ORG, name_th: 'สภาพแวดล้อมทดสอบ PK-SA (Sandbox · ข้อมูลสมมติ)', is_demo: true, timezone: 'Asia/Bangkok' },
    roles: u.roles,
    settings: { accuracy_threshold_m: 100, max_position_age_s: 120, work_start: '08:30:00', work_end: '16:30:00', grace_minutes: 0,
      privacy_notice_version: '1.0.0-draft', reverse_geocoding_enabled: false, require_mfa_for_privileged: false, calendar_note: 'Sandbox' },
    privacy_acknowledged: Boolean(s.ack[u.id]), is_working_day: true, holiday: null, today: evs,
    summary: { attendance_status: att, work_type: evs[0]?.work_type ?? null }, can_approve: u.roles.includes('DIRECTOR'), is_backup_approver: false,
    office_setup: { confirmed: true, pending: 0, boundary: true },
  };
}

export async function sandboxFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  // จำลองเครือข่ายขาด: โหมดเครื่องบิน/ออฟไลน์ → ล้มเหมือนเรียกเซิร์ฟเวอร์จริงไม่ได้
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new TypeError('Failed to fetch (sandbox offline)');
  const req = new Request(input, init);
  const url = new URL(req.url);
  const p = url.pathname;
  const body = req.method === 'GET' || req.method === 'HEAD' ? null : await req.text().then((t) => (t ? JSON.parse(t) : {})).catch(() => ({}));
  const one = (req.headers.get('accept') ?? '').includes('vnd.pgrst.object');
  const eq = (k: string) => { const v = url.searchParams.get(k); return v?.startsWith('eq.') ? v.slice(3) : undefined; };
  const s = load();
  const u = s.session ? SANDBOX_USERS[s.session] : undefined;
  const done = (r: Response) => { save(s); return r; };

  if (p === '/auth/v1/token') {
    const x = SANDBOX_USERS[String(body?.email ?? '').toLowerCase()];
    if (!x || x.password !== body?.password) return res(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    s.session = String(body.email).toLowerCase(); audit(s, 'LOGIN', { role: x.roles.at(-1) });
    const user = { id: x.id, aud: 'authenticated', role: 'authenticated', email: s.session, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
    return done(res(200, { access_token: jwt(x.id), token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: `sbx-${x.id}`, user }));
  }
  if (p === '/auth/v1/user') return u ? res(200, { id: u.id, email: s.session, aud: 'authenticated', role: 'authenticated' }) : res(401, {});
  if (p === '/auth/v1/logout') { s.session = null; return done(new Response(null, { status: 204 })); }
  if (p.startsWith('/auth/v1/factors')) return res(200, { totp: [], all: [] });
  if (p.startsWith('/auth/v1/')) return res(200, {});
  if (!u) return res(401, { code: 'PGRST301', message: 'JWT expired' });

  if (p.startsWith('/functions/v1/')) return res(200, { ok: true, mode: 'OFF', devices: [] });   // Device Binding ปิดใน Sandbox
  if (p === '/rest/v1/rpc/get_my_status') return res(200, myStatus(s, u));
  if (p === '/rest/v1/rpc/get_map_layers') return res(200, { ok: true, province: null, offices: [] });
  if (p === '/rest/v1/rpc/acknowledge_privacy_notice') { s.ack[u.id] = true; return done(res(200, { ok: true })); }
  if (p === '/rest/v1/rpc/record_attendance') {
    if (s.events.some((e) => e.idempotency_key === body.p_idempotency_key)) return res(200, { ok: true, code: 'REPLAYED', event: s.events.find((e) => e.idempotency_key === body.p_idempotency_key) });
    if (body.p_accuracy > 100) return res(200, { ok: false, code: 'ACCURACY_TOO_LOW', message: `พิกัดยังไม่แม่นยำพอ (±${Math.round(body.p_accuracy)} ม.)` });
    const ts = new Date().toISOString();
    const ev = { id: uid(), reference_no: `SBX-${ts.slice(0, 10).replace(/-/g, '')}-${String(s.events.length + 1).padStart(6, '0')}`, user_id: u.id, event_type: body.p_event_type, source: 'DEVICE_GPS',
      server_timestamp: ts, effective_time: ts, work_date: today(), latitude: null, longitude: null, /* ไม่เก็บพิกัดจริงของผู้ทดสอบแม้ในเครื่อง */ accuracy_meters: body.p_accuracy, distance_from_office: null,
      location_status: 'LOCATION_UNCERTAIN', work_type: body.p_work_type, work_detail: body.p_work_detail, approval_status: 'NOT_REQUIRED', attendance_flags: ['OFFICE_NOT_CONFIGURED'],
      boundary_version: null, office_config_version: 'SANDBOX', idempotency_key: body.p_idempotency_key };
    s.events.push(ev); audit(s, 'GPS_RECORDED', { event_type: ev.event_type, accuracy_m: Math.round(body.p_accuracy) });
    return done(res(200, { ok: true, code: 'RECORDED', message: 'บันทึกเวลาเรียบร้อย (Sandbox)', event: ev }));
  }
  if (p === '/rest/v1/gps_failure_reports' && req.method === 'POST') {
    const hour = s.reports.filter((r) => r.user_id === u.id && Date.now() - Date.parse(r.reported_at) < 3600e3).length;
    if (hour >= 20) return pgErr('GPS_RATE_LIMITED: บันทึกเหตุขัดข้องถี่เกินไป กรุณารอสักครู่');
    s.reports.push({ ...body, user_id: u.id, work_date: today(), reported_at: new Date().toISOString() });
    audit(s, 'GPS_FAILURE_REPORTED', { event_type: body.event_type, error_code: body.error_code, platform: body.platform, is_pwa: body.is_pwa, permission_state: body.permission_state, attempts: body.attempts, best_accuracy_m: body.best_accuracy_m });
    return done(new Response(null, { status: 201 }));
  }
  if (p === '/rest/v1/gps_fallback_requests') {
    const out = (rows: any[]) => rows.map((r) => ({ ...r, correction_requests: { status: s.corrections.find((c) => c.id === r.correction_request_id)?.status ?? 'PENDING' } }));
    if (req.method === 'POST') {
      if (s.fallbacks.some((r) => r.user_id === u.id && r.idempotency_key === body.idempotency_key)) { audit(s, 'GPS_FALLBACK_REPLAY', {}); save(s); return pgErr('GPS_FALLBACK_REPLAY: คำขอนี้ส่งถึงระบบแล้ว'); }
      const now = Date.now(), t = today();
      if (s.fallbacks.filter((r) => r.user_id === u.id && now - Date.parse(r.submitted_at) < 86400e3).length >= 4) return pgErr('GPS_RATE_LIMITED: ยื่นคำขอลงเวลาสำรองถี่เกินไป กรุณาติดต่อผู้บังคับบัญชา');
      if (s.events.some((e) => e.user_id === u.id && e.work_date === t && e.event_type === body.event_type)) return pgErr('GPS_ALREADY_RECORDED: มีการลงเวลารายการนี้แล้ว ไม่ต้องยื่นคำขอสำรอง');
      if (String(body.reason ?? '').trim().length < 10) return pgErr('GPS_REASON_REQUIRED: กรุณาระบุเหตุผลอย่างน้อย 10 ตัวอักษร');
      if (s.corrections.some((c) => c.user_id === u.id && c.work_date === t && c.requested_event_type === body.event_type && c.status === 'PENDING')) return pgErr('GPS_DUPLICATE_PENDING: มีคำขอรายการนี้รอพิจารณาอยู่แล้ว');
      const rep = s.reports.filter((r) => r.user_id === u.id && r.event_type === body.event_type && r.work_date === t && now - Date.parse(r.reported_at) <= 1800e3)
        .map((r) => r.reported_at).sort()[0] ?? null;
      const flags = [...(rep ? [] : ['NO_PRIOR_GPS_FAILURE']), ...(s.fallbacks.filter((r) => r.user_id === u.id && now - Date.parse(r.submitted_at) < 30 * 86400e3).length >= 2 ? ['GPS_FALLBACK_FREQUENT'] : [])];
      const id = uid(), corr = uid(), submitted = new Date(now).toISOString();
      const row = { id, organization_id: ORG, user_id: u.id, work_date: t, ...body, failure_reported_at: rep, submitted_at: submitted, certified_basis: null, certified_time: null,
        certified_by: null, certified_at: null, certified_reason: null, certified_evidence: null, review_flags: flags, device_verified: null, correction_request_id: corr };
      s.fallbacks.push(row);
      s.corrections.push({ id: corr, user_id: u.id, user_name: nameOf(u.id), request_type: 'GPS_UNAVAILABLE', work_date: t, requested_event_type: body.event_type, requested_time: submitted,
        requested_work_type: body.work_type, requested_work_detail: body.work_detail, reason: body.reason, evidence_note: body.evidence_note, review_flags: [...flags, `GPS_${body.error_code}`],
        submitted_at: submitted, status: 'PENDING', original_data: null });
      audit(s, 'GPS_FALLBACK_SUBMITTED', { event_type: body.event_type, error_code: body.error_code, failure_reported_at: rep, submitted_at: submitted, flags });
      return done(res(201, one ? out([row])[0] : out([row])));
    }
    if (req.method === 'PATCH') {
      const g = s.fallbacks.find((r) => r.id === eq('id'));
      if (!g || g.user_id === u.id || !u.roles.includes('DIRECTOR')) return res(200, one ? null : []);
      if (s.corrections.find((c) => c.id === g.correction_request_id)?.status !== 'PENDING') return pgErr('GPS_NOT_PENDING: คำขอนี้พิจารณาแล้ว');
      if (!body.certified_basis) return pgErr('GPS_CERTIFY_REQUIRED: กรุณาเลือกเวลาที่รับรอง');
      if (String(body.certified_reason ?? '').trim().length < 10) return pgErr('GPS_CERTIFY_REASON_REQUIRED: กรุณาระบุเหตุผลการรับรองอย่างน้อย 10 ตัวอักษร');
      if (String(body.certified_evidence ?? '').trim().length < 5) return pgErr('GPS_CERTIFY_EVIDENCE_REQUIRED: กรุณาระบุหลักฐานที่ใช้ตรวจสอบ');
      const time = body.certified_basis === 'REPORTED' ? g.failure_reported_at : g.submitted_at;
      if (!time) return pgErr('GPS_NO_REPORTED_TIME: คำขอนี้ไม่มีบันทึกเวลารับแจ้งเหตุ เลือกได้เฉพาะเวลารับคำขอ');
      Object.assign(g, { certified_basis: body.certified_basis, certified_time: time, certified_by: u.id, certified_at: new Date().toISOString(),
        certified_reason: String(body.certified_reason).trim(), certified_evidence: String(body.certified_evidence).trim() });
      const c = s.corrections.find((x) => x.id === g.correction_request_id); if (c) c.requested_time = time;
      audit(s, 'GPS_FALLBACK_CERTIFIED', { basis: g.certified_basis, certified_time: time, failure_reported_at: g.failure_reported_at, submitted_at: g.submitted_at });
      return done(res(200, one ? out([g])[0] : out([g])));
    }
    let rows = s.fallbacks.filter((r) => r.user_id === u.id || u.roles.includes('DIRECTOR'));
    if (eq('idempotency_key')) rows = rows.filter((r) => r.idempotency_key === eq('idempotency_key'));
    if (eq('work_date')) rows = rows.filter((r) => r.work_date === eq('work_date'));
    return res(200, one ? (out(rows)[0] ?? null) : out(rows));
  }
  if (p === '/rest/v1/rpc/list_pending_approvals') {
    if (!u.roles.includes('DIRECTOR')) return res(200, { events: [], corrections: [] });
    return res(200, { events: [], corrections: s.corrections.filter((c) => c.status === 'PENDING' && c.user_id !== u.id) });
  }
  if (p === '/rest/v1/rpc/decide_correction_request') {
    const c = s.corrections.find((x) => x.id === body.p_id);
    if (!c || c.user_id === u.id || !u.roles.includes('DIRECTOR')) return res(200, { ok: false, code: 'NOT_AUTHORIZED', message: 'ไม่มีสิทธิ์พิจารณา' });
    if (c.status !== 'PENDING') return res(200, { ok: false, code: 'NOT_PENDING', message: 'พิจารณาแล้ว' });
    const g = s.fallbacks.find((x) => x.correction_request_id === c.id);
    if (body.p_decision === 'APPROVED' && g && !g.certified_time) return pgErr('GPS_NOT_CERTIFIED: ต้องเลือกเวลาปฏิบัติราชการที่รับรองก่อนอนุมัติคำขอลงเวลาสำรอง');
    if (body.p_decision === 'REJECTED' && String(body.p_reason ?? '').trim().length === 0) return res(200, { ok: false, code: 'REASON_REQUIRED', message: 'กรุณาระบุเหตุผล' });
    c.status = body.p_decision;
    let ref: string | undefined;
    if (c.status === 'APPROVED') {
      ref = `SBX-COR-${String(s.events.length + 1).padStart(6, '0')}`;
      s.events.push({ id: uid(), reference_no: ref, user_id: c.user_id, event_type: c.requested_event_type, source: 'CORRECTION', server_timestamp: new Date().toISOString(),
        effective_time: c.requested_time, work_date: c.work_date, latitude: null, longitude: null, accuracy_meters: null, distance_from_office: null, location_status: 'LOCATION_UNAVAILABLE',
        work_type: c.requested_work_type, work_detail: c.requested_work_detail ?? null, approval_status: 'APPROVED', attendance_flags: ['CORRECTED', 'REQ_GPS_UNAVAILABLE'], boundary_version: null, office_config_version: null });
    }
    audit(s, `CORRECTION_${c.status}`, { request_type: c.request_type, effective_time: c.status === 'APPROVED' ? c.requested_time : null });
    return done(res(200, { ok: true, reference_no: ref }));
  }
  if (p === '/rest/v1/rpc/cancel_correction_request') {
    const c = s.corrections.find((x) => x.id === body.p_id && x.user_id === u.id && x.status === 'PENDING');
    if (!c) return res(200, { ok: false, code: 'NOT_FOUND', message: 'ไม่พบคำขอ' });
    c.status = 'CANCELLED'; audit(s, 'CORRECTION_CANCELLED', {});
    return done(res(200, { ok: true }));
  }
  if (p === '/rest/v1/rpc/get_dashboard') {
    if (!u.roles.includes('DIRECTOR')) return res(200, { ok: false, code: 'NOT_AUTHORIZED', message: 'ไม่มีสิทธิ์ดู Dashboard' });
    const date = String(body?.p_date ?? today());
    const rows = Object.values(SANDBOX_USERS).map((x) => {
      const evs = s.events.filter((e) => e.user_id === x.id && e.work_date === date);
      const ci = evs.find((e) => e.event_type === 'CHECK_IN'), co = evs.find((e) => e.event_type === 'CHECK_OUT');
      const pend = s.corrections.filter((c) => c.user_id === x.id && c.work_date === date && c.status === 'PENDING').length;
      return { id: x.id, first_name: x.first, last_name: x.last, employee_code: x.roles.includes('DIRECTOR') ? 'SBX-DIR' : 'SBX-001', position: 'ตำแหน่งสมมติ', group_name: 'กลุ่มทดสอบ (สมมติ)',
        check_in_at: ci?.effective_time ?? null, check_out_at: co?.effective_time ?? null, work_type: ci?.work_type ?? null, location_status_in: ci?.location_status ?? null,
        location_status_out: co?.location_status ?? null, approval_status: pend ? 'PENDING' : ci ? 'NOT_REQUIRED' : null,
        attendance_status: pend ? 'PENDING_REVIEW' : ci ? 'ON_TIME' : 'NOT_CHECKED_IN', pending_items: pend };
    });
    const n = (f: (r: any) => boolean) => rows.filter(f).length;
    return res(200, { ok: true, date, is_working_day: true, rows, counts: { total: rows.length, checked_in: n((r) => Boolean(r.check_in_at)), not_checked_in: n((r) => r.attendance_status === 'NOT_CHECKED_IN'),
      late: 0, early_leave: 0, at_office: n((r) => r.location_status_in === 'OFFICE'), inside_province: 0, outside_province: 0, on_leave: 0, offsite: 0, official_duty: 0,
      pending_approval: n((r) => r.pending_items > 0), pending_today: n((r) => r.pending_items > 0), pending_total: s.corrections.filter((c) => c.status === 'PENDING').length, not_approved: 0,
      location_unverified: n((r) => r.location_status_in === 'LOCATION_UNCERTAIN' || r.location_status_in === 'LOCATION_UNAVAILABLE') } });
  }
  if (p === '/rest/v1/correction_requests') return res(200, s.corrections.filter((c) => c.user_id === u.id));
  if (p === '/rest/v1/attendance_events') return res(200, s.events.filter((e) => e.user_id === u.id && (!eq('work_date') || e.work_date === eq('work_date'))));
  if (p.startsWith('/rest/v1/rpc/')) return res(200, { ok: false, code: 'SANDBOX_UNSUPPORTED', message: 'เมนูนี้ไม่มีใน Sandbox (ทดสอบเฉพาะคำสั่ง 040)' });
  if (req.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': '*/0' } });
  return res(200, one ? null : []);
}

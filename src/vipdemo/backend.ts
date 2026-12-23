/* eslint-disable @typescript-eslint/no-explicit-any -- Backend จำลองรับ/ส่ง JSON แบบไม่กำหนดชนิด (เฉพาะ build VIP Demo ไม่อยู่ใน build ปกติ) */
// VIP Demo (คำสั่ง "VIP Demo Only") — พื้นที่ทดลองสำหรับผู้อำนวยการสำนักอื่น
// Backend จำลองทำงานในเบราว์เซอร์ทั้งหมด: ไม่เชื่อม Supabase/Production/ฐานข้อมูลจริงใด ๆ (CSP ของ build นี้ปิดปลายทางอื่นไว้ด้วย)
// ข้อมูลทั้งหมดเป็นข้อมูลสมมติที่สร้างขึ้นในเครื่องของผู้ทดลอง · แยกตามรหัสเชิญ (ผู้ทดลองแต่ละคนไม่เห็นข้อมูลของกันและกัน)
// จำลองการแยกข้อมูลตาม organization_id + กติกาสิทธิ์ (RLS) ไว้ในชั้นเดียว: policy() — ทุกตาราง/ทุก RPC ผ่านด่านนี้
// ใช้เฉพาะ build ที่ VITE_APP_ENV=vipdemo (build ปกติถูกตัดทิ้ง — ตรวจโดย scripts/check-sandbox-excluded.mjs)
import { checkGrant, fetchGrants, type Grant, type GrantFile } from './grants';

export const VIP_ORG = 'd0000000-0000-4000-a000-00000000000a';
export const OTHER_ORG = 'd0000000-0000-4000-a000-00000000000b';   // หน่วยงานจำลองอีกแห่ง: ใช้ทดสอบว่ามองไม่เห็นข้ามหน่วยงาน
export const DEMO_BANNER = 'ระบบทดลอง — ข้อมูลจำลอง ไม่ใช่ข้อมูลการปฏิบัติราชการจริง';
const ORG_NAME = `สำนักงานตัวอย่าง (${DEMO_BANNER})`;
const STATE_PREFIX = 'pksa.vipdemo.v1';
const SESSION_KEY = 'pksa.vipdemo.v1.session';
const RECHECK_MS = 5 * 60_000;
/** แจ้งหน้าจอเมื่อสิทธิ์ทดลองสิ้นสุดระหว่างใช้งาน → ออกจากระบบทันที */
export const REVOKED_EVENT = 'pksa-vipdemo-revoked';

/** บุคคลสมมติที่ผู้ทดลองใช้เข้าสู่ระบบ — ทั้งสองบัญชีต้องใช้รหัสเชิญที่ยังมีผลเป็นรหัสผ่าน */
export const VIP_PERSONAS: Record<string, { id: string; vipRole: 'VIP_DIRECTOR' | 'VIP_STAFF'; label: string }> = {
  'vip.director@demo.pksa.invalid': { id: 'd1000000-0000-4000-a000-000000000001', vipRole: 'VIP_DIRECTOR', label: 'ผู้อำนวยการ (ผู้ทดลอง VIP)' },
  'vip.staff@demo.pksa.invalid': { id: 'd1000000-0000-4000-a000-000000000002', vipRole: 'VIP_STAFF', label: 'บุคลากรตัวอย่าง (ลองฝั่งผู้ปฏิบัติงาน)' },
};
/** สิทธิ์ที่หน้าจอเห็นภายใน Demo เท่านั้น (ไม่มีความหมายนอก Demo · ไม่มี SYSTEM_ADMIN เด็ดขาด) */
const UI_ROLES: Record<string, string[]> = { VIP_DIRECTOR: ['EMPLOYEE', 'DIRECTOR', 'HR_OFFICER'], VIP_STAFF: ['EMPLOYEE'] };

type Row = Record<string, any>;
export interface DemoState {
  v: 1; grant_id: string; seeded_at: string; office_auto: boolean;
  ack: Record<string, boolean>;
  t: Record<string, Row[]>;          // ตาราง: organizations, work_groups, profiles, user_roles, attendance_events, correction_requests, leave_requests, leave_records, holidays, work_assignments, office_locations, audit_logs, director_removals
  seq: number;
}
interface Session { email: string; grant: Grant; checked_at: number }

// ---------- เวลา/ตัวช่วย ----------
const BKK = 'Asia/Bangkok';
export const bkkDate = (d: Date = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: BKK });
const at = (date: string, hm: string) => new Date(`${date}T${hm}:00+07:00`).toISOString();
const bkkHM = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: BKK, hour: '2-digit', minute: '2-digit', hour12: false });
const addDays = (date: string, n: number) => { const d = new Date(`${date}T12:00:00+07:00`); d.setUTCDate(d.getUTCDate() + n); return bkkDate(d); };
const isWeekend = (date: string) => { const w = new Date(`${date}T12:00:00+07:00`).getUTCDay(); return w === 0 || w === 6; };
const uid = () => (crypto.randomUUID?.() ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`);
const b64 = (o: object) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (sub: string) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub, role: 'authenticated', aal: 'aal1', exp: Math.floor(Date.now() / 1000) + 86400 })}.vipdemo`;
const res = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined || status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const pgErr = (status: number, code: string, message: string) => res(status, { code, message, details: null, hint: null });
const rlsErr = (table: string) => pgErr(403, '42501', `new row violates row-level security policy for table "${table}"`);
/** หาระยะทาง (เมตร) */
function dist(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** ตัวเลขสุ่มแบบกำหนดได้ (ข้อมูลตัวอย่างเหมือนเดิมทุกครั้งที่สร้าง) */
function rng(seed: string) { let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; }

// ---------- ข้อมูลสมมติ ----------
const OFFICE_DEFAULT = { lat: 13.0, lng: 101.0 };   // พิกัดสมมติ (ไม่ใช่ที่ตั้งหน่วยงานจริงใด) · ย้ายไปตำแหน่งผู้ทดลองเมื่อลงเวลาครั้งแรก
const STAFF: [string, string, string, number][] = [
  ['DEMO-001', 'กานดา', 'กลุ่มงานตัวอย่าง 1', 0], ['DEMO-002', 'ชยพล', 'กลุ่มงานตัวอย่าง 1', 1], ['DEMO-003', 'ดวงพร', 'กลุ่มงานตัวอย่าง 1', 2],
  ['DEMO-004', 'ธีรวัฒน์', 'กลุ่มงานตัวอย่าง 2', 3], ['DEMO-005', 'นันทนา', 'กลุ่มงานตัวอย่าง 2', 4], ['DEMO-006', 'ปฐมพงศ์', 'กลุ่มงานตัวอย่าง 2', 5],
  ['DEMO-007', 'พรรณี', 'กลุ่มงานตัวอย่าง 3', 6], ['DEMO-008', 'วรเชษฐ์', 'กลุ่มงานตัวอย่าง 3', 7],
];

export function seed(grantId: string, today: string = bkkDate()): DemoState {
  const r = rng(`${grantId}|${today}`);
  const t: Record<string, Row[]> = {
    organizations: [
      { id: VIP_ORG, name_th: ORG_NAME, is_demo: true, timezone: BKK },
      { id: OTHER_ORG, name_th: 'หน่วยงานจำลองอื่น (ทดสอบการแยกข้อมูล)', is_demo: true, timezone: BKK },
    ],
    work_groups: [], profiles: [], user_roles: [], attendance_events: [], correction_requests: [], leave_requests: [], leave_records: [],
    holidays: [], work_assignments: [], office_locations: [], audit_logs: [], director_removals: [],
  };
  const groups: Record<string, string> = {};
  for (const g of ['กลุ่มงานตัวอย่าง 1', 'กลุ่มงานตัวอย่าง 2', 'กลุ่มงานตัวอย่าง 3']) { const id = uid(); groups[g] = id; t.work_groups.push({ id, organization_id: VIP_ORG, name: g, is_active: true }); }
  const og = uid(); t.work_groups.push({ id: og, organization_id: OTHER_ORG, name: 'กลุ่มของหน่วยงานอื่น', is_active: true });
  const prof = (id: string, org: string, code: string, first: string, last: string, group: string | null, position: string, email: string) =>
    ({ id, organization_id: org, employee_code: code, first_name: first, last_name: last, position, work_group_id: group, status: 'ACTIVE', email, removed_at: null, has_history: false });
  const dir = VIP_PERSONAS['vip.director@demo.pksa.invalid'], me = VIP_PERSONAS['vip.staff@demo.pksa.invalid'];
  t.profiles.push(prof(dir.id, VIP_ORG, 'DEMO-DIR', 'ผู้อำนวยการ', '(ผู้ทดลอง VIP)', null, 'ผู้อำนวยการสำนัก (สมมติ)', 'vip.director@demo.pksa.invalid'));
  t.profiles.push(prof(me.id, VIP_ORG, 'DEMO-000', 'บุคลากร', '(บัญชีทดลอง)', groups['กลุ่มงานตัวอย่าง 1'], 'ตำแหน่งสมมติ', 'vip.staff@demo.pksa.invalid'));
  t.user_roles.push(...UI_ROLES.VIP_DIRECTOR.map((role) => ({ user_id: dir.id, organization_id: VIP_ORG, role })), { user_id: me.id, organization_id: VIP_ORG, role: 'EMPLOYEE' });
  const staffIds: string[] = [];
  for (const [code, first, g, i] of STAFF) {
    const id = `d2000000-0000-4000-a000-${String(i + 1).padStart(12, '0')}`; staffIds.push(id);
    t.profiles.push(prof(id, VIP_ORG, code, first, 'ตัวอย่าง', groups[g], 'ตำแหน่งสมมติ', `${code.toLowerCase()}@demo.pksa.invalid`));
    t.user_roles.push({ user_id: id, organization_id: VIP_ORG, role: 'EMPLOYEE' });
  }
  // หน่วยงานอื่น (มีข้อมูลครบทุกตาราง เพื่อพิสูจน์ว่าผู้ทดลองมองไม่เห็น)
  for (let i = 0; i < 3; i++) {
    const id = `d3000000-0000-4000-a000-${String(i + 1).padStart(12, '0')}`;
    t.profiles.push(prof(id, OTHER_ORG, `OTH-00${i + 1}`, 'บุคคลหน่วยงานอื่น', `${i + 1}`, og, 'ตำแหน่งสมมติ', `oth${i + 1}@other.pksa.invalid`));
    t.user_roles.push({ user_id: id, organization_id: OTHER_ORG, role: i === 0 ? 'DIRECTOR' : 'EMPLOYEE' });
  }
  t.office_locations.push({ id: uid(), organization_id: VIP_ORG, office_code: 'DEMO-HQ', name: 'สำนักงานตัวอย่าง (พิกัดสมมติ)', latitude: OFFICE_DEFAULT.lat, longitude: OFFICE_DEFAULT.lng, radius_m: 150, version: 1, is_confirmed: true, removed_at: null, has_history: true });
  t.office_locations.push({ id: uid(), organization_id: VIP_ORG, office_code: 'DEMO-HQ', name: 'สำนักงานตัวอย่าง (พิกัดที่บันทึกผิด — ลองลบได้)', latitude: OFFICE_DEFAULT.lat + 0.01, longitude: OFFICE_DEFAULT.lng, radius_m: 150, version: 2, is_confirmed: true, removed_at: null, has_history: false });
  t.office_locations.push({ id: uid(), organization_id: OTHER_ORG, office_code: 'OTH-HQ', name: 'สำนักงานหน่วยงานอื่น (สมมติ)', latitude: 12.5, longitude: 100.5, radius_m: 150, version: 1, is_confirmed: true, removed_at: null, has_history: true });

  // ประวัติลงเวลา 20 วันทำการย้อนหลัง + วันนี้ (ถึงเวลาปัจจุบัน)
  const nowIso = new Date().toISOString();
  let ref = 1;
  const ev = (org: string, user: string, date: string, type: 'CHECK_IN' | 'CHECK_OUT', hm: string, o: Row = {}) => {
    const ts = at(date, hm);
    if (ts > nowIso) return;
    const off = { lat: OFFICE_DEFAULT.lat + (r() - 0.5) * 0.0008, lng: OFFICE_DEFAULT.lng + (r() - 0.5) * 0.0008 };
    t.attendance_events.push({ id: uid(), organization_id: org, user_id: user, reference_no: `DEMO-${date.replace(/-/g, '')}-${String(ref++).padStart(6, '0')}`,
      event_type: type, source: 'DEVICE_GPS', server_timestamp: ts, effective_time: ts, work_date: date, latitude: off.lat, longitude: off.lng,
      accuracy_meters: Math.round(8 + r() * 25), distance_from_office: Math.round(dist(off, OFFICE_DEFAULT)), location_status: 'OFFICE', work_type: 'OFFICE',
      work_detail: null, outside_reason: null, approval_status: 'NOT_REQUIRED', attendance_flags: [], approval_ref: null, ...o });
  };
  let d = today, n = 0;
  const days: string[] = [];
  while (n < 21) { if (!isWeekend(d)) { days.push(d); n++; } d = addDays(d, -1); }
  for (const day of days.reverse()) {
    staffIds.forEach((id, i) => {
      const x = r();
      if (x < 0.06) return;                                   // ไม่ได้ลงเวลา
      if (x < 0.12) { if (day !== today) t.leave_records.push({ id: uid(), organization_id: VIP_ORG, user_id: id, leave_type: 'SICK', start_date: day, end_date: day, days: 1, source: 'MANUAL', request_id: null, note: 'ข้อมูลสมมติ' }); return; }
      const mm = (a: number, b: number) => String(a + Math.floor(r() * (b - a + 1))).padStart(2, '0');
      const inHM = x < 0.25 ? `08:${mm(31, 55)}` : r() < 0.5 ? `07:${mm(30, 59)}` : `08:${mm(0, 29)}`;
      const field = x > 0.9;
      ev(VIP_ORG, id, day, 'CHECK_IN', inHM, field ? { location_status: 'INSIDE_PROVINCE', work_type: 'AUDIT_FIELD', work_detail: 'ตรวจสอบภาคสนาม (สมมติ)', distance_from_office: 4200 + i * 100 } : {});
      ev(VIP_ORG, id, day, 'CHECK_OUT', r() < 0.1 ? '16:05' : `16:${mm(31, 55)}`, field ? { location_status: 'INSIDE_PROVINCE', work_type: 'AUDIT_FIELD', distance_from_office: 4300 } : {});
    });
    t.profiles.filter((p) => p.organization_id === OTHER_ORG).forEach((p) => { ev(OTHER_ORG, p.id, day, 'CHECK_IN', '08:05'); ev(OTHER_ORG, p.id, day, 'CHECK_OUT', '16:40'); });
  }
  // รายการรอพิจารณา: ลงเวลานอกพื้นที่ 2 รายการ · คำขอแก้ไขเวลา 1 · ใบลา 2 · และของหน่วยงานอื่น (ต้องไม่ปรากฏ)
  const yday = days[days.length - 2] ?? today;
  ev(VIP_ORG, staffIds[3], yday, 'CHECK_IN', '08:20', { location_status: 'OUTSIDE_PROVINCE', work_type: 'OFFSITE', work_detail: 'ประชุมต่างจังหวัด (สมมติ)', outside_reason: 'ประชุมตามหนังสือเชิญ (สมมติ)', approval_status: 'PENDING', distance_from_office: 96000 });
  ev(VIP_ORG, staffIds[5], yday, 'CHECK_IN', '08:25', { location_status: 'LOCATION_UNCERTAIN', work_type: 'AUDIT_FIELD', work_detail: 'ตรวจสอบภาคสนาม (สมมติ)', approval_status: 'PENDING', attendance_flags: ['NEAR_PROVINCE_EDGE'], distance_from_office: 31000 });
  t.correction_requests.push({ id: uid(), organization_id: VIP_ORG, user_id: staffIds[1], request_type: 'FORGOT_CHECK_OUT', work_date: yday, requested_event_type: 'CHECK_OUT',
    requested_time: at(yday, '16:35'), requested_work_type: 'OFFICE', requested_work_detail: null, reason: 'ลืมลงเวลาออก (ข้อมูลสมมติ)', evidence_note: 'สมุดลงเวลา (สมมติ)',
    review_flags: [], submitted_at: at(today, '07:50') < nowIso ? at(today, '07:50') : nowIso, status: 'PENDING', original_data: null, decided_by: null, decided_at: null, decision_reason: null });
  t.correction_requests.push({ id: uid(), organization_id: OTHER_ORG, user_id: 'd3000000-0000-4000-a000-000000000002', request_type: 'FORGOT_CHECK_IN', work_date: yday, requested_event_type: 'CHECK_IN',
    requested_time: at(yday, '08:00'), requested_work_type: 'OFFICE', reason: 'คำขอของหน่วยงานอื่น (ต้องมองไม่เห็น)', review_flags: [], submitted_at: nowIso, status: 'PENDING', original_data: null });
  const lr = (org: string, user: string, start: string, end: string, type: string, reason: string) =>
    ({ id: uid(), organization_id: org, user_id: user, leave_type: type, start_date: start, end_date: end, days: 1, half_day: null, reason, contact: null, status: 'PENDING', decided_by: null, decided_at: null, decision_note: null, created_at: nowIso });
  t.leave_requests.push(lr(VIP_ORG, staffIds[4], addDays(today, 3), addDays(today, 3), 'PERSONAL', 'ธุระส่วนตัว (ข้อมูลสมมติ)'));
  t.leave_requests.push(lr(VIP_ORG, staffIds[6], addDays(today, 7), addDays(today, 7), 'VACATION', 'พักผ่อนประจำปี (ข้อมูลสมมติ)'));
  t.leave_requests.push(lr(OTHER_ORG, 'd3000000-0000-4000-a000-000000000003', addDays(today, 2), addDays(today, 2), 'SICK', 'ใบลาของหน่วยงานอื่น (ต้องมองไม่เห็น)'));
  t.audit_logs.push({ id: 1, organization_id: VIP_ORG, created_at: nowIso, actor_id: null, action: 'DEMO_SEEDED', entity_type: 'vip_demo', details: { note: 'สร้างข้อมูลจำลองสำหรับการทดลอง', grant: grantId } });
  t.audit_logs.push({ id: 2, organization_id: OTHER_ORG, created_at: nowIso, actor_id: null, action: 'OTHER_ORG_SECRET', entity_type: 'test', details: { note: 'บันทึกของหน่วยงานอื่น (ต้องมองไม่เห็น)' } });
  return { v: 1, grant_id: grantId, seeded_at: nowIso, office_auto: true, ack: {}, t, seq: 3 };
}

// ---------- ที่เก็บ (เบราว์เซอร์ของผู้ทดลองเท่านั้น · แยกตามรหัสเชิญ) ----------
const mem: Record<string, string> = {};
const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return mem[k] ?? null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { mem[k] = v; } },
  del(k: string) { try { localStorage.removeItem(k); } catch { delete mem[k]; } },
};
const stateKey = (grantId: string) => `${STATE_PREFIX}.${grantId}`;
export function loadState(grantId: string): DemoState {
  try { const s = JSON.parse(store.get(stateKey(grantId)) ?? 'null'); if (s?.v === 1 && s.grant_id === grantId) return s; } catch { /* สร้างใหม่ */ }
  const s = seed(grantId); saveState(s); return s;
}
export function saveState(s: DemoState) { store.set(stateKey(s.grant_id), JSON.stringify(s)); }
export function resetDemo() { const se = getSession(); if (se) store.del(stateKey(se.grant.id)); }
export function getSession(): Session | null { try { return JSON.parse(store.get(SESSION_KEY) ?? 'null'); } catch { return null; } }
function setSession(s: Session | null) { if (s) store.set(SESSION_KEY, JSON.stringify(s)); else store.del(SESSION_KEY); }

let grantSource: () => Promise<GrantFile | null> = () => fetchGrants(import.meta.env.BASE_URL ?? '/');
/** สำหรับการทดสอบหน่วย: ใช้ไฟล์สิทธิ์ที่กำหนดเอง */
export function setGrantSource(f: () => Promise<GrantFile | null>) { grantSource = f; }

// ---------- บันทึกตรวจสอบ (Audit Log ของ Demo) ----------
function audit(s: DemoState, actor: string | null, action: string, entity: string, details: Row) {
  s.t.audit_logs.push({ id: s.seq++, organization_id: VIP_ORG, created_at: new Date().toISOString(), actor_id: actor, action, entity_type: entity, details });
  const mine = s.t.audit_logs.filter((a) => a.organization_id === VIP_ORG);
  if (mine.length > 400) s.t.audit_logs = s.t.audit_logs.filter((a) => a.organization_id !== VIP_ORG || a.id > mine[mine.length - 400].id);
}

// ---------- กติกาสิทธิ์ (จำลอง RLS) ----------
export interface Ctx { uid: string; org: string; vipRole: 'VIP_DIRECTOR' | 'VIP_STAFF' }
const isDir = (c: Ctx) => c.vipRole === 'VIP_DIRECTOR';
const OWN_ONLY = new Set(['attendance_events', 'correction_requests', 'leave_requests', 'leave_records']);
/** แถวที่ผู้ใช้มองเห็น: ต้องอยู่หน่วยงานเดียวกันเสมอ · ผู้ปฏิบัติงานเห็นเฉพาะของตนในตารางรายบุคคล */
export function canSee(table: string, row: Row, c: Ctx): boolean {
  const org = table === 'organizations' ? row.id : row.organization_id;
  if (org !== c.org) return false;
  if (!isDir(c) && OWN_ONLY.has(table)) return row.user_id === c.uid;
  if (!isDir(c) && table === 'profiles') return row.id === c.uid;
  if (!isDir(c) && (table === 'audit_logs' || table === 'director_removals' || table === 'user_roles')) return table === 'user_roles' && row.user_id === c.uid;
  return true;
}
/** ตารางที่เขียนตรงได้ (ผ่าน REST) และเงื่อนไข · ที่เหลือปฏิเสธทั้งหมด (ต้องใช้ RPC ที่ตรวจสิทธิ์) */
type Op = 'INSERT' | 'UPDATE' | 'DELETE';
const NEVER_WRITE = new Set(['organizations', 'profiles', 'user_roles', 'system_settings', 'audit_logs', 'attendance_events', 'office_locations', 'correction_requests']);
export function canWrite(table: string, op: Op, row: Row, c: Ctx, patch?: Row): boolean {
  if (NEVER_WRITE.has(table)) return false;
  if (row.organization_id !== c.org) return false;
  if (patch && 'organization_id' in patch && patch.organization_id !== c.org) return false;
  switch (table) {
    case 'leave_requests':
      if (op === 'INSERT') return row.user_id === c.uid && row.status === 'PENDING';
      if (op === 'UPDATE') return row.status === 'PENDING' && (row.user_id === c.uid ? patch?.status === 'CANCELLED' && Object.keys(patch).length === 1 : isDir(c) && ['APPROVED', 'REJECTED'].includes(patch?.status) && patch?.decided_by === c.uid);
      return false;
    case 'leave_records': case 'holidays': case 'work_assignments': case 'work_groups': return isDir(c) && (op !== 'UPDATE' || table === 'work_groups');
    case 'director_removals': return op === 'INSERT' && isDir(c);
    default: return false;
  }
}

// ---------- ตัวกรองแบบ PostgREST ----------
function parseOr(expr: string): ((r: Row) => boolean) {
  const parts = expr.replace(/^\(|\)$/g, '').split(',');
  const fs = parts.map((p) => { const [k, op, ...v] = p.split('.'); return cond(k, op, v.join('.')); });
  return (r) => fs.some((f) => f(r));
}
function cond(k: string, op: string, val: string): (r: Row) => boolean {
  const s = (r: Row) => (r[k] === null || r[k] === undefined ? null : String(r[k]));
  switch (op) {
    case 'eq': return (r) => s(r) === val;
    case 'neq': return (r) => s(r) !== val;
    case 'gte': return (r) => s(r) !== null && s(r)! >= val;
    case 'lte': return (r) => s(r) !== null && s(r)! <= val;
    case 'gt': return (r) => s(r) !== null && s(r)! > val;
    case 'lt': return (r) => s(r) !== null && s(r)! < val;
    case 'in': { const set = new Set(val.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, ''))); return (r) => set.has(String(r[k])); }
    case 'is': return (r) => (val === 'null' ? r[k] == null : String(r[k]) === val);
    default: return () => true;
  }
}
function filterRows(rows: Row[], q: URLSearchParams): Row[] {
  let out = rows;
  for (const [k, v] of q.entries()) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
    if (k === 'or') { const f = parseOr(v); out = out.filter(f); continue; }
    const [op, ...rest] = v.split('.'); out = out.filter(cond(k, op, rest.join('.')));
  }
  const order = q.get('order');
  if (order) {
    const keys = order.split(',').map((o) => { const [k, dir] = o.split('.'); return { k, desc: dir === 'desc' }; });
    out = [...out].sort((a, b) => { for (const { k, desc } of keys) { const x = a[k] ?? '', y = b[k] ?? ''; if (x < y) return desc ? 1 : -1; if (x > y) return desc ? -1 : 1; } return 0; });
  }
  const lim = Number(q.get('limit')); if (lim > 0) out = out.slice(0, lim);
  return out;
}
const strip = (r: Row) => { const { has_history: _h, ...x } = r; return x; };

// ---------- สรุปรายวัน (จำลอง attendance_daily_summary) ----------
function summary(s: DemoState, user: string, date: string) {
  const evs = s.t.attendance_events.filter((e) => e.user_id === user && e.work_date === date && e.approval_status !== 'REJECTED');
  const ins = evs.filter((e) => e.event_type === 'CHECK_IN'), outs = evs.filter((e) => e.event_type === 'CHECK_OUT');
  const onLeave = s.t.leave_records.some((l) => l.user_id === user && date >= l.start_date && date <= l.end_date);
  const holiday = s.t.holidays.find((h) => h.organization_id === VIP_ORG && h.holiday_date === date);
  const working = !isWeekend(date) && !holiday;
  if (!ins.length) return { check_in_at: null, check_out_at: null, work_type: null, location_status_in: null, location_status_out: null, approval_status: null,
    attendance_status: onLeave ? 'ON_LEAVE' : working ? 'NOT_CHECKED_IN' : 'NON_WORKING_DAY', in_id: null, working, holiday_name: holiday?.name ?? null };
  const i = ins[0], o = outs[outs.length - 1];
  const pending = evs.some((e) => e.approval_status === 'PENDING');
  const late = bkkHM(i.effective_time) > '08:30', early = o ? bkkHM(o.effective_time) < '16:30' : false;
  const st = pending ? 'PENDING_REVIEW' : late && early ? 'LATE_AND_EARLY_LEAVE' : late ? 'LATE' : early ? 'EARLY_LEAVE' : 'ON_TIME';
  return { check_in_at: i.effective_time, check_out_at: o?.effective_time ?? null, work_type: i.work_type, location_status_in: i.location_status, location_status_out: o?.location_status ?? null,
    approval_status: pending ? 'PENDING' : 'NOT_REQUIRED', attendance_status: st, in_id: i.id, working, holiday_name: holiday?.name ?? null };
}
const people = (s: DemoState, c: Ctx) => s.t.profiles.filter((p) => p.organization_id === c.org && p.status !== 'DISABLED' && !p.removed_at);
const groupName = (s: DemoState, id: string | null) => s.t.work_groups.find((g) => g.id === id)?.name ?? null;
const fullName = (s: DemoState, id: string) => { const p = s.t.profiles.find((x) => x.id === id); return p ? `${p.first_name} ${p.last_name}` : '—'; };

function myStatus(s: DemoState, c: Ctx, se: Session) {
  const t = bkkDate();
  const p = s.t.profiles.find((x) => x.id === c.uid)!;
  const today = s.t.attendance_events.filter((e) => e.user_id === c.uid && e.work_date === t);
  const sm = summary(s, c.uid, t);
  return {
    ok: true, server_time: new Date().toISOString(), work_date: t,
    profile: { id: p.id, employee_code: p.employee_code, first_name: p.first_name, last_name: p.last_name, position: p.position, status: p.status, work_group: groupName(s, p.work_group_id) },
    organization: { id: VIP_ORG, name_th: ORG_NAME, is_demo: true, timezone: BKK },
    roles: UI_ROLES[c.vipRole],
    settings: { accuracy_threshold_m: 100, max_position_age_s: 120, work_start: '08:30:00', work_end: '16:30:00', grace_minutes: 0,
      privacy_notice_version: '1.0.0-draft', reverse_geocoding_enabled: false, require_mfa_for_privileged: false, calendar_note: 'ระบบทดลอง (ข้อมูลจำลอง)' },
    privacy_acknowledged: Boolean(s.ack[c.uid]), is_working_day: !isWeekend(t), holiday: null, today,
    summary: { attendance_status: sm.attendance_status, work_type: sm.work_type }, can_approve: isDir(c), is_backup_approver: false,
    office_setup: { confirmed: true, pending: 0, boundary: true },
    vip: { grant_id: se.grant.id, expires_at: se.grant.expires_at, role: c.vipRole },
  };
}

function dashboard(s: DemoState, c: Ctx, args: Row) {
  if (!isDir(c)) return { ok: false, code: 'NOT_AUTHORIZED', message: 'ไม่มีสิทธิ์ดู Dashboard' };
  const date = args.p_date ?? bkkDate();
  const rows = people(s, c).filter((p) => !args.p_work_group_id || p.work_group_id === args.p_work_group_id).map((p) => {
    const sm = summary(s, p.id, date);
    const pend = s.t.attendance_events.filter((e) => e.user_id === p.id && e.approval_status === 'PENDING').length + s.t.correction_requests.filter((x) => x.user_id === p.id && x.status === 'PENDING').length;
    return { id: p.id, first_name: p.first_name, last_name: p.last_name, employee_code: p.employee_code, position: p.position, group_name: groupName(s, p.work_group_id),
      check_in_event_id: sm.in_id, check_in_at: sm.check_in_at, check_out_at: sm.check_out_at, work_type: sm.work_type, location_status_in: sm.location_status_in,
      location_status_out: sm.location_status_out, approval_status: sm.approval_status, attendance_status: sm.attendance_status, pending_items: pend };
  });
  const cnt = (f: (r: Row) => boolean) => rows.filter(f).length;
  const pendingTotal = s.t.attendance_events.filter((e) => e.organization_id === c.org && e.approval_status === 'PENDING').length + s.t.correction_requests.filter((x) => x.organization_id === c.org && x.status === 'PENDING').length;
  return { ok: true, date, is_working_day: !isWeekend(date), rows, counts: {
    total: rows.length, checked_in: cnt((r) => !!r.check_in_at), not_checked_in: cnt((r) => r.attendance_status === 'NOT_CHECKED_IN'),
    late: cnt((r) => /LATE/.test(r.attendance_status)), early_leave: cnt((r) => /EARLY/.test(r.attendance_status)),
    at_office: cnt((r) => r.location_status_in === 'OFFICE'), inside_province: cnt((r) => r.location_status_in === 'INSIDE_PROVINCE'), outside_province: cnt((r) => r.location_status_in === 'OUTSIDE_PROVINCE'),
    on_leave: cnt((r) => r.attendance_status === 'ON_LEAVE'), offsite: cnt((r) => !!r.check_in_at && r.location_status_in !== 'OFFICE'), official_duty: cnt((r) => r.attendance_status === 'OFFICIAL_DUTY'),
    pending_approval: cnt((r) => r.approval_status === 'PENDING'), pending_today: cnt((r) => r.attendance_status === 'PENDING_REVIEW'), pending_total: pendingTotal,
    not_approved: 0, location_unverified: cnt((r) => r.location_status_in === 'LOCATION_UNCERTAIN') } };
}

function report(s: DemoState, c: Ctx, a: Row) {
  const kind = a.p_kind;
  if (!isDir(c) && !(kind === 'INDIVIDUAL' && a.p_user_id === c.uid)) return { ok: false, code: 'NOT_AUTHORIZED', message: 'ไม่มีสิทธิ์ดูรายงานนี้' };
  if (a.p_user_id && !s.t.profiles.some((p) => p.id === a.p_user_id && p.organization_id === c.org)) return { ok: false, code: 'NOT_FOUND', message: 'ไม่พบบุคลากร' };
  const from = a.p_from, to = a.p_to;
  if (!from || !to || to < from || (Date.parse(to) - Date.parse(from)) / 86400000 > 92) return { ok: false, code: 'INVALID_INPUT', message: 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 3 เดือน)' };
  const ppl = people(s, c).filter((p) => (!a.p_work_group_id || p.work_group_id === a.p_work_group_id) && (!a.p_user_id || p.id === a.p_user_id));
  const dates: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  let rows: Row[];
  if (['DAILY', 'INDIVIDUAL', 'MONTHLY', 'BY_GROUP'].includes(kind)) {
    const detail = ppl.flatMap((p) => dates.map((d) => { const sm = summary(s, p.id, d); return { employee_code: p.employee_code, full_name: `${p.first_name} ${p.last_name}`, group_name: groupName(s, p.work_group_id), work_date: d, working: sm.working,
      check_in_at: sm.check_in_at, check_out_at: sm.check_out_at, work_type: sm.work_type, location_status_in: sm.location_status_in, location_status_out: sm.location_status_out, approval_status: sm.approval_status, attendance_status: sm.attendance_status, holiday_name: sm.holiday_name, _id: p.id }; }));
    if (kind === 'DAILY' || kind === 'INDIVIDUAL') rows = detail.map(({ _id, ...r }) => r);
    else if (kind === 'MONTHLY') rows = ppl.map((p) => { const d = detail.filter((x) => x._id === p.id); const n = (f: (r: Row) => boolean) => d.filter(f).length;
      return { employee_code: p.employee_code, full_name: `${p.first_name} ${p.last_name}`, group_name: groupName(s, p.work_group_id), working_days: n((r) => r.working), checked_in_days: n((r) => !!r.check_in_at),
        late: n((r) => /LATE/.test(r.attendance_status)), early_leave: n((r) => /EARLY/.test(r.attendance_status)), on_leave: n((r) => r.attendance_status === 'ON_LEAVE'), official_duty: n((r) => r.attendance_status === 'OFFICIAL_DUTY'),
        pending_review: n((r) => r.attendance_status === 'PENDING_REVIEW'), not_checked_in: n((r) => r.attendance_status === 'NOT_CHECKED_IN') }; });
    else { const gs = [...new Set(detail.map((x) => x.group_name ?? '(ไม่ระบุกลุ่ม)'))]; rows = gs.map((g) => { const d = detail.filter((x) => (x.group_name ?? '(ไม่ระบุกลุ่ม)') === g); const n = (f: (r: Row) => boolean) => d.filter(f).length;
      return { group_name: g, people: new Set(d.map((x) => x._id)).size, person_days: n((r) => r.working), checked_in: n((r) => !!r.check_in_at), late: n((r) => /LATE/.test(r.attendance_status)),
        outside_office: n((r) => ['INSIDE_PROVINCE', 'OUTSIDE_PROVINCE'].includes(r.location_status_in)), outside_province: n((r) => r.location_status_in === 'OUTSIDE_PROVINCE'), on_leave: n((r) => r.attendance_status === 'ON_LEAVE'), not_checked_in: n((r) => r.attendance_status === 'NOT_CHECKED_IN') }; }); }
  } else if (['OUTSIDE_OFFICE', 'OUTSIDE_PROVINCE', 'ANOMALY'].includes(kind)) {
    const ids = new Set(ppl.map((p) => p.id));
    rows = s.t.attendance_events.filter((e) => e.organization_id === c.org && ids.has(e.user_id) && e.work_date >= from && e.work_date <= to && (kind === 'OUTSIDE_OFFICE' ? e.location_status !== 'OFFICE' : kind === 'OUTSIDE_PROVINCE' ? e.location_status === 'OUTSIDE_PROVINCE'
      : (e.attendance_flags ?? []).length > 0 || ['LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE'].includes(e.location_status) || ['PENDING', 'REJECTED'].includes(e.approval_status)))
      .sort((x, y) => x.server_timestamp.localeCompare(y.server_timestamp))
      .map((e) => { const p = s.t.profiles.find((x) => x.id === e.user_id)!; return { reference_no: e.reference_no, work_date: e.work_date, employee_code: p.employee_code, full_name: `${p.first_name} ${p.last_name}`, group_name: groupName(s, p.work_group_id),
        event_type: e.event_type, server_timestamp: e.server_timestamp, effective_time: e.effective_time, source: e.source, work_type: e.work_type, work_detail: e.work_detail, outside_reason: e.outside_reason, location_status: e.location_status,
        latitude: e.latitude, longitude: e.longitude, accuracy_meters: e.accuracy_meters, distance_from_office: e.distance_from_office, approval_status: e.approval_status, flags: e.attendance_flags }; });
  } else if (kind === 'CORRECTIONS') {
    const ids = new Set(ppl.map((p) => p.id));
    rows = s.t.correction_requests.filter((x) => x.organization_id === c.org && ids.has(x.user_id) && x.work_date >= from && x.work_date <= to).map((x) => { const p = s.t.profiles.find((y) => y.id === x.user_id)!; return {
      work_date: x.work_date, employee_code: p.employee_code, full_name: `${p.first_name} ${p.last_name}`, group_name: groupName(s, p.work_group_id), request_type: x.request_type, requested_event_type: x.requested_event_type,
      requested_time: x.requested_time, requested_work_type: x.requested_work_type, reason: x.reason, original_reference: null, status: x.status, submitted_at: x.submitted_at, decided_by: x.decided_by ? fullName(s, x.decided_by) : null, decided_at: x.decided_at, decision_reason: x.decision_reason }; });
  } else return { ok: false, code: 'INVALID_INPUT', message: 'ไม่รู้จักประเภทรายงาน' };
  return { ok: true, kind, organization: ORG_NAME, from, to, generated_at: new Date().toISOString(), rows };
}

const FORBIDDEN: Record<string, string> = {
  admin_set_role: 'VIP_FORBIDDEN: ผู้ทดลอง VIP เปลี่ยนสิทธิ์ผู้ใช้ไม่ได้ (ระบบทดลอง)',
  admin_update_settings: 'VIP_FORBIDDEN: ผู้ทดลอง VIP เปลี่ยนค่าระบบไม่ได้ (ระบบทดลอง)',
  admin_save_office: 'VIP_FORBIDDEN: ผู้ทดลอง VIP แก้ไขพิกัดสำนักงานไม่ได้ (ระบบทดลอง)',
  confirm_office: 'VIP_FORBIDDEN: ผู้ทดลอง VIP แก้ไขพิกัดสำนักงานไม่ได้ (ระบบทดลอง)',
  admin_update_profile: 'VIP_FORBIDDEN: ผู้ทดลอง VIP แก้ไขข้อมูลบุคลากรไม่ได้ ใช้เครื่องมือ "เพิ่มบุคลากรตัวอย่าง" ในแถบระบบทดลองแทน',
  admin_set_account_status: 'VIP_FORBIDDEN: ผู้ทดลอง VIP ระงับ/เปิดบัญชีไม่ได้ (ระบบทดลอง)',
};

async function rpcCall(fn: string, a: Row, s: DemoState, c: Ctx, se: Session): Promise<Response> {
  const ok = (b: unknown) => res(200, b);
  switch (fn) {
    case 'get_my_status': return ok(myStatus(s, c, se));
    case 'acknowledge_privacy_notice': s.ack[c.uid] = true; audit(s, c.uid, 'PRIVACY_ACK', 'profile', {}); return ok({ ok: true });
    case 'get_map_layers': return ok({ ok: true, province: null, offices: s.t.office_locations.filter((o) => canSee('office_locations', o, c) && !o.removed_at).map(strip) });
    case 'record_attendance': {
      const t = bkkDate(), type = a.p_event_type;
      if (!['CHECK_IN', 'CHECK_OUT'].includes(type) || !Number.isFinite(a.p_latitude) || !Number.isFinite(a.p_longitude)) return ok({ ok: false, code: 'INVALID_INPUT', message: 'ข้อมูลไม่ถูกต้อง' });
      const mine = s.t.attendance_events.filter((e) => e.user_id === c.uid && e.work_date === t);
      if (type === 'CHECK_OUT' && !mine.some((e) => e.event_type === 'CHECK_IN')) return ok({ ok: false, code: 'CHECK_IN_REQUIRED', message: 'กรุณาลงเวลาเข้าก่อน' });
      if (mine.some((e) => e.event_type === type && e.idempotency_key === a.p_idempotency_key)) return ok({ ok: true, code: 'DUPLICATE', message: 'บันทึกไว้แล้ว', event: mine.find((e) => e.idempotency_key === a.p_idempotency_key) });
      const here = { lat: a.p_latitude, lng: a.p_longitude };
      let office = s.t.office_locations.find((o) => o.organization_id === c.org && !o.removed_at && o.version === Math.min(...s.t.office_locations.filter((x) => x.organization_id === c.org && !x.removed_at).map((x) => x.version)));
      if (s.office_auto && office) { office.latitude = here.lat; office.longitude = here.lng; s.office_auto = false; audit(s, c.uid, 'DEMO_OFFICE_PLACED', 'office_locations', { note: 'ย้ายพิกัดสำนักงานสมมติมาที่ตำแหน่งแรกของผู้ทดลอง (เก็บในเครื่องนี้เท่านั้น)' }); }
      office ??= { latitude: OFFICE_DEFAULT.lat, longitude: OFFICE_DEFAULT.lng, radius_m: 150, office_code: 'DEMO-HQ', version: 1 };
      const d = dist(here, { lat: office.latitude, lng: office.longitude });
      const loc = d <= office.radius_m ? 'OFFICE' : d <= 40000 ? 'INSIDE_PROVINCE' : 'OUTSIDE_PROVINCE';
      const needs = loc !== 'OFFICE' && !['AUDIT_FIELD', 'OFFICIAL_DUTY'].includes(a.p_work_type) || loc === 'OUTSIDE_PROVINCE';
      if (loc !== 'OFFICE' && !a.p_outside_reason && !a.p_work_detail) return ok({ ok: false, code: 'OUTSIDE_REASON_REQUIRED', message: 'อยู่นอกสำนักงาน กรุณาระบุเหตุผล/สถานที่ปฏิบัติงาน' });
      const ts = new Date().toISOString();
      const e = { id: uid(), organization_id: c.org, user_id: c.uid, reference_no: `DEMO-${t.replace(/-/g, '')}-${String(s.seq++).padStart(6, '0')}`, event_type: type, source: 'DEVICE_GPS',
        server_timestamp: ts, effective_time: ts, work_date: t, latitude: a.p_latitude, longitude: a.p_longitude, accuracy_meters: a.p_accuracy, distance_from_office: Math.round(d),
        location_status: loc, work_type: a.p_work_type, work_detail: a.p_work_detail, outside_reason: a.p_outside_reason, approval_status: needs ? 'PENDING' : 'NOT_REQUIRED', attendance_flags: [],
        approval_ref: a.p_approval_ref, idempotency_key: a.p_idempotency_key, boundary_version: 'DEMO', office_config_version: `${office.office_code}@v${office.version}` };
      s.t.attendance_events.push(e);
      audit(s, c.uid, 'ATTENDANCE_RECORDED', 'attendance_events', { reference_no: e.reference_no, event_type: type, location_status: loc });
      return ok({ ok: true, code: 'RECORDED', message: needs ? 'บันทึกแล้ว — รอผู้อำนวยการพิจารณา (ข้อมูลจำลอง)' : 'บันทึกเวลาเรียบร้อย (ข้อมูลจำลอง)', event: e });
    }
    case 'get_dashboard': return ok(dashboard(s, c, a));
    case 'get_report': return ok(report(s, c, a));
    case 'log_report_export': audit(s, c.uid, 'REPORT_EXPORTED', 'report', { kind: a.p_kind, format: a.p_format, from: a.p_from, to: a.p_to }); return res(204);
    case 'get_event_location': {
      const e = s.t.attendance_events.find((x) => x.id === a.p_event_id);
      if (!e || !canSee('attendance_events', e, c)) return ok({ ok: false, code: 'NOT_FOUND' });
      const o = s.t.office_locations.find((x) => x.organization_id === c.org && !x.removed_at);
      audit(s, c.uid, 'LOCATION_VIEWED', 'attendance_events', { reference_no: e.reference_no });
      return ok({ ok: true, event: { ...e, user_name: fullName(s, e.user_id), office: o ? { name: o.name, latitude: o.latitude, longitude: o.longitude, radius_m: o.radius_m } : null } });
    }
    case 'list_pending_approvals': {
      if (!isDir(c)) return ok({ events: [], corrections: [] });
      return ok({
        events: s.t.attendance_events.filter((e) => canSee('attendance_events', e, c) && e.approval_status === 'PENDING' && e.user_id !== c.uid).map((e) => ({ ...e, user_name: fullName(s, e.user_id), target: null })),
        corrections: s.t.correction_requests.filter((x) => canSee('correction_requests', x, c) && x.status === 'PENDING' && x.user_id !== c.uid).map((x) => ({ ...x, user_name: fullName(s, x.user_id) })),
      });
    }
    case 'decide_attendance_event': case 'decide_correction_request': {
      if (!isDir(c)) return ok({ ok: false, code: 'NOT_AUTHORIZED', message: 'ไม่มีสิทธิ์อนุมัติ' });
      if (!['APPROVED', 'REJECTED'].includes(a.p_decision)) return ok({ ok: false, code: 'INVALID_INPUT', message: 'ผลการพิจารณาไม่ถูกต้อง' });
      if (a.p_decision === 'REJECTED' && String(a.p_reason ?? '').trim().length < 3) return ok({ ok: false, code: 'REASON_REQUIRED', message: 'กรุณาระบุเหตุผลเมื่อไม่อนุมัติ' });
      const tbl = fn === 'decide_attendance_event' ? 'attendance_events' : 'correction_requests';
      const row = s.t[tbl].find((x) => x.id === (a.p_event_id ?? a.p_id));
      if (!row || !canSee(tbl, row, c)) { audit(s, c.uid, 'DENIED_NOT_FOUND', tbl, { id: a.p_event_id ?? a.p_id }); return ok({ ok: false, code: 'NOT_FOUND', message: 'ไม่พบรายการ' }); }
      if (row.user_id === c.uid) return ok({ ok: false, code: 'SELF_APPROVAL', message: 'อนุมัติรายการของตนเองไม่ได้' });
      if ((tbl === 'attendance_events' ? row.approval_status : row.status) !== 'PENDING') return ok({ ok: false, code: 'ALREADY_DECIDED', message: 'รายการนี้พิจารณาแล้ว' });
      if (tbl === 'attendance_events') Object.assign(row, { approval_status: a.p_decision, decided_by: c.uid, decided_at: new Date().toISOString(), decision_reason: a.p_reason || null });
      else {
        Object.assign(row, { status: a.p_decision, decided_by: c.uid, decided_at: new Date().toISOString(), decision_reason: a.p_reason || null });
        if (a.p_decision === 'APPROVED') { const ts = row.requested_time; s.t.attendance_events.push({ id: uid(), organization_id: c.org, user_id: row.user_id, reference_no: `DEMO-${row.work_date.replace(/-/g, '')}-${String(s.seq++).padStart(6, '0')}`, event_type: row.requested_event_type, source: 'CORRECTION', server_timestamp: new Date().toISOString(), effective_time: ts, work_date: row.work_date, latitude: null, longitude: null, accuracy_meters: null, distance_from_office: null, location_status: 'LOCATION_UNAVAILABLE', work_type: row.requested_work_type, work_detail: row.requested_work_detail, outside_reason: null, approval_status: 'APPROVED', attendance_flags: [] }); }
      }
      audit(s, c.uid, a.p_decision === 'APPROVED' ? 'APPROVED' : 'REJECTED', tbl, { id: row.id, reason: a.p_reason || null });
      return ok({ ok: true, reference_no: row.reference_no ?? null, message: a.p_decision === 'APPROVED' ? 'อนุมัติแล้ว (ข้อมูลจำลอง)' : 'ไม่อนุมัติแล้ว (ข้อมูลจำลอง)' });
    }
    case 'submit_correction_request': {
      if (String(a.p_reason ?? '').trim().length < 5) return ok({ ok: false, code: 'REASON_REQUIRED', message: 'กรุณาระบุเหตุผลอย่างน้อย 5 ตัวอักษร' });
      if (a.p_work_date > bkkDate()) return ok({ ok: false, code: 'INVALID_DATE', message: 'ขอแก้ไขวันในอนาคตไม่ได้' });
      const x = { id: uid(), organization_id: c.org, user_id: c.uid, request_type: a.p_request_type, work_date: a.p_work_date, requested_event_type: a.p_requested_event_type, requested_time: a.p_requested_time,
        requested_work_type: a.p_requested_work_type, requested_work_detail: a.p_requested_work_detail, reason: a.p_reason, evidence_note: a.p_evidence_note, review_flags: [], submitted_at: new Date().toISOString(), status: 'PENDING', original_data: null, decided_by: null, decided_at: null, decision_reason: null };
      s.t.correction_requests.push(x); audit(s, c.uid, 'CORRECTION_SUBMITTED', 'correction_requests', { id: x.id });
      return ok({ ok: true, message: 'ส่งคำขอแล้ว — รอผู้อำนวยการพิจารณา (ข้อมูลจำลอง)', id: x.id });
    }
    case 'cancel_correction_request': {
      const x = s.t.correction_requests.find((y) => y.id === a.p_id && y.user_id === c.uid && y.status === 'PENDING');
      if (!x) return ok({ ok: false, code: 'NOT_FOUND', message: 'ไม่พบคำขอ' });
      x.status = 'CANCELLED'; audit(s, c.uid, 'CORRECTION_CANCELLED', 'correction_requests', { id: x.id }); return ok({ ok: true });
    }
    default:
      if (FORBIDDEN[fn]) { audit(s, c.uid, 'DENIED_PRIVILEGE', 'rpc', { fn, args: Object.keys(a) }); return ok({ ok: false, code: 'VIP_FORBIDDEN', message: FORBIDDEN[fn] }); }
      return ok({ ok: false, code: 'DEMO_UNSUPPORTED', message: 'เมนูนี้ยังไม่เปิดในระบบทดลอง' });
  }
}

function removal(s: DemoState, c: Ctx, b: Row): Response {
  const fail = (code: string, t: string) => pgErr(400, 'P0001', `${code}: ${t}`);
  if (!isDir(c)) { audit(s, c.uid, 'DENIED_PRIVILEGE', 'director_removals', {}); return fail('RM_NOT_AUTHORIZED', 'การลบรายชื่อ/พิกัดสำนักงานเป็นอำนาจของผู้อำนวยการ'); }
  if (String(b.reason ?? '').trim().length < 5) return fail('RM_REASON_REQUIRED', 'กรุณาระบุเหตุผลการลบอย่างน้อย 5 ตัวอักษร');
  const log = (mode: string, msg: string) => { s.t.director_removals.push({ id: uid(), organization_id: c.org, target_kind: b.target_kind, target_id: b.target_id, reason: b.reason, result_mode: mode, removed_by: c.uid, removed_at: new Date().toISOString() });
    audit(s, c.uid, 'DIRECTOR_REMOVED', b.target_kind === 'PERSON' ? 'profiles' : 'office_locations', { target_id: b.target_id, mode, reason: b.reason }); return res(201, { result_mode: mode, result_message: `${msg} (ข้อมูลจำลอง)` }); };
  if (b.target_kind === 'PERSON') {
    const u = s.t.profiles.find((x) => x.id === b.target_id);
    if (!u || u.organization_id !== c.org) { audit(s, c.uid, 'DENIED_CROSS_ORG', 'profiles', { target_id: b.target_id }); return fail('RM_NOT_FOUND', 'ไม่พบรายชื่อ'); }
    if (Object.values(VIP_PERSONAS).some((p) => p.id === u.id)) return fail('RM_PROTECTED', 'บัญชีผู้ทดลองลบไม่ได้');
    const name = `${u.first_name} ${u.last_name}`;
    if (s.t.attendance_events.some((e) => e.user_id === u.id)) { Object.assign(u, { status: 'DISABLED', removed_at: new Date().toISOString() }); return log('HIDDEN', `นำ ${name} ออกจากรายชื่อแล้ว (มีประวัติในระบบ จึงเก็บประวัติไว้และปิดการใช้งานบัญชี)`); }
    s.t.profiles = s.t.profiles.filter((x) => x.id !== u.id); return log('DELETED', `ลบรายชื่อ ${name} ออกจากระบบแล้ว`);
  }
  const o = s.t.office_locations.find((x) => x.id === b.target_id && !x.removed_at);
  if (!o || o.organization_id !== c.org) { audit(s, c.uid, 'DENIED_CROSS_ORG', 'office_locations', { target_id: b.target_id }); return fail('RM_NOT_FOUND', 'ไม่พบพิกัดสำนักงาน'); }
  if (s.t.office_locations.filter((x) => x.organization_id === c.org && !x.removed_at && x.is_confirmed).length <= 1) return fail('RM_LAST_ACTIVE_OFFICE', 'ต้องเหลือพิกัดสำนักงานที่ใช้งานอยู่อย่างน้อย 1 รายการ');
  if (o.has_history) { o.removed_at = new Date().toISOString(); return log('HIDDEN', `นำพิกัด ${o.office_code} v${o.version} ออกแล้ว (มีประวัติการลงเวลาอ้างอิง จึงเก็บไว้และยุติการใช้งาน)`); }
  s.t.office_locations = s.t.office_locations.filter((x) => x.id !== o.id); return log('DELETED', `ลบพิกัด ${o.office_code} v${o.version} แล้ว`);
}

function table(req: Request, url: URL, name: string, body: any, s: DemoState, c: Ctx): Response {
  const one = (req.headers.get('accept') ?? '').includes('vnd.pgrst.object');
  const wantRows = (req.headers.get('prefer') ?? '').includes('return=representation');
  if (name.startsWith('ot_')) return pgErr(404, 'PGRST205', `Could not find the table 'public.${name}' in the schema cache`);   // OT ปิดใน Demo
  if (name === 'system_settings') {
    if (req.method !== 'GET' && req.method !== 'HEAD') { audit(s, c.uid, 'DENIED_PRIVILEGE', name, { method: req.method }); return rlsErr(name); }
    const st = { organization_id: c.org, ...myStatus(s, c, getSession()!).settings, workdays: [1, 2, 3, 4, 5], max_speed_kmh: 300, clock_skew_flag_s: 300, rate_limit_per_minute: 6, correction_window_days: 7, backup_approver_id: null };
    return res(200, one ? st : [st]);
  }
  if (name === 'director_removals' && req.method === 'POST') return removal(s, c, body);
  const rows = s.t[name];
  if (!rows) return res(200, one ? null : []);   // ตารางที่ไม่มีใน Demo (เช่น GPS) → ว่าง
  const visible = rows.filter((r) => canSee(name, r, c));
  if (req.method === 'GET' || req.method === 'HEAD') {
    const out = filterRows(visible, url.searchParams).map(strip);
    if (req.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${out.length}` } });
    if (one) return out[0] ? res(200, out[0]) : pgErr(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned');
    return res(200, out);
  }
  if (req.method === 'POST') {
    const list = (Array.isArray(body) ? body : [body]).map((r: Row) => ({ id: uid(), organization_id: c.org, ...(name === 'leave_requests' ? { status: 'PENDING', user_id: c.uid, created_at: new Date().toISOString(), decided_by: null, decided_at: null, decision_note: null } : {}), ...r }));
    for (const r of list) if (!canWrite(name, 'INSERT', r, c)) { audit(s, c.uid, r.organization_id !== c.org ? 'DENIED_CROSS_ORG' : 'DENIED_PRIVILEGE', name, { op: 'INSERT' }); return rlsErr(name); }
    if (name === 'leave_records') { const k = (r: Row) => `${r.user_id}|${r.leave_type}|${r.start_date}|${r.end_date}`; const keys = new Set(rows.map(k));
      if (list.some((r) => keys.has(k(r)))) return pgErr(409, '23505', 'duplicate key value violates unique constraint "leave_records_unique_period"'); }
    rows.push(...list); audit(s, c.uid, 'INSERT', name, { count: list.length });
    return wantRows || one ? res(201, one ? list[0] : list) : res(201);
  }
  if (req.method === 'PATCH' || req.method === 'DELETE') {
    const hit = filterRows(visible, url.searchParams);
    const op: Op = req.method === 'PATCH' ? 'UPDATE' : 'DELETE';
    // แถวที่มองไม่เห็น (หน่วยงานอื่น) ไม่ถูกแตะ เหมือน RLS จริง · แถวที่เห็นแต่ไม่มีสิทธิ์ → ปฏิเสธ
    const hidden = filterRows(rows.filter((r) => !canSee(name, r, c)), url.searchParams).length;
    if (hidden) audit(s, c.uid, 'DENIED_CROSS_ORG', name, { op, rows: hidden });
    for (const r of hit) if (!canWrite(name, op, r, c, body)) { audit(s, c.uid, 'DENIED_PRIVILEGE', name, { op }); return rlsErr(name); }
    if (op === 'UPDATE') hit.forEach((r) => Object.assign(r, body)); else s.t[name] = rows.filter((r) => !hit.includes(r));
    if (hit.length) audit(s, c.uid, op, name, { count: hit.length });
    return wantRows || one ? res(200, one ? (hit[0] ? strip(hit[0]) : null) : hit.map(strip)) : res(204);
  }
  return pgErr(405, 'PGRST000', 'method not allowed');
}

/** จุดเดียวที่ supabase-js เรียก (แทน fetch) — ทุกคำขอผ่านการตรวจสิทธิ์ทดลอง + กติกาสิทธิ์ตามหน่วยงาน */
export async function vipDemoFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new TypeError('Failed to fetch (vip demo offline)');
  const req = new Request(input, init);
  const url = new URL(req.url);
  const p = url.pathname;
  const raw = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text();
  let body: any = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }

  if (p === '/auth/v1/token') {
    if (url.searchParams.get('grant_type') === 'refresh_token') { const se = getSession(); if (!se) return res(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }); }
    else {
      const persona = VIP_PERSONAS[String(body.email ?? '').trim().toLowerCase()];
      if (!persona) return res(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      const g = await checkGrant(await grantSource(), String(body.password ?? ''));
      if (!g.ok) return res(400, { code: 400, error_code: g.code === 'VIP_UNKNOWN_CODE' ? 'invalid_credentials' : 'user_banned', msg: g.message });
      setSession({ email: String(body.email).trim().toLowerCase(), grant: g.grant, checked_at: Date.now() });
      const s = loadState(g.grant.id); audit(s, persona.id, 'VIP_LOGIN', 'auth', { role: persona.vipRole, expires_at: g.grant.expires_at }); saveState(s);
    }
    const se = getSession()!; const persona = VIP_PERSONAS[se.email];
    const user = { id: persona.id, aud: 'authenticated', role: 'authenticated', email: se.email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
    return res(200, { access_token: jwt(persona.id), token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: 'vipdemo', user });
  }
  if (p === '/auth/v1/logout') { setSession(null); return res(204); }
  let se = getSession();
  // ตรวจสิทธิ์ทดลองซ้ำเป็นระยะ (หมดอายุ/เพิกถอนระหว่างใช้งาน → ออกจากระบบ)
  if (se && (Date.now() - se.checked_at > RECHECK_MS || Date.now() >= Date.parse(se.grant.expires_at))) {
    const file = await grantSource();
    const live = file?.grants?.find((g) => g.id === se!.grant.id);
    const bad = Date.now() >= Date.parse(se.grant.expires_at) || (file && (file.enabled !== true || !live || live.revoked_at || Date.now() >= Date.parse(live.expires_at)));
    if (bad) { setSession(null); se = null; try { window.dispatchEvent(new Event(REVOKED_EVENT)); } catch { /* ไม่มี window (ทดสอบหน่วย) */ } } else { se = { ...se, grant: live ?? se.grant, checked_at: file ? Date.now() : se.checked_at }; setSession(se); }
  }
  const persona = se ? VIP_PERSONAS[se.email] : undefined;
  if (p === '/auth/v1/user') return persona ? res(200, { id: persona.id, email: se!.email, aud: 'authenticated', role: 'authenticated' }) : res(401, { msg: 'สิทธิ์ทดลองหมดอายุหรือถูกเพิกถอน' });
  if (p.startsWith('/auth/v1/factors')) return res(200, { totp: [], all: [] });
  if (p.startsWith('/auth/v1/')) return res(200, {});
  if (!se || !persona) {
    if (p === '/rest/v1/rpc/get_my_status') return res(200, { ok: false, code: 'ACCOUNT_INACTIVE', account_status: 'SUSPENDED', message: 'สิทธิ์ทดลองหมดอายุหรือถูกเพิกถอน' });
    return pgErr(401, 'PGRST301', 'JWT expired');
  }
  const s = loadState(se.grant.id);
  const c: Ctx = { uid: persona.id, org: VIP_ORG, vipRole: persona.vipRole };
  const done = (r: Response) => { saveState(s); return r; };
  if (p.startsWith('/functions/v1/')) {
    const fn = p.slice('/functions/v1/'.length);
    if (fn === 'device-auth') return res(200, { ok: true, mode: 'OFF', devices: [] });
    audit(s, c.uid, 'DENIED_PRIVILEGE', 'function', { fn, action: body?.action ?? null });
    return done(res(403, { ok: false, message: 'VIP_FORBIDDEN: ระบบทดลองไม่ส่งอีเมลเชิญ/ไม่จัดการบัญชีจริง — ใช้ "เพิ่มบุคลากรตัวอย่าง" ในแถบระบบทดลอง' }));
  }
  if (p.startsWith('/rest/v1/rpc/')) return done(await rpcCall(p.slice('/rest/v1/rpc/'.length), body, s, c, se));
  if (p.startsWith('/rest/v1/')) return done(table(req, url, p.slice('/rest/v1/'.length), body, s, c));
  return res(404, {});
}

// ---------- เครื่องมือในแถบระบบทดลอง ----------
const MORE = ['ภัทรา', 'ศุภชัย', 'อรุณี', 'กิตติพงษ์', 'มณีรัตน์', 'สุรเชษฐ์', 'จันทร์เพ็ญ', 'ณัฐวุฒิ'];
export function demoAddStaff(): string | null {
  const se = getSession(); if (!se || VIP_PERSONAS[se.email].vipRole !== 'VIP_DIRECTOR') return null;
  const s = loadState(se.grant.id);
  const n = s.t.profiles.filter((p) => p.organization_id === VIP_ORG).length;
  const first = MORE[n % MORE.length], code = `DEMO-${String(100 + n)}`;
  const id = uid(); const g = s.t.work_groups.find((x) => x.organization_id === VIP_ORG);
  s.t.profiles.push({ id, organization_id: VIP_ORG, employee_code: code, first_name: first, last_name: 'ตัวอย่าง', position: 'ตำแหน่งสมมติ', work_group_id: g?.id ?? null, status: 'ACTIVE', email: `${code.toLowerCase()}@demo.pksa.invalid`, removed_at: null, has_history: false });
  s.t.user_roles.push({ user_id: id, organization_id: VIP_ORG, role: 'EMPLOYEE' });
  audit(s, VIP_PERSONAS[se.email].id, 'DEMO_STAFF_ADDED', 'profiles', { employee_code: code });
  saveState(s); return `${first} ตัวอย่าง (${code})`;
}
/** หลักฐานสำหรับผู้ตรวจรับ: บันทึกตรวจสอบของ Demo (ไม่มีพิกัด ไม่มีรหัสเชิญ) */
export function demoEvidence(build: string): string {
  const se = getSession(); if (!se) return '{}';
  const s = loadState(se.grant.id);
  return JSON.stringify({ kind: 'PKSA-VIP-DEMO-EVIDENCE', build, exported_at: new Date().toISOString(), grant_id: se.grant.id, expires_at: se.grant.expires_at,
    note: 'ระบบทดลอง — ข้อมูลจำลอง · Backend จำลองในเบราว์เซอร์ · ไม่มีพิกัด · ไม่มีรหัสเชิญ',
    audit: s.t.audit_logs.filter((a) => a.organization_id === VIP_ORG).map(({ organization_id: _o, ...a }) => a) }, null, 2);
}

// ปฏิบัติงานนอกเวลาราชการ (OT) — คำสั่งที่ 037/2569
// ตรรกะฝั่งหน้าจอ: แปลงช่วงเวลา · ข้อความภาษาไทย · สรุปรายงาน (ตัวเลขทุกค่ามาจากฐานข้อมูล — หน้านี้รวม/จัดรูปเท่านั้น)
import { bangkokToISO, thaiDateTime, thaiTimeShort, workDateThai } from './thaiDate';
import { LOCATION_STATUS, label } from './labels';

export interface OtSettings {
  organization_id: string; enabled: boolean; active_until: string | null; start_early_minutes: number;
  cap_workday_minutes: number | null; cap_holiday_minutes: number | null; round_down_hour: boolean; rule_note: string | null;
  updated_by?: string | null; updated_at?: string;
}
export interface OtOrder {
  id: string; title: string; order_ref: string | null; detail: string | null; status: 'ACTIVE' | 'CANCELLED';
  approved_by: string; approved_at: string; cancel_reason: string | null; cancelled_at: string | null;
}
export interface OtSlot { id: string; order_id: string; start_at: string; end_at: string; work_date: string }
export interface OtRecord {
  organization_id: string; order_id: string; order_title: string; order_ref: string | null; order_status: string;
  slot_id: string; work_date: string; slot_start: string; slot_end: string;
  user_id: string; employee_code: string | null; first_name: string | null; last_name: string | null;
  start_at: string; end_at: string | null; start_note: string | null; work_detail: string | null;
  start_location_status: string; end_location_status: string | null; flags: string[];
  status: 'OPEN' | 'SUBMITTED' | 'CERTIFIED' | 'REJECTED'; decision: string | null; review_note: string | null;
  reviewed_by: string | null; reviewed_at: string | null; actual_minutes: number | null; within_minutes: number | null;
}
export interface OtDaily {
  user_id: string; day: string; day_kind: 'WORKDAY' | 'HOLIDAY'; sessions: number; actual_minutes: number; within_minutes: number;
  official_minutes: number; certified_candidate_minutes: number; pending_sessions: number; cap_minutes: number | null; claimable_minutes: number;
}

export const OT_STATUS: Record<OtRecord['status'], [string, string]> = {
  OPEN: ['กำลังปฏิบัติงาน (ยังไม่ลงเวลาสิ้นสุด)', 'warning'],
  SUBMITTED: ['รอผู้มีอำนาจรับรอง', 'warning'],
  CERTIFIED: ['รับรองแล้ว', 'success'],
  REJECTED: ['ไม่รับรอง', 'danger'],
};
export const OT_FLAG: Record<string, string> = {
  EARLY_START: 'เริ่มก่อนเวลาที่อนุมัติ', END_AFTER_WINDOW: 'สิ้นสุดหลังเวลาที่อนุมัติ', OUTSIDE_OFFICE: 'ลงเวลานอกสำนักงาน',
  NO_DEVICE_PASS: 'ไม่ผ่านการตรวจอุปกรณ์ (โหมดเฝ้าระวัง)', DEVICE_CLOCK_SKEW: 'นาฬิกาเครื่องไม่ตรงกับเซิร์ฟเวอร์',
  ACCURACY_IMPLAUSIBLE: 'ค่าความแม่นยำผิดธรรมชาติ', NEAR_OFFICE_EDGE: 'ใกล้ขอบเขตสำนักงาน', NEAR_PROVINCE_EDGE: 'ใกล้เส้นเขตจังหวัด',
  OFFICE_NOT_CONFIGURED: 'ยังไม่ได้ตั้งค่าสำนักงาน', BOUNDARY_NOT_CONFIGURED: 'ยังไม่ได้นำเข้าขอบเขตจังหวัด',
};
export const DAY_KIND: Record<string, string> = { WORKDAY: 'วันทำการ', HOLIDAY: 'วันหยุด' };

/** ช่วงเวลาจาก วันที่ + เวลาเริ่ม/สิ้นสุด (เวลาไทย) — เวลาสิ้นสุดน้อยกว่าหรือเท่ากับเวลาเริ่ม = สิ้นสุดวันถัดไป (ข้ามเที่ยงคืน) */
export function slotRange(date: string, start: string, end: string): { start_at: string; end_at: string; crossesMidnight: boolean } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) throw new Error('วันที่หรือเวลาไม่ถูกต้อง');
  const crossesMidnight = end <= start;
  const endDate = crossesMidnight ? nextDay(date) : date;
  return { start_at: bangkokToISO(date, start), end_at: bangkokToISO(endDate, end), crossesMidnight };
}
export function nextDay(d: string): string {
  const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

/** นาที → "3 ชม. 30 นาที" */
export function fmtMinutes(m: number | null | undefined): string {
  if (m == null) return '–';
  const v = Math.max(0, Math.round(m));
  const h = Math.floor(v / 60); const r = v % 60;
  if (h === 0) return `${r} นาที`;
  return r === 0 ? `${h} ชม.` : `${h} ชม. ${r} นาที`;
}
export const hours2 = (m: number | null | undefined) => (m == null ? '' : Math.round((m / 60) * 100) / 100);

/** ข้อความผิดพลาดจากฐานข้อมูล (รหัส: ข้อความไทย) → ข้อความสำหรับผู้ใช้ */
export function otErrorText(msg: string): { code: string | null; text: string } {
  const m = /^([A-Z_]{4,40}):\s*(.+)$/s.exec(msg.trim());
  if (m) return { code: m[1], text: m[2] };
  if (/row-level security|permission denied|42501/i.test(msg)) return { code: 'FORBIDDEN', text: 'ไม่มีสิทธิ์ทำรายการนี้' };
  if (/ot_events_user_id_slot_id_event_type_key|duplicate key/i.test(msg)) return { code: 'DUPLICATE', text: 'ลงเวลารายการนี้ไว้แล้ว' };
  if (/ot_events_detail_check/.test(msg)) return { code: 'DETAIL_REQUIRED', text: 'กรุณาระบุรายละเอียดงานที่ปฏิบัติ (อย่างน้อย 5 ตัวอักษร)' };
  if (/ot_slots_range_check/.test(msg)) return { code: 'INVALID_RANGE', text: 'ช่วงเวลาไม่ถูกต้อง (สิ้นสุดหลังเริ่ม และไม่เกิน 24 ชั่วโมง)' };
  if (/ot_reviews_reject_note/.test(msg)) return { code: 'NOTE_REQUIRED', text: 'กรุณาระบุเหตุผลที่ไม่รับรอง' };
  if (/ot_reviews_not_self/.test(msg)) return { code: 'SELF', text: 'ไม่สามารถรับรองรายการของตนเองได้' };
  if (/schema cache|PGRST205|does not exist/i.test(msg)) return { code: 'NOT_INSTALLED', text: 'ระบบ OT ยังไม่ได้ติดตั้งบนฐานข้อมูลนี้' };
  return { code: null, text: msg };
}

/** สถานะช่วงเวลาของผู้ใช้ ณ เวลาเซิร์ฟเวอร์ → ปุ่มที่ใช้ได้ */
export function slotAction(slot: OtSlot, now: Date, earlyMin: number, rec?: Pick<OtRecord, 'start_at' | 'end_at'> | null): 'START' | 'END' | 'DONE' | 'NOT_YET' | 'EXPIRED' {
  if (rec?.end_at) return 'DONE';
  if (rec?.start_at) return now.getTime() - new Date(rec.start_at).getTime() > 24 * 3600_000 ? 'EXPIRED' : 'END';
  const s = new Date(slot.start_at).getTime(); const e = new Date(slot.end_at).getTime(); const n = now.getTime();
  if (n < s - earlyMin * 60_000) return 'NOT_YET';
  if (n >= e) return 'EXPIRED';
  return 'START';
}

export const fullName = (r: { first_name?: string | null; last_name?: string | null }) => [r.first_name, r.last_name].filter(Boolean).join(' ') || '–';
export const slotText = (s: { slot_start?: string; slot_end?: string; start_at?: string | null; end_at?: string | null }) => {
  const a = s.slot_start ?? s.start_at!; const b = s.slot_end ?? s.end_at!;
  return `${thaiDateTime(a)} – ${workDateThaiSameDay(a, b) ? thaiTimeShort(b) : thaiDateTime(b)}`;
};
const workDateThaiSameDay = (a: string, b: string) => new Date(a).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }) === new Date(b).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

// ---------------------------------------------------------------- รายงาน
export type OtReportKind = 'PERSON' | 'DAY' | 'MONTH' | 'ORG';
export interface OtColumn { key: string; header: string; width?: number; value: (r: any) => string | number }
const t = (v: any) => (v == null || v === '' ? '–' : String(v));

const recordCols: OtColumn[] = [
  { key: 'work_date', header: 'วันที่', width: 18, value: (r) => workDateThai(r.work_date) },
  { key: 'employee_code', header: 'รหัส', width: 10, value: (r) => t(r.employee_code) },
  { key: 'name', header: 'ชื่อ–นามสกุล', width: 24, value: (r) => fullName(r) },
  { key: 'order', header: 'คำสั่ง / เลขที่', width: 30, value: (r) => `${r.order_title}${r.order_ref ? ` (${r.order_ref})` : ''}` },
  { key: 'slot', header: 'ช่วงที่อนุมัติ', width: 28, value: (r) => slotText(r) },
  { key: 'start_at', header: 'เวลาเริ่ม', width: 18, value: (r) => thaiDateTime(r.start_at) },
  { key: 'end_at', header: 'เวลาสิ้นสุด', width: 18, value: (r) => thaiDateTime(r.end_at) },
  { key: 'actual', header: 'เวลาปฏิบัติงานจริง', width: 16, value: (r) => fmtMinutes(r.actual_minutes) },
  { key: 'within', header: 'ภายในช่วงอนุมัติ', width: 16, value: (r) => fmtMinutes(r.within_minutes) },
  { key: 'detail', header: 'รายละเอียดงาน', width: 36, value: (r) => t(r.work_detail) },
  { key: 'location', header: 'สถานที่ (เริ่ม/สิ้นสุด)', width: 26, value: (r) => `${label(LOCATION_STATUS, r.start_location_status)} / ${label(LOCATION_STATUS, r.end_location_status)}` },
  { key: 'flags', header: 'ข้อสังเกต', width: 28, value: (r) => (r.flags ?? []).map((f: string) => OT_FLAG[f] ?? f).join(' · ') || '–' },
  { key: 'status', header: 'การรับรอง', width: 18, value: (r) => OT_STATUS[r.status as OtRecord['status']]?.[0] ?? r.status },
  { key: 'review_note', header: 'หมายเหตุผู้รับรอง', width: 24, value: (r) => t(r.review_note) },
];
const sumCols = (first: OtColumn[]): OtColumn[] => [
  ...first,
  { key: 'sessions', header: 'จำนวนครั้ง', width: 10, value: (r) => r.sessions },
  { key: 'actual', header: 'เวลาจริง (ชม.)', width: 12, value: (r) => hours2(r.actual_minutes) },
  { key: 'within', header: 'ในช่วงอนุมัติ (ชม.)', width: 14, value: (r) => hours2(r.within_minutes) },
  { key: 'official', header: 'ทับเวลาราชการ (ชม.)', width: 14, value: (r) => hours2(r.official_minutes) },
  { key: 'certified', header: 'รับรองแล้ว นอกเวลาราชการ (ชม.)', width: 18, value: (r) => hours2(r.certified_candidate_minutes) },
  { key: 'claimable', header: 'อาจใช้ประกอบการเบิก (ชม.)', width: 16, value: (r) => hours2(r.claimable_minutes) },
  { key: 'pending', header: 'รอรับรอง (ครั้ง)', width: 12, value: (r) => r.pending_sessions },
];
const personCols: OtColumn[] = [
  { key: 'employee_code', header: 'รหัส', width: 10, value: (r) => t(r.employee_code) },
  { key: 'name', header: 'ชื่อ–นามสกุล', width: 24, value: (r) => fullName(r) },
];

export const OT_REPORTS: Record<OtReportKind, { title: string; columns: OtColumn[]; source: 'records' | 'daily' }> = {
  PERSON: { title: 'รายงานปฏิบัติงานนอกเวลาราชการ รายบุคคล', columns: recordCols, source: 'records' },
  DAY: { title: 'รายงานปฏิบัติงานนอกเวลาราชการ รายวัน', columns: recordCols.filter((c) => c.key !== 'work_date'), source: 'records' },
  MONTH: { title: 'รายงานปฏิบัติงานนอกเวลาราชการ รายเดือน (รวมรายบุคคล)', columns: sumCols(personCols), source: 'daily' },
  ORG: {
    title: 'สรุปการปฏิบัติงานนอกเวลาราชการ ทั้งสำนัก', source: 'daily',
    columns: sumCols([{ key: 'day_kind', header: 'ประเภทวัน', width: 14, value: (r) => DAY_KIND[r.day_kind] ?? r.day_kind },
      { key: 'people', header: 'จำนวนคน', width: 10, value: (r) => r.people }]),
  },
};

const ZERO = { sessions: 0, actual_minutes: 0, within_minutes: 0, official_minutes: 0, certified_candidate_minutes: 0, claimable_minutes: 0, pending_sessions: 0 };
type Sum = typeof ZERO;
const add = (a: Sum, d: Partial<Sum>) => { for (const k of Object.keys(ZERO) as (keyof Sum)[]) a[k] += Number(d[k] ?? 0); return a; };

/** รวมรายวัน → รายบุคคล (เรียงตามรหัส) */
export function sumByPerson(daily: OtDaily[], people: Record<string, { employee_code?: string | null; first_name?: string | null; last_name?: string | null }>) {
  const m = new Map<string, Sum & { user_id: string }>();
  for (const d of daily) add(m.get(d.user_id) ?? m.set(d.user_id, { user_id: d.user_id, ...ZERO }).get(d.user_id)!, d);
  return [...m.values()].map((s) => ({ ...s, ...(people[s.user_id] ?? {}) }))
    .sort((a, b) => String(a.employee_code ?? '').localeCompare(String(b.employee_code ?? '')));
}

/** รวมทั้งสำนัก แยกวันทำการ/วันหยุด + รวมทั้งหมด */
export function sumOrg(daily: OtDaily[]) {
  const rows = (['WORKDAY', 'HOLIDAY'] as const).map((k) => {
    const ds = daily.filter((d) => d.day_kind === k);
    return { day_kind: k, people: new Set(ds.map((d) => d.user_id)).size, ...ds.reduce((a, d) => add(a, d), { ...ZERO }) };
  });
  return [...rows, { day_kind: 'รวมทั้งหมด', people: new Set(daily.map((d) => d.user_id)).size, ...daily.reduce((a, d) => add(a, d), { ...ZERO }) }];
}

export function otFileName(kind: OtReportKind, from: string, to: string) {
  return `PKSA-OT-${kind}-${from}${from === to ? '' : `_${to}`}.xlsx`;
}

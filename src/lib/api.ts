import { sb } from './supabase';

export interface RpcResult { ok: boolean; code?: string; message?: string; [k: string]: any }

export class NetworkError extends Error {}

/** เรียก RPC — แยก "เครือข่ายขัดข้อง" (ไม่ทราบผล) ออกจาก "Backend ตอบปฏิเสธ" */
export async function rpc<T = RpcResult>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  let res;
  try {
    res = await sb().rpc(fn, args);
  } catch (e) {
    throw new NetworkError(e instanceof Error ? e.message : String(e));
  }
  if (res.error) {
    const msg = res.error.message || '';
    if (/fetch|network|Failed to fetch|Load failed/i.test(msg) || (res.status ?? 0) === 0) throw new NetworkError(msg);
    throw new Error(friendlyDbError(msg));
  }
  return res.data as T;
}

export function friendlyDbError(msg: string): string {
  if (/DEVICE_NOT_VERIFIED/.test(msg)) return 'DEVICE_NOT_VERIFIED: ระบบไม่บันทึกเวลา เพราะยังไม่ได้ยืนยันโทรศัพท์ที่ลงทะเบียนไว้ — ลงทะเบียน/ยืนยันที่เมนู "อุปกรณ์" หรือยื่นคำขอลงเวลาด้วยเหตุจำเป็น';
  if (/JWT|not authenticated|permission denied/i.test(msg)) return 'ไม่มีสิทธิ์ หรือหมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่';
  if (/row-level security/i.test(msg)) return 'ไม่มีสิทธิ์ดำเนินการกับข้อมูลนี้';
  return msg;
}

export interface AttendanceEvent {
  id: string; reference_no: string; event_type: 'CHECK_IN' | 'CHECK_OUT'; source: string;
  server_timestamp: string; effective_time: string; work_date: string;
  latitude: number | null; longitude: number | null; accuracy_meters: number | null; distance_from_office: number | null;
  location_status: string; work_type: string; work_detail: string | null; approval_status: string;
  attendance_flags: string[]; boundary_version: string | null; office_config_version: string | null;
}

export interface MyStatus {
  ok: boolean; server_time: string; work_date: string;
  profile: { id: string; employee_code: string; first_name: string; last_name: string; position: string | null; status: string; work_group: string | null };
  organization: { id: string; name_th: string; is_demo: boolean; timezone: string };
  roles: string[];
  settings: { accuracy_threshold_m: number; max_position_age_s: number; work_start: string; work_end: string; grace_minutes: number;
    privacy_notice_version: string; reverse_geocoding_enabled: boolean; require_mfa_for_privileged: boolean; calendar_note: string };
  privacy_acknowledged: boolean; is_working_day: boolean | null; holiday: string | null;
  today: AttendanceEvent[]; summary: Record<string, any> | null; can_approve: boolean;
  is_backup_approver?: boolean;
  office_setup?: { confirmed: boolean; pending: number; boundary: boolean };
  code?: string; message?: string; account_status?: string;
}

export const getMyStatus = () => rpc<MyStatus>('get_my_status');

export interface RecordArgs {
  eventType: 'CHECK_IN' | 'CHECK_OUT'; latitude: number; longitude: number; accuracy: number; positionTimestamp: number;
  workType: string; workDetail?: string; outsideReason?: string; approvalRef?: string; idempotencyKey: string;
}
export const recordAttendance = (a: RecordArgs) =>
  rpc<RpcResult & { event?: AttendanceEvent }>('record_attendance', {
    p_event_type: a.eventType, p_latitude: a.latitude, p_longitude: a.longitude, p_accuracy: a.accuracy,
    p_position_timestamp: new Date(a.positionTimestamp).toISOString(), p_client_time: new Date().toISOString(),
    p_work_type: a.workType, p_work_detail: a.workDetail ?? null, p_outside_reason: a.outsideReason ?? null,
    p_approval_ref: a.approvalRef ?? null, p_idempotency_key: a.idempotencyKey,
  });

/** ชื่อพื้นที่จาก Reverse Geocoding (ส่งเฉพาะพิกัด ไม่ส่งข้อมูลบุคคล) — ล้มเหลวได้โดยไม่กระทบการลงเวลา */
export async function reverseGeocode(lat: number, lng: number, signal?: AbortSignal): Promise<string | null> {
  // VIP Demo: ไม่ค้นชื่อสถานที่จากบริการภายนอก (CSP บล็อกอยู่แล้ว) — แสดงข้อความคงที่แทน ไม่ให้เข้าใจว่าระบบขัดข้อง
  if (import.meta.env.VITE_APP_ENV === 'vipdemo') return 'ไม่แสดงชื่อสถานที่ในระบบทดลอง (พิกัดจำลอง)';
  try {
    const u = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=th&lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}`;
    const r = await fetch(u, { signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
    if (!r.ok) return null;
    const j = await r.json();
    const a = j.address ?? {};
    return [a.suburb || a.village || a.town, a.city_district || a.county || a.district, a.state || a.province].filter(Boolean).join(' · ') || null;
  } catch {
    return null;
  }
}

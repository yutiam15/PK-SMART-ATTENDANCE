// คำสั่ง 040/2569: เรียกตาราง gps_failure_reports / gps_fallback_requests (RLS + Trigger ฝั่งฐานข้อมูลตัดสินทั้งหมด)
import { sb } from './supabase';
import { NetworkError, friendlyDbError } from './api';
import type { GeoErrorCode } from './geo';
import type { GpsDiag } from './gpsHelp';

export interface GpsFallback {
  id: string; user_id: string; work_date: string; event_type: 'CHECK_IN' | 'CHECK_OUT'; error_code: GeoErrorCode;
  attempts: number | null; best_accuracy_m: number | null; platform: string | null; is_pwa: boolean | null; permission_state: string | null;
  work_type: string; work_detail: string | null; reason: string; evidence_note: string | null; idempotency_key: string;
  failure_reported_at: string | null; submitted_at: string; certified_basis: 'REPORTED' | 'SUBMITTED' | null; certified_time: string | null;
  certified_by: string | null; certified_at: string | null; certified_reason: string | null; certified_evidence: string | null; review_flags: string[]; device_verified: boolean | null; correction_request_id: string;
}

export interface FailureInfo { eventType: 'CHECK_IN' | 'CHECK_OUT'; code: GeoErrorCode; attempts: number; bestAccuracy: number | null; diag: GpsDiag }

const isNet = (m: string, status?: number) => /fetch|network|Failed to fetch|Load failed/i.test(m) || (status ?? 0) === 0;

function diagCols(orgId: string, f: FailureInfo) {
  return {
    organization_id: orgId, event_type: f.eventType, error_code: f.code, attempts: Math.min(10, Math.max(0, f.attempts)),
    best_accuracy_m: f.bestAccuracy == null ? null : Math.min(999999, Math.round(f.bestAccuracy * 10) / 10),
    platform: f.diag.platform, is_pwa: f.diag.isPwa, permission_state: f.diag.permission,
  };
}

/** บันทึกเหตุขัดข้อง (ไม่ส่งพิกัด) — ล้มเหลวได้โดยไม่กระทบผู้ใช้ */
export async function reportGpsFailure(orgId: string, f: FailureInfo): Promise<void> {
  try { await sb().from('gps_failure_reports').insert(diagCols(orgId, f)); } catch { /* ไม่ขัดขวางการใช้งาน */ }
}

export interface FallbackInput { workType: string; workDetail?: string; reason: string; evidenceNote?: string; idempotencyKey: string }

/** ยื่นคำขอลงเวลาสำรอง · ส่งซ้ำด้วยคีย์เดิมได้อย่างปลอดภัย (Server ตอบ GPS_FALLBACK_REPLAY → ดึงคำขอเดิม) */
export async function submitGpsFallback(orgId: string, f: FailureInfo, i: FallbackInput): Promise<GpsFallback> {
  let res;
  try {
    res = await sb().from('gps_fallback_requests').insert({
      ...diagCols(orgId, f), work_type: i.workType, work_detail: i.workDetail || null, reason: i.reason.trim(),
      evidence_note: i.evidenceNote?.trim() || null, idempotency_key: i.idempotencyKey,
    }).select('*').single();
  } catch (e) {
    throw new NetworkError(e instanceof Error ? e.message : String(e));
  }
  if (res.error) {
    const m = res.error.message || '';
    if (isNet(m, res.status)) throw new NetworkError(m);
    if (/GPS_FALLBACK_REPLAY/.test(m)) {
      const ex = await sb().from('gps_fallback_requests').select('*').eq('idempotency_key', i.idempotencyKey).maybeSingle();
      if (ex.data) return ex.data as GpsFallback;
    }
    throw new Error(friendlyGpsError(m));
  }
  return res.data as GpsFallback;
}

export function friendlyGpsError(m: string): string {
  const hit = m.match(/GPS_[A-Z_]+:\s*(.+)$/);
  return hit ? hit[1] : friendlyDbError(m);
}

export type GpsFallbackRow = GpsFallback & { correction_requests?: { status: string } | null };

/** รายการคำขอสำรอง พร้อมสถานะคำขอแก้ไขเดิม (RLS: ผู้ยื่นเห็นของตน · ผู้อนุมัติ/ผู้ดูข้อมูลเห็นของหน่วยงาน) */
export async function listGpsFallbacks(filter: { date?: string; pendingOnly?: boolean } = {}): Promise<GpsFallbackRow[]> {
  let q = sb().from('gps_fallback_requests').select('*, correction_requests(status)').order('submitted_at', { ascending: false }).limit(500);
  if (filter.date) q = q.eq('work_date', filter.date);
  const { data, error } = await q;
  if (error) throw new Error(friendlyGpsError(error.message));
  const rows = (data ?? []) as GpsFallbackRow[];
  return filter.pendingOnly ? rows.filter((r) => (r.correction_requests?.status ?? 'PENDING') === 'PENDING') : rows;
}

/** ผู้อนุมัติเลือกเวลาที่รับรอง (Server คำนวณเวลาเองจากเวลาที่บันทึกไว้ — ผู้ใช้ส่งเวลาเองไม่ได้) */
export async function certifyGpsFallback(id: string, basis: 'REPORTED' | 'SUBMITTED', reason: string, evidence: string): Promise<GpsFallback> {
  const { data, error } = await sb().from('gps_fallback_requests')
    .update({ certified_basis: basis, certified_reason: reason.trim(), certified_evidence: evidence.trim() }).eq('id', id).select('*').maybeSingle();
  if (error) throw new Error(friendlyGpsError(error.message));
  if (!data) throw new Error('ไม่มีสิทธิ์รับรองคำขอนี้');
  return data as GpsFallback;
}

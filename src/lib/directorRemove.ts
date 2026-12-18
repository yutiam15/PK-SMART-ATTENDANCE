// คำสั่ง 042/2569: ผู้อำนวยการลบรายชื่อบุคลากร / พิกัดสำนักงานที่ไม่ถูกต้อง
// เรียกตาราง director_removals (RLS + Trigger ฝั่งฐานข้อมูลตัดสินทั้งหมด: สิทธิ์ · ข้อห้าม · ลบถาวรหรือนำออกโดยเก็บประวัติ)
import { sb } from './supabase';
import { friendlyDbError } from './api';

export type RemoveKind = 'PERSON' | 'OFFICE';
export interface RemoveResult { ok: boolean; mode?: 'DELETED' | 'HIDDEN'; message: string }

/** ข้อความผิดพลาดจาก Trigger อยู่ในรูป 'RM_CODE: ข้อความ' → แสดงเฉพาะข้อความภาษาไทย */
export function removalErrorText(msg: string): string {
  const m = /RM_[A-Z_]+:\s*(.+)$/s.exec(msg);
  if (m) return m[1].trim();
  if (/director_removals/.test(msg) && /does not exist|schema cache|Could not find/i.test(msg))
    return 'ระบบลบรายชื่อ/พิกัดยังไม่ได้ติดตั้งในฐานข้อมูล (ชุดคำสั่ง 042) — แจ้งผู้ดูแลระบบ';
  return friendlyDbError(msg);
}

export async function directorRemove(orgId: string, kind: RemoveKind, targetId: string, reason: string): Promise<RemoveResult> {
  try {
    const { data, error } = await sb().from('director_removals')
      .insert({ organization_id: orgId, target_kind: kind, target_id: targetId, reason: reason.trim() })
      .select('result_mode, result_message').single();
    if (error) return { ok: false, message: removalErrorText(error.message || '') };
    return { ok: true, mode: data?.result_mode, message: data?.result_message ?? 'ดำเนินการแล้ว' };
  } catch (e) {
    return { ok: false, message: `เชื่อมต่อไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** id ของพิกัดที่ผู้อำนวยการนำออกแล้ว (ยังเก็บไว้เพราะมีประวัติการลงเวลาอ้างอิง) — ก่อนติดตั้ง 042 คืนค่าว่าง */
export async function removedOfficeIds(): Promise<Set<string>> {
  try {
    const { data, error } = await sb().from('office_locations').select('id').not('removed_at', 'is', null);
    if (error || !data) return new Set();
    return new Set(data.map((r: { id: string }) => r.id));
  } catch {
    return new Set();
  }
}

/** ขอเหตุผลและยืนยันก่อนลบ · คืน null เมื่อผู้ใช้ยกเลิก */
export function askRemovalReason(what: string): string | null {
  const reason = window.prompt(`ระบุเหตุผลการลบ ${what} (อย่างน้อย 5 ตัวอักษร เช่น "เพิ่มซ้ำ" "ทดลองระบบ" "พิกัดผิด")`);
  if (reason == null) return null;
  if (reason.trim().length < 5) { window.alert('กรุณาระบุเหตุผลอย่างน้อย 5 ตัวอักษร'); return null; }
  if (!window.confirm(`ยืนยันลบ ${what}?\nเหตุผล: ${reason.trim()}\n\nถ้ามีประวัติในระบบ ระบบจะเก็บประวัติไว้และนำออกจากรายการแทนการลบถาวร`)) return null;
  return reason.trim();
}

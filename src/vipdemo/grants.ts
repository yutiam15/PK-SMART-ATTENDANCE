// VIP Demo (คำสั่ง VIP Demo Only): สิทธิ์ทดลองต่อรหัสเชิญ — อายุค่าเริ่มต้น 30 วัน · เจ้าของโครงการเพิกถอนได้
// ไฟล์ vip-grants.json เก็บเฉพาะค่า SHA-256 ของรหัสเชิญ (ไม่มีรหัสจริง ไม่มีชื่อบุคคล) อยู่คู่กับหน้า Demo (origin เดียวกัน)
// เพิกถอน: ใส่ revoked_at หรือ enabled=false แล้วเผยแพร่ไฟล์ใหม่ (ไม่ต้อง build ใหม่) · ปิดทั้งหมด: ปิด GitHub Pages ของรีโป Demo

export interface Grant { id: string; label: string; code_sha256: string; issued_at: string; expires_at: string; revoked_at?: string | null }
export interface GrantFile { pilot: string; enabled: boolean; grants: Grant[] }
export type GrantCheck =
  | { ok: true; grant: Grant }
  | { ok: false; code: 'VIP_DISABLED' | 'VIP_UNKNOWN_CODE' | 'VIP_REVOKED' | 'VIP_EXPIRED' | 'VIP_NOT_YET' | 'VIP_GRANTS_UNAVAILABLE'; message: string };

export const DEFAULT_TRIAL_DAYS = 30;
export const MAX_TRIAL_DAYS = 30;
const DAY = 86400000;

export function normalizeCode(code: string): string { return code.trim().toUpperCase().replace(/[\s-]+/g, ''); }

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** ตรวจรหัสเชิญกับไฟล์สิทธิ์ ณ เวลา now — ปฏิเสธเมื่อปิดระบบ/ไม่รู้จัก/เพิกถอน/หมดอายุ/ยังไม่เริ่ม/อายุเกิน 30 วัน */
export async function checkGrant(file: GrantFile | null, code: string, now: number = Date.now()): Promise<GrantCheck> {
  if (!file || !Array.isArray(file.grants)) return { ok: false, code: 'VIP_GRANTS_UNAVAILABLE', message: 'ตรวจสิทธิ์ทดลองไม่ได้ในขณะนี้ กรุณาลองใหม่' };
  if (file.enabled !== true) return { ok: false, code: 'VIP_DISABLED', message: 'เจ้าของโครงการปิดระบบทดลองแล้ว' };
  const h = await sha256Hex(normalizeCode(code));
  const g = file.grants.find((x) => x.code_sha256 === h);
  if (!g) return { ok: false, code: 'VIP_UNKNOWN_CODE', message: 'Invalid login credentials' };
  if (g.revoked_at) return { ok: false, code: 'VIP_REVOKED', message: 'รหัสเชิญนี้ถูกเพิกถอนโดยเจ้าของโครงการแล้ว' };
  const issued = Date.parse(g.issued_at), exp = Date.parse(g.expires_at);
  if (!Number.isFinite(issued) || !Number.isFinite(exp) || exp - issued > MAX_TRIAL_DAYS * DAY + DAY)
    return { ok: false, code: 'VIP_EXPIRED', message: 'สิทธิ์ทดลองไม่ถูกต้อง (อายุเกิน 30 วัน) — กรุณาติดต่อเจ้าของโครงการ' };
  if (now < issued) return { ok: false, code: 'VIP_NOT_YET', message: 'สิทธิ์ทดลองยังไม่เริ่ม' };
  if (now >= exp) return { ok: false, code: 'VIP_EXPIRED', message: 'สิทธิ์ทดลองหมดอายุแล้ว (30 วัน) — กรุณาติดต่อเจ้าของโครงการหากต้องการต่ออายุ' };
  return { ok: true, grant: g };
}

/** อ่านไฟล์สิทธิ์ล่าสุดจากเซิร์ฟเวอร์เดียวกับหน้า Demo (ไม่ใช้ cache ของเบราว์เซอร์) */
export async function fetchGrants(base: string): Promise<GrantFile | null> {
  try {
    const r = await fetch(`${base}vip-grants.json?t=${Date.now()}`, { cache: 'no-store' });
    return r.ok ? ((await r.json()) as GrantFile) : null;
  } catch { return null; }
}

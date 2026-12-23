import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { sandboxFetch } from '../sandbox/backend';
import { vipDemoFetch } from '../vipdemo/backend';

/** build ทดสอบบนเครื่องจริง (คำสั่ง 040): Backend จำลองในเบราว์เซอร์ · ค่าคงที่ตอน build → build ปกติตัดโค้ด Sandbox ทิ้งทั้งหมด */
export const isSandbox = import.meta.env.VITE_APP_ENV === 'sandbox';
/** build VIP Demo (คำสั่ง VIP Demo Only): Backend จำลองในเบราว์เซอร์ ข้อมูลจำลองเท่านั้น · build ปกติตัดโค้ดทิ้งทั้งหมด */
export const isVipDemo = import.meta.env.VITE_APP_ENV === 'vipdemo';

const url = import.meta.env.VITE_SUPABASE_URL;
// รองรับทั้ง Publishable Key (sb_publishable_…) และ Anon Key แบบเดิม — เป็นคีย์สาธารณะเท่านั้น
// ห้ามใช้ Secret Key / service_role ที่ Frontend: ระบบปฏิเสธไม่สร้าง client หากพบคีย์ลักษณะดังกล่าว
const rawKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
function looksSecret(k?: string): boolean {
  if (!k) return false;
  if (k.startsWith('sb_secret_')) return true;
  try { return JSON.parse(atob(k.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role'; } catch { return false; }
}
export const secretKeyRejected = looksSecret(rawKey);
const anonKey = secretKeyRejected ? undefined : rawKey;
export const isConfigured = Boolean(url && anonKey);
export const appEnv = import.meta.env.VITE_APP_ENV ?? 'demo';

/** ผลจากลิงก์ในอีเมลของ Supabase Auth ที่ต้องจัดการเอง (อ่านและลบออกจากแถบที่อยู่ก่อนสร้าง client)
 *  - ลิงก์เชิญ/ลิงก์ที่ผู้ดูแลสร้างจากเซิร์ฟเวอร์เป็นแบบ implicit (#access_token=…) ซึ่ง client แบบ PKCE ไม่รับ
 *    → เก็บโทเคนไว้ แล้วให้ AuthProvider เรียก setSession() (Supabase ตรวจโทเคนกับเซิร์ฟเวอร์ก่อนใช้)
 *  - ลิงก์หมดอายุ (#error=…) และลิงก์ PKCE (?code=) ที่อาจแลกไม่สำเร็จ → ใช้แสดงคำแนะนำ */
export type AuthLink =
  | { kind: 'tokens'; access_token: string; refresh_token: string; type: string }
  | { kind: 'error'; message: string }
  | { kind: 'pkce' };
function takeAuthLink(): AuthLink | null {
  if (typeof window === 'undefined') return null;
  const { hash, search, pathname } = window.location;
  const clean = (route: string) => window.history.replaceState(window.history.state, '', pathname + route);
  // GoTrue อาจแทนที่ fragment ทั้งหมด (#access_token=…) หรือต่อท้าย (#/set-password#access_token=…) — รองรับทั้งสองแบบ
  const i = hash.search(/[#&?/](access_token|error|error_description)=/);
  if (i >= 0) {
    const p = new URLSearchParams(hash.slice(i + 1));
    const at = p.get('access_token'), rt = p.get('refresh_token');
    clean('#/');
    if (at && rt) return { kind: 'tokens', access_token: at, refresh_token: rt, type: p.get('type') ?? '' };
    const code = p.get('error_code') ?? '';
    return { kind: 'error', message: /expired|invalid/i.test(`${code} ${p.get('error_description') ?? ''}`)
      ? 'ลิงก์ในอีเมลหมดอายุหรือถูกใช้ไปแล้ว — กรุณากด “ลืมรหัสผ่าน” เพื่อขอลิงก์ใหม่ หรือขอให้ผู้ดูแลระบบส่งคำเชิญอีกครั้ง'
      : 'เปิดลิงก์ในอีเมลไม่สำเร็จ — กรุณาขอลิงก์ใหม่' };
  }
  if (new URLSearchParams(search).has('code')) return { kind: 'pkce' };
  return null;
}
export const authLink: AuthLink | null = isConfigured ? takeAuthLink() : null;

export const supabase: SupabaseClient | null = isConfigured
  ? createClient(url!, anonKey!, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      global: { headers: { 'x-client-info': `pk-smart-attendance/${__APP_VERSION__}` }, ...(isSandbox ? { fetch: sandboxFetch } : isVipDemo ? { fetch: vipDemoFetch } : {}) },
    })
  : null;

export function sb(): SupabaseClient {
  if (!supabase) throw new Error(secretKeyRejected
    ? 'ตั้งค่าคีย์ไม่ถูกต้อง: ห้ามใช้ Secret/service_role key ที่หน้าเว็บ ให้ใช้ Publishable key'
    : 'ยังไม่ได้ตั้งค่า Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY)');
  return supabase;
}

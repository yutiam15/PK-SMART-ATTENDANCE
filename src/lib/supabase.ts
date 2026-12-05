import { createClient, type SupabaseClient } from '@supabase/supabase-js';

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

export const supabase: SupabaseClient | null = isConfigured
  ? createClient(url!, anonKey!, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      global: { headers: { 'x-client-info': `pk-smart-attendance/${__APP_VERSION__}` } },
    })
  : null;

export function sb(): SupabaseClient {
  if (!supabase) throw new Error(secretKeyRejected
    ? 'ตั้งค่าคีย์ไม่ถูกต้อง: ห้ามใช้ Secret/service_role key ที่หน้าเว็บ ให้ใช้ Publishable key'
    : 'ยังไม่ได้ตั้งค่า Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY)');
  return supabase;
}

// Supabase Edge Function: device-auth (Deno) — คำสั่ง 029/2569 ป้องกันการลงเวลาแทนกันด้วยโทรศัพท์เครื่องเดียวกัน
// Deploy: GitHub Actions "Deploy Edge Function" (เลือก function = device-auth)
// Secrets: ALLOWED_ORIGIN=https://yutiam15.github.io (ใช้ร่วมกับ admin-invite-user) · WEBAUTHN_RP_ID (ไม่บังคับ: ค่าเริ่มต้น = hostname ของ ALLOWED_ORIGIN)
//   (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY มีให้อัตโนมัติใน Edge Runtime)
// ตรรกะอยู่ใน handler.ts / webauthn.ts (ทดสอบอัตโนมัติใน tests/unit/edge-device-auth.test.ts และ tests/e2e/device-binding.spec.ts)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { makeHandler } from './handler.ts';
import { supabaseStore } from './store.ts';

const url = Deno.env.get('SUPABASE_URL') ?? '';
const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false } });
const anon = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? '', { auth: { persistSession: false } });

Deno.serve(makeHandler({
  env: (k) => Deno.env.get(k),
  verifyJwt: async (jwt) => { const { data, error } = await anon.auth.getUser(jwt); return error ? null : data.user?.id ?? null; },
  store: supabaseStore(service),
}));

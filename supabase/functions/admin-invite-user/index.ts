// Supabase Edge Function: admin-invite-user  (Deno)
// เชิญบุคลากร / ระงับ-คืนสถานะบัญชีใน Supabase Auth — ใช้ Service Role Key "ฝั่งเซิร์ฟเวอร์เท่านั้น"
// Deploy: GitHub Actions "Deploy Edge Function" (ดู DEPLOYMENT_GUIDE.md) หรือ supabase functions deploy admin-invite-user
// Secrets: ALLOWED_ORIGIN=https://yutiam15.github.io  ALLOWED_REDIRECT_PREFIX=https://yutiam15.github.io/PK-SMART-ATTENDANCE/
//   (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY มีให้อัตโนมัติใน Edge Runtime)
// ตรรกะทั้งหมดอยู่ใน handler.ts (ทดสอบอัตโนมัติใน tests/unit/edge-admin-invite.test.ts)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { makeHandler } from './handler.ts';

Deno.serve(makeHandler({ env: (k) => Deno.env.get(k), createClient }));

#!/usr/bin/env node
// สร้างบัญชีสาธิตใน Supabase Auth ของ "Demo Project" เท่านั้น (ห้ามรันกับ Production)
// ใช้: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DEMO_PASSWORD=... node scripts/create-demo-users.mjs
// จากนั้นรัน supabase/seed/00_demo_org.sql และ 10_boundary_TH-17.sql ใน SQL Editor
// * Service Role Key ใช้ในเครื่องผู้พัฒนาเท่านั้น ห้าม commit ห้ามใส่ใน Frontend
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DEMO_PASSWORD } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !DEMO_PASSWORD) {
  console.error('ต้องกำหนด SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY และ DEMO_PASSWORD (อย่างน้อย 10 ตัว มีตัวอักษรและตัวเลข)');
  process.exit(1);
}
const users = [
  ['00000000-0000-4000-a000-000000000001', 'admin@demo.pksa.invalid'],
  ['00000000-0000-4000-a000-000000000002', 'director@demo.pksa.invalid'],
  ['00000000-0000-4000-a000-000000000003', 'hr@demo.pksa.invalid'],
  ['00000000-0000-4000-a000-000000000004', 'staff1@demo.pksa.invalid'],
  ['00000000-0000-4000-a000-000000000005', 'staff2@demo.pksa.invalid'],
  ['00000000-0000-4000-a000-000000000006', 'staff3@demo.pksa.invalid'],
  ['00000000-0000-4000-a000-000000000099', 'other-org@demo.pksa.invalid'],
];
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
for (const [id, email] of users) {
  const { error } = await sb.auth.admin.createUser({ id, email, password: DEMO_PASSWORD, email_confirm: true });
  console.log(error ? `✗ ${email}: ${error.message}` : `✓ ${email}`);
}

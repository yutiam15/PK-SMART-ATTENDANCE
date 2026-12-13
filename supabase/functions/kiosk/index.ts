// Supabase Edge Function: kiosk (Deno) — จุดลงเวลาด้วยเครื่องกลางของสำนักงาน
// ไม่มี Session ผู้ใช้บนเครื่องกลาง → Deploy แบบ --no-verify-jwt · ยืนยันด้วยลายมือชื่อกุญแจเครื่องกลางที่ลงทะเบียน + รหัสบุคลากร + PIN
// Secrets: ALLOWED_ORIGIN (ใช้ร่วมกับ device-auth) · SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_DB_URL มีให้อัตโนมัติใน Edge Runtime
// ตรรกะอยู่ใน ../device-auth/handler.ts (makeKioskHandler) — ทดสอบใน tests/unit/edge-kiosk.test.ts และ tests/e2e/kiosk.spec.ts
import { createClient } from 'npm:@supabase/supabase-js@2';
import postgres from 'npm:postgres@3';
import { makeKioskHandler } from '../device-auth/handler.ts';
import { supabaseStore } from '../device-auth/store.ts';

const service = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false } });
const sql = postgres(Deno.env.get('SUPABASE_DB_URL') ?? '', { max: 1, prepare: false, idle_timeout: 20 });

Deno.serve(makeKioskHandler({
  env: (k) => Deno.env.get(k),
  store: supabaseStore(service, async (i) => {
    // สิทธิ์ต่ำสุด: ธุรกรรมเดียว ลดบทบาทเป็น service_role (เรียกได้เฉพาะ kiosk_record) + จำกัดเวลา — ไม่ใช้สิทธิ์ postgres ทำงาน
    return await sql.begin(async (tx) => {
      await tx`set local role service_role`;
      await tx`set local statement_timeout = '15s'`;
      const rows = await tx`select device_guard.kiosk_record(${i.kiosk_id}::uuid, ${i.challenge_id}::uuid, ${i.user_id}::uuid, ${i.event_type}, ${i.latitude}::float8,
        ${i.longitude}::float8, ${i.accuracy}::float8, ${i.position_timestamp}::timestamptz, ${i.client_time}::timestamptz, ${i.idempotency_key}) as r`;
      return rows[0].r as Record<string, unknown>;
    }) as Record<string, unknown>;
  }),
}));

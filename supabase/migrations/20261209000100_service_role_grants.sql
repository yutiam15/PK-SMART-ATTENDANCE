-- v1.0.1 hotfix: สิทธิ์ขั้นต่ำของ service_role ที่ Edge Function admin-invite-user ต้องใช้
-- โครงการ Supabase รุ่นใหม่ไม่ให้สิทธิ์ตารางใน public แก่ service_role โดยอัตโนมัติ
-- (ตรวจพบ 9 ธ.ค. 2569: has_table_privilege = false ทุกตาราง → Edge Function ตอบ 403 แม้ผู้เรียกเป็น SYSTEM_ADMIN)
-- รันซ้ำได้ (GRANT เป็น idempotent) · ไม่ให้สิทธิ์ anon/authenticated เพิ่ม · ไม่แตะ RLS
grant usage on schema public to service_role;
grant select on public.profiles, public.user_roles, public.system_settings to service_role;
grant insert on public.audit_logs to service_role;

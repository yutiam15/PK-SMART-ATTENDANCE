-- PK Smart Attendance — ให้ Edge Function admin-invite-user แก้อีเมลบุคลากรที่เชิญแล้วได้
-- (กรณีอีเมลหน่วยงานรับอีเมลจากระบบไม่ได้ → ผู้ดูแลระบบเปลี่ยนเป็นอีเมลส่วนตัว แล้วส่งลิงก์ตั้งรหัสผ่านใหม่)
-- ให้สิทธิ์ service_role แก้ "เฉพาะคอลัมน์ email" ของ profiles เท่านั้น — ไม่เพิ่มฟังก์ชัน ไม่แตะ RLS
-- ตัวตรวจสิทธิ์ผู้เรียก (SYSTEM_ADMIN ที่ ACTIVE · หน่วยงานเดียวกัน) อยู่ใน Edge Function · trigger audit_profiles บันทึกการแก้ไขตามเดิม
-- รันซ้ำได้ (GRANT ซ้ำไม่มีผล)
grant update (email) on public.profiles to service_role;

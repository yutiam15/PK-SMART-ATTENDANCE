-- =====================================================================
-- PK Smart Attendance v1.0.1 — ตัวเลือกกำหนดผู้ดูแลระบบ (SYSTEM_ADMIN)  ** เจ้าของโครงการเลือกเอง **
-- ห้ามรันทั้งไฟล์ · เลือกรัน "ทางเลือก A" หรือ "ทางเลือก B" อย่างใดอย่างหนึ่ง หลังรัน 02_apply + 03_postcheck ผ่านแล้ว
-- เหตุผล: v1.0.1 แยกค่าเชิงเทคนิค (ต้องเป็น SYSTEM_ADMIN) ออกจากค่าเชิงนโยบาย (ต้องเป็น DIRECTOR)
--         ปัจจุบัน DIR001 มีเฉพาะ DIRECTOR (+EMPLOYEE) จึงยังแก้ค่าเชิงเทคนิค/จัดการบัญชีผู้ใช้ไม่ได้
-- ทุกทางเลือก: ไม่ลบบัญชี ไม่ลบสิทธิ์เดิม ไม่แก้พิกัด · บันทึก audit_logs ทุกครั้ง · ย้อนกลับได้ (ท้ายไฟล์)
-- =====================================================================

-- ---------------------------------------------------------------------
-- ขั้น 0 (อ่านอย่างเดียว) ตรวจสภาพก่อนเลือก
-- ---------------------------------------------------------------------
select p.employee_code, p.status, array_agg(r.role order by r.role) as roles,
       (select count(*) from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified') as mfa_factors
from public.profiles p left join public.user_roles r on r.user_id = p.id
where p.employee_code = 'DIR001' group by p.id, p.employee_code, p.status;
-- คาดหวัง: 1 แถว · status = ACTIVE · roles = {DIRECTOR,EMPLOYEE} (หรือมี SYSTEM_ADMIN อยู่แล้ว → ไม่ต้องทำไฟล์นี้)

-- =====================================================================
-- ทางเลือก A — ให้ DIR001 เป็น SYSTEM_ADMIN ด้วย (ง่ายที่สุด · เหมาะกับหน่วยงานเล็ก)
-- ข้อพิจารณา: ผู้อำนวยการถือทั้งสิทธิ์อนุมัติและสิทธิ์ผู้ดูแลระบบ (ไม่แยกหน้าที่) · ควรเปิด MFA
-- =====================================================================
-- begin;
-- insert into public.user_roles (organization_id, user_id, role, granted_by)
-- select p.organization_id, p.id, 'SYSTEM_ADMIN', p.id
-- from public.profiles p where p.employee_code = 'DIR001' and p.status = 'ACTIVE'
-- on conflict (user_id, role) do nothing;
-- insert into public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, details)
-- select p.organization_id, null, 'ROLE_GRANTED', 'user_roles', p.id::text,
--        jsonb_build_object('role','SYSTEM_ADMIN','via','SQL bootstrap v1.0.1 option A','approved_by_owner',true)
-- from public.profiles p where p.employee_code = 'DIR001';
-- commit;

-- =====================================================================
-- ทางเลือก B — แยกบัญชีผู้ดูแลระบบ (แนะนำตามหลักแบ่งแยกหน้าที่)
-- ขั้น B1: Supabase Dashboard ▸ Authentication ▸ Users ▸ Add user ▸ Create new user
--          (อีเมลผู้ดูแลระบบจริง · ตั้งรหัสผ่านแข็งแรง · ติ๊ก Auto Confirm User) แล้วคัดลอก User UID
-- ขั้น B2: แทนค่า <ADMIN_UID> <ADMIN_EMAIL> <รหัส> <ชื่อ> <สกุล> ด้านล่าง แล้วรัน
-- =====================================================================
-- begin;
-- insert into public.profiles (id, organization_id, employee_code, first_name, last_name, position, email, status)
-- select '<ADMIN_UID>'::uuid, d.organization_id, '<รหัส เช่น ADM001>', '<ชื่อ>', '<สกุล>', 'ผู้ดูแลระบบ', '<ADMIN_EMAIL>', 'ACTIVE'
-- from public.profiles d where d.employee_code = 'DIR001';   -- หน่วยงานเดียวกับผู้อำนวยการ
-- insert into public.user_roles (organization_id, user_id, role, granted_by)
-- select p.organization_id, p.id, r.role::public.app_role, (select id from public.profiles where employee_code = 'DIR001')
-- from public.profiles p cross join (values ('SYSTEM_ADMIN'), ('EMPLOYEE')) r(role)
-- where p.id = '<ADMIN_UID>'::uuid
-- on conflict (user_id, role) do nothing;
-- insert into public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, details)
-- select p.organization_id, null, 'ROLE_GRANTED', 'user_roles', p.id::text,
--        jsonb_build_object('role','SYSTEM_ADMIN','via','SQL bootstrap v1.0.1 option B','approved_by_owner',true)
-- from public.profiles p where p.id = '<ADMIN_UID>'::uuid;
-- commit;

-- ---------------------------------------------------------------------
-- ตรวจผล (อ่านอย่างเดียว) — คาดหวัง: พบบัญชีที่มี SYSTEM_ADMIN อย่างน้อย 1 บัญชี สถานะ ACTIVE
-- ---------------------------------------------------------------------
select p.employee_code, p.status, r.role, r.granted_at
from public.user_roles r join public.profiles p on p.id = r.user_id
where r.role = 'SYSTEM_ADMIN';

-- ---------------------------------------------------------------------
-- ย้อนกลับ (ถ้าต้องการถอนสิทธิ์) — เปลี่ยน <EMPLOYEE_CODE> แล้วรัน
-- ---------------------------------------------------------------------
-- begin;
-- delete from public.user_roles r using public.profiles p
--  where p.id = r.user_id and p.employee_code = '<EMPLOYEE_CODE>' and r.role = 'SYSTEM_ADMIN';
-- insert into public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, details)
-- select p.organization_id, null, 'ROLE_REVOKED', 'user_roles', p.id::text,
--        jsonb_build_object('role','SYSTEM_ADMIN','via','SQL rollback v1.0.1')
-- from public.profiles p where p.employee_code = '<EMPLOYEE_CODE>';
-- commit;

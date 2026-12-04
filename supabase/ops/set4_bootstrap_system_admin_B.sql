-- =====================================================================
-- PK Smart Attendance v1.0.1 — ชุดที่ 4: กำหนดผู้ดูแลระบบ SYSTEM_ADMIN แยกจากผู้อำนวยการ (ทางเลือก B)
-- ทำหลังจาก: ชุดที่ 3 PASS ทุกแถว และสร้างบัญชีใน Authentication → Users แล้ว (คู่มือขั้นที่ 6.1)
-- วิธีใช้: วางทั้งไฟล์ → แก้ 4 บรรทัดในกรอบ ▼ (อีเมล รหัส ชื่อ นามสกุล) → Run
-- สิ่งที่ทำ: สร้างโปรไฟล์ในหน่วยงานเดียวกับ DIR001 + สิทธิ์ SYSTEM_ADMIN และ EMPLOYEE + บันทึก Audit
-- ตัวป้องกัน: หยุดถ้าไม่พบอีเมล, เป็นบัญชี DIR001, อยู่หน่วยงานอื่น, รหัสซ้ำ, ยังไม่ติดตั้ง v1.0.1
-- ไม่ลบ/ไม่ลดสิทธิ์บัญชีใด · ไม่แก้บัญชี DIR001 · รันซ้ำได้ (ไม่สร้างซ้ำ)
-- ผลที่ต้องได้: ตารางแสดง ADM… = "ผู้ดูแลระบบ (ทางเลือก B) ✔" และ DIR001 = "ผู้อำนวยการ"
-- =====================================================================
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-ops-sets.py — ห้ามแก้ด้วยมือ (แก้ที่ supabase/ops/_src แล้วสร้างใหม่)
-- ▼▼▼ แก้ 4 บรรทัดนี้เท่านั้น (ใส่ค่าระหว่างเครื่องหมาย ' ') ▼▼▼
do $$
declare
  v_email text := 'ใส่อีเมลบัญชีผู้ดูแลระบบ';       -- อีเมลที่สร้างไว้ใน Authentication → Users (ขั้นที่ 6.1)
  v_code  text := 'ADM001';                        -- รหัสบุคลากรของผู้ดูแลระบบ (A-Z 0-9 _ - ไม่เกิน 32 ตัว)
  v_first text := 'ใส่ชื่อ';
  v_last  text := 'ใส่นามสกุล';
-- ▲▲▲ ห้ามแก้ส่วนล่างนี้ ▲▲▲
  v_uid uuid; v_dir record; v_prof record; v_n int;
begin
  v_email := lower(trim(v_email));
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or v_first like 'ใส่%' or v_last like 'ใส่%' then
    raise exception 'STOP: ยังไม่ได้แก้อีเมล/ชื่อ/นามสกุล ในส่วนบนของไฟล์';
  end if;
  if v_code !~ '^[A-Za-z0-9_-]{1,32}$' then raise exception 'STOP: รหัสบุคลากรต้องเป็น A-Z 0-9 _ - ไม่เกิน 32 ตัว'; end if;
  if to_regprocedure('app.fallback_day_status(uuid,uuid,date)') is null then
    raise exception 'STOP: ยังไม่ได้ติดตั้ง v1.0.1 (ชุดที่ 2) — ทำชุดที่ 2 และ 3 ให้ผ่านก่อน';
  end if;
  select p.id, p.organization_id, p.email into v_dir from public.profiles p where p.employee_code = 'DIR001' and p.status = 'ACTIVE';
  if not found then raise exception 'STOP: ไม่พบบัญชีผู้อำนวยการ DIR001 สถานะ ACTIVE'; end if;
  select count(*) into v_n from auth.users u where lower(u.email) = v_email;
  if v_n = 0 then raise exception 'STOP: ไม่พบอีเมล % ใน Authentication → Users — สร้างบัญชีก่อน (ขั้นที่ 6.1)', v_email; end if;
  if v_n > 1 then raise exception 'STOP: พบอีเมล % มากกว่า 1 บัญชี', v_email; end if;
  select u.id into v_uid from auth.users u where lower(u.email) = v_email;
  if v_uid = v_dir.id or v_email = lower(coalesce(v_dir.email, '')) then
    raise exception 'STOP: ทางเลือก B ต้องใช้บัญชีแยกจากผู้อำนวยการ (DIR001) — ใช้อีเมลอื่น';
  end if;
  select * into v_prof from public.profiles where id = v_uid;
  if found then
    if v_prof.organization_id <> v_dir.organization_id then raise exception 'STOP: บัญชีนี้เป็นของหน่วยงานอื่น'; end if;
    if v_prof.status <> 'ACTIVE' then raise exception 'STOP: บัญชีนี้สถานะ % (ไม่ใช่ ACTIVE) — ไม่เปลี่ยนให้อัตโนมัติ', v_prof.status; end if;
    raise notice 'มีโปรไฟล์อยู่แล้ว (รหัส %) — ไม่แก้ไขโปรไฟล์ เพิ่มเฉพาะสิทธิ์', v_prof.employee_code;
  else
    if exists (select 1 from public.profiles where organization_id = v_dir.organization_id and employee_code = v_code) then
      raise exception 'STOP: รหัสบุคลากร % ถูกใช้แล้ว — เปลี่ยน v_code', v_code;
    end if;
    insert into public.profiles (id, organization_id, employee_code, first_name, last_name, position, email, status)
    values (v_uid, v_dir.organization_id, v_code, trim(v_first), trim(v_last), 'ผู้ดูแลระบบ', v_email, 'ACTIVE');
  end if;
  insert into public.user_roles (organization_id, user_id, role, granted_by)
  select v_dir.organization_id, v_uid, r.role::public.app_role, v_dir.id
  from (values ('SYSTEM_ADMIN'), ('EMPLOYEE')) r(role)
  on conflict (user_id, role) do nothing;
  insert into public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, details)
  values (v_dir.organization_id, null, 'ADMIN_BOOTSTRAP', 'user_roles', v_uid::text,
          jsonb_build_object('role', 'SYSTEM_ADMIN', 'option', 'B', 'via', 'SQL set 4 v1.0.1', 'approved_by_owner', true));
end $$;

-- ผลตรวจ: บัญชีที่มีสิทธิ์พิเศษทั้งหมด (คาด: ADM… = SYSTEM_ADMIN แยกจาก DIR001 ที่เป็น DIRECTOR)
select p.employee_code as รหัส, p.status as สถานะ, string_agg(r.role::text, ', ' order by r.role) as สิทธิ์,
       case when bool_or(r.role = 'SYSTEM_ADMIN') and bool_or(r.role = 'DIRECTOR') then 'เตือน: ถือทั้งสองสิทธิ์'
            when bool_or(r.role = 'SYSTEM_ADMIN') then 'ผู้ดูแลระบบ (ทางเลือก B) ✔' else 'ผู้อำนวยการ' end as หมายเหตุ
from public.profiles p join public.user_roles r on r.user_id = p.id
where p.id in (select user_id from public.user_roles where role in ('SYSTEM_ADMIN', 'DIRECTOR'))
  and p.organization_id = (select organization_id from public.profiles where employee_code = 'DIR001')
group by p.employee_code, p.status order by 1;

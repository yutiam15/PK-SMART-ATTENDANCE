-- =====================================================================
-- PK Smart Attendance — ผู้อำนวยการลบรายชื่อบุคลากร / ลบพิกัดสำนักงาน (042) — ชุด 042-1: ตรวจความพร้อม + สำเนาจุดย้อนกลับ backup_042
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- ผลที่ต้องได้: ตาราง 5 แถว B00–B04 "ผ่าน" ทุกแถว · ถ้าขึ้น Error "STOP: ..." ให้หยุด (ไม่มีการเปลี่ยนแปลงใด)
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-042-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================
do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.office_locations') is null or to_regclass('public.organizations') is null then
    raise exception 'STOP: ไม่ใช่โปรเจกต์ PK Smart Attendance';
  end if;
  if to_regnamespace('field_audit') is null or to_regnamespace('gps_guard') is null then
    raise exception 'STOP: ยังไม่ได้ติดตั้งคำสั่ง 040/041 (ต้องติดตั้งก่อน)';
  end if;
end $$;

-- สำเนาจุดย้อนกลับ (ไม่แตะข้อมูลเดิม · ไม่เปิดผ่าน API) · มีอยู่แล้วจะข้าม · ติดตั้งแล้วจะหยุด (ตรวจและสำเนาในคำสั่งเดียวกัน)
do $$
begin
  if to_regnamespace('director_ops') is not null then
    raise exception 'STOP: ติดตั้ง 042 แล้ว — รันชุด 042-3 ตรวจได้เลย';
  end if;
  if to_regnamespace('backup_042') is null then
    create schema backup_042;
    revoke all on schema backup_042 from public;
    create table backup_042.profiles as table public.profiles;
    create table backup_042.user_roles as table public.user_roles;
    create table backup_042.office_locations as table public.office_locations;
    create table backup_042._meta as select now() as created_at,
      (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')) as functions_public_app,
      (select count(*) from pg_policies where schemaname = 'public') as policies_public,
      (select count(*) from public.attendance_events) as attendance_events;
  end if;
end $$;

with chk(no, item, ok, detail) as (
  select 'B00', 'โปรเจกต์ PK Smart Attendance · ติดตั้ง 040/041 แล้ว · ยังไม่ติดตั้ง 042', true, ''
  union all select 'B01', 'สำเนา backup_042 ครบ (บุคลากร · สิทธิ์ · พิกัดสำนักงาน)',
    (select count(*) from backup_042.profiles) = (select count(*) from public.profiles)
    and (select count(*) from backup_042.user_roles) = (select count(*) from public.user_roles)
    and (select count(*) from backup_042.office_locations) = (select count(*) from public.office_locations),
    (select count(*) from backup_042.profiles)::text || ' · ' || (select count(*) from backup_042.user_roles) || ' · ' || (select count(*) from backup_042.office_locations)
  union all select 'B02', 'สำเนาไม่เปิดผ่าน API (anon/authenticated ใช้ schema backup_042 ไม่ได้)',
    not has_schema_privilege('anon', 'backup_042', 'usage') and not has_schema_privilege('authenticated', 'backup_042', 'usage'), ''
  union all select 'B03', 'ยังไม่มีคอลัมน์ removed_at (ไม่เคยติดตั้งบางส่วน)',
    not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name in ('profiles', 'office_locations') and column_name = 'removed_at'), ''
  union all select 'B04', 'พิกัดสำนักงาน: จำนวนรายการ (ยืนยันแล้ว · รอยืนยัน)', true,
    (select count(*) filter (where is_confirmed) from public.office_locations)::text || ' · ' || (select count(*) filter (where not is_confirmed) from public.office_locations)
)
select no as "ข้อ", item as "รายการตรวจ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;

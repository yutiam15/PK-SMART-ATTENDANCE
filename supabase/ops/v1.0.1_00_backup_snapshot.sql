-- =====================================================================
-- PK Smart Attendance v1.0.1 — สำรองข้อมูลภายในฐานข้อมูล (Snapshot) ก่อนอัปเกรด
-- รันใน Supabase SQL Editor ได้ทันที (ไม่ต้องติดตั้งโปรแกรม) · ใช้เวลาไม่กี่วินาทีสำหรับข้อมูลระดับหน่วยงาน
-- สิ่งที่ทำ: คัดลอกทุกตารางใน public + นิยามฟังก์ชัน/นโยบาย RLS ไปไว้ใน schema "backup_v100"
-- ไม่แก้/ลบข้อมูลเดิม · schema สำรองไม่ถูกเปิดผ่าน API (ตัดสิทธิ์ anon/authenticated ทั้งหมด)
-- ข้อจำกัด: อยู่ในฐานข้อมูลเดียวกัน — ไม่ทดแทนการสำรองนอกระบบ (ดู DATABASE_BACKUP_GUIDE.md)
-- ถ้ามี schema backup_v100 อยู่แล้ว สคริปต์จะหยุด (ไม่เขียนทับสำเนาเดิม)
-- =====================================================================
do $$
declare t record; n int := 0;
begin
  if exists (select 1 from pg_namespace where nspname = 'backup_v100') then
    raise exception 'BACKUP_EXISTS: มี schema backup_v100 อยู่แล้ว — ตรวจสอบ/เปลี่ยนชื่อก่อน (ไม่เขียนทับ)';
  end if;
  execute 'create schema backup_v100';
  for t in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
           where s.nspname = 'public' and c.relkind in ('r','p') order by 1 loop
    execute format('create table backup_v100.%I as table public.%I', t.relname, t.relname);
    n := n + 1;
  end loop;
  create table backup_v100._functions as
    select n.nspname as schema, p.proname as name, pg_get_function_identity_arguments(p.oid) as args,
           pg_get_functiondef(p.oid) as definition, md5(p.prosrc) as fingerprint
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','app') and p.prokind = 'f';
  create table backup_v100._policies as select * from pg_policies where schemaname = 'public';
  create table backup_v100._grants as
    select routine_schema, routine_name, grantee, privilege_type from information_schema.role_routine_grants
    where routine_schema in ('public','app');
  create table backup_v100._meta as select now() as taken_at, n as tables_copied, version() as pg_version;
  execute 'revoke all on schema backup_v100 from public';
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema backup_v100 from anon, authenticated';
    execute 'revoke all on all tables in schema backup_v100 from anon, authenticated';
  end if;
end $$;

-- ตรวจผล: จำนวนแถวต้นฉบับ = จำนวนแถวสำเนา ทุกตาราง (คอลัมน์ same = true ทุกแถว)
select c.relname as table_name,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) n from public.%I', c.relname), false, true, '')))[1]::text::bigint as live_rows,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) n from backup_v100.%I', c.relname), false, true, '')))[1]::text::bigint as backup_rows,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) n from public.%I', c.relname), false, true, '')))[1]::text
     = (xpath('/row/n/text()', query_to_xml(format('select count(*) n from backup_v100.%I', c.relname), false, true, '')))[1]::text as same
from pg_class c join pg_namespace s on s.oid = c.relnamespace
where s.nspname = 'public' and c.relkind in ('r','p')
union all select '_functions', null, (select count(*) from backup_v100._functions), null
union all select '_policies', null, (select count(*) from backup_v100._policies), null
order by 1;

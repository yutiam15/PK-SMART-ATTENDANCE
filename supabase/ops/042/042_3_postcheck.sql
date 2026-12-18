-- =====================================================================
-- PK Smart Attendance — ผู้อำนวยการลบรายชื่อบุคลากร / ลบพิกัดสำนักงาน (042) — ชุด 042-3: ตรวจหลังติดตั้ง (อ่านอย่างเดียว)
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- ผลที่ต้องได้: ตาราง 9 แถว G01–G09 "ผ่าน" ทุกแถว
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-042-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================

with chk(no, item, ok, detail) as (
  select 'G01', 'schema director_ops + ฟังก์ชัน 1 ตัว: SECURITY DEFINER · search_path ว่าง · เรียกผ่าน API ไม่ได้',
    (select count(*) = 1 and bool_and(p.prosecdef) and bool_and(p.proconfig @> array['search_path=""'])
       and bool_and(not has_function_privilege('anon', p.oid, 'execute')) and bool_and(not has_function_privilege('authenticated', p.oid, 'execute'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'director_ops')
    and not has_schema_privilege('authenticated', 'director_ops', 'usage') and not has_schema_privilege('anon', 'director_ops', 'usage'), ''
  union all select 'G02', 'Trigger ครบ 2 ตัว (ตรวจสิทธิ์/ดำเนินการ · ห้ามแก้/ลบบันทึก) และเปิดใช้งาน',
    (select count(*) = 2 from pg_trigger where tgname in ('director_removals_guard', 'director_removals_immutable') and tgenabled = 'O' and not tgisinternal), ''
  union all select 'G03', 'ตาราง director_removals: RLS เปิด · Policy 2 · anon ไม่มีสิทธิ์ · ผู้ใช้เพิ่มได้เฉพาะ 4 ช่อง แก้/ลบไม่ได้',
    (select relrowsecurity from pg_class where oid = 'public.director_removals'::regclass)
    and (select count(*) = 2 from pg_policies where schemaname = 'public' and tablename = 'director_removals')
    and not has_table_privilege('anon', 'public.director_removals', 'select') and not has_table_privilege('anon', 'public.director_removals', 'insert')
    and not has_table_privilege('authenticated', 'public.director_removals', 'update') and not has_table_privilege('authenticated', 'public.director_removals', 'delete')
    and has_column_privilege('authenticated', 'public.director_removals', 'reason', 'insert')
    and not has_column_privilege('authenticated', 'public.director_removals', 'result_mode', 'insert')
    and not has_column_privilege('authenticated', 'public.director_removals', 'created_by', 'insert'), ''
  union all select 'G04', 'คอลัมน์ removed_at/removed_by/removed_reason ครบในบุคลากรและพิกัดสำนักงาน',
    (select count(*) = 6 from information_schema.columns where table_schema = 'public' and table_name in ('profiles', 'office_locations')
       and column_name in ('removed_at', 'removed_by', 'removed_reason')), ''
  union all select 'G05', 'ไม่เพิ่ม/ลดฟังก์ชันใน public/app',
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')) = (select functions_public_app from backup_042._meta),
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app'))::text
      || ' (ก่อนติดตั้ง ' || (select functions_public_app from backup_042._meta) || ')'
  union all select 'G06', 'Policy เดิมครบ (+2 ของตารางใหม่) · RLS ตารางหลักยังเปิด',
    (select count(*) from pg_policies where schemaname = 'public') = (select policies_public from backup_042._meta) + 2
    and (select bool_and(relrowsecurity) from pg_class where oid in ('public.profiles'::regclass, 'public.office_locations'::regclass, 'public.attendance_events'::regclass)),
    (select count(*) from pg_policies where schemaname = 'public')::text || ' (ก่อนติดตั้ง ' || (select policies_public from backup_042._meta) || ')'
  union all select 'G07', 'ข้อมูลเดิมไม่หาย: บุคลากรและพิกัดในสำเนาทุกรายการยังอยู่ หรือถูกผอ.ลบโดยมีบันทึก · การลงเวลาไม่ลดลง',
    not exists (select 1 from backup_042.profiles b where not exists (select 1 from public.profiles x where x.id = b.id)
                  and not exists (select 1 from public.director_removals r where r.target_kind = 'PERSON' and r.target_id = b.id and r.result_mode = 'DELETED'))
    and not exists (select 1 from backup_042.office_locations b where not exists (select 1 from public.office_locations x where x.id = b.id)
                  and not exists (select 1 from public.director_removals r where r.target_kind = 'OFFICE' and r.target_id = b.id and r.result_mode = 'DELETED'))
    and (select count(*) from public.attendance_events) >= (select attendance_events from backup_042._meta),
    (select count(*) from public.profiles)::text || ' · ' || (select count(*) from public.office_locations) || ' · ' || (select count(*) from public.attendance_events)
  union all select 'G08', 'ระบบ 040 (GPS) และ 041 (ออกตรวจ) ยังครบ',
    (select count(*) = 7 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gps_guard')
    and (select count(*) = 2 from pg_trigger where tgname in ('attendance_events_field_audit', 'attendance_daily_summary_field_audit') and tgenabled = 'O'), ''
  union all select 'G09', 'สิทธิ์ลบบัญชีเข้าระบบ (auth.users) ของเจ้าของฟังก์ชัน — ถ้าไม่มี ระบบจะ "นำออก" แทนการลบถาวร', true,
    case when has_table_privilege((select pg_get_userbyid(p.proowner) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                    where n.nspname = 'director_ops' limit 1), 'auth.users', 'delete')
         then 'ลบได้' else 'ลบไม่ได้ (ใช้วิธีนำออก)' end
)
select no as "ข้อ", item as "รายการตรวจ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;

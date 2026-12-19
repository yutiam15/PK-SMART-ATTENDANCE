-- =====================================================================
-- PK Smart Attendance — ระบบปฏิบัติงานนอกเวลาราชการ (OT) (043) — ชุด 043-3: ตรวจหลังติดตั้ง (อ่านอย่างเดียว)
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- ผลที่ต้องได้: ตาราง 10 แถว G01–G10 "ผ่าน" ทุกแถว
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-043-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================

with chk(no, item, ok, detail) as (
  select 'G01', 'schema ot: ฟังก์ชัน 12 ตัว SECURITY DEFINER · search_path ว่าง · anon เรียกไม่ได้ · ผู้ใช้เรียกได้เฉพาะตัวช่วยสิทธิ์/คำนวณ 4 ตัว',
    (select count(*) = 12 and bool_and(p.prosecdef) and bool_and(p.proconfig @> array['search_path=""'])
       and bool_and(not has_function_privilege('anon', p.oid, 'execute'))
       and count(*) filter (where has_function_privilege('authenticated', p.oid, 'execute')) = 4
       and bool_and(p.proname in ('can_manage', 'can_view_org', 'can_certify', 'day_pieces') or not has_function_privilege('authenticated', p.oid, 'execute'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ot')
    and not has_schema_privilege('anon', 'ot', 'usage'), ''
  union all select 'G02', 'ตาราง OT 6 ตาราง: RLS เปิด · anon ไม่มีสิทธิ์ · ผู้ใช้แก้/ลบรายการลงเวลาและการรับรองไม่ได้',
    (select count(*) = 6 and bool_and(c.relrowsecurity) and bool_and(not has_table_privilege('anon', c.oid, 'select'))
     from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('ot_settings', 'ot_orders', 'ot_slots', 'ot_members', 'ot_events', 'ot_reviews') and c.relkind = 'r')
    and not has_table_privilege('authenticated', 'public.ot_events', 'update') and not has_table_privilege('authenticated', 'public.ot_events', 'delete')
    and not has_table_privilege('authenticated', 'public.ot_reviews', 'update') and not has_table_privilege('authenticated', 'public.ot_reviews', 'delete'), ''
  union all select 'G03', 'Policy ของตาราง OT ครบ 16',
    (select count(*) = 16 from pg_policies where schemaname = 'public' and tablename in ('ot_settings', 'ot_orders', 'ot_slots', 'ot_members', 'ot_events', 'ot_reviews')),
    (select count(*) from pg_policies where schemaname = 'public' and tablename in ('ot_settings', 'ot_orders', 'ot_slots', 'ot_members', 'ot_events', 'ot_reviews'))::text
  union all select 'G04', 'Trigger OT 15 ตัวเปิดใช้งาน (ตรวจเงื่อนไข · บัตรผ่าน · ห้ามแก้ย้อนหลัง · Audit)',
    (select count(*) = 15 and bool_and(t.tgenabled = 'O') from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where not t.tgisinternal and c.relname in ('ot_settings', 'ot_orders', 'ot_slots', 'ot_members', 'ot_events', 'ot_reviews')),
    (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and c.relname in ('ot_settings', 'ot_orders', 'ot_slots', 'ot_members', 'ot_events', 'ot_reviews'))::text
  union all select 'G05', 'วิว OT 3 วิวใช้สิทธิ์ของผู้เรียก (security_invoker) · anon ไม่มีสิทธิ์',
    (select count(*) = 3 and bool_and(c.reloptions @> array['security_invoker=on']) and bool_and(not has_table_privilege('anon', c.oid, 'select'))
     from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('ot_records', 'ot_record_days', 'ot_daily_totals') and c.relkind = 'v'), ''
  union all select 'G06', 'ไม่เพิ่ม/ลดฟังก์ชันใน public/app',
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')) = (select functions_public_app from backup_043._meta),
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app'))::text
      || ' (ก่อนติดตั้ง ' || (select functions_public_app from backup_043._meta) || ')'
  union all select 'G07', 'Policy เดิมครบ (+16 ของ OT) · RLS ตารางหลักยังเปิด',
    (select count(*) from pg_policies where schemaname = 'public') = (select policies_public from backup_043._meta) + 16
    and (select bool_and(relrowsecurity) from pg_class where oid in ('public.profiles'::regclass, 'public.attendance_events'::regclass, 'public.device_passes'::regclass)),
    (select count(*) from pg_policies where schemaname = 'public')::text || ' (ก่อนติดตั้ง ' || (select policies_public from backup_043._meta) || ')'
  union all select 'G08', 'ข้อมูลเดิมไม่หาย: การลงเวลา · บัตรผ่าน · คำท้าอุปกรณ์ ไม่ลดลง · ข้อจำกัดอุปกรณ์รับ OT_START/OT_END เพิ่ม (ค่าเดิมใช้ได้)',
    (select count(*) from public.attendance_events) >= (select attendance_events from backup_043._meta)
    and (select count(*) from public.device_passes) >= (select device_passes from backup_043._meta)
    and (select count(*) from public.device_challenges) >= (select device_challenges from backup_043._meta)
    and (select count(*) = 2 and bool_and(pg_get_constraintdef(oid) = $d$CHECK ((event_type = ANY (ARRAY['CHECK_IN'::text, 'CHECK_OUT'::text, 'OT_START'::text, 'OT_END'::text])))$d$) from pg_constraint where conname in ('device_challenges_event_type_check', 'device_passes_event_type_check')),
    (select count(*) from public.attendance_events)::text || ' · ' || (select count(*) from public.device_passes) || ' · ' || (select count(*) from public.device_challenges)
  union all select 'G09', 'ระบบ 040 (GPS) · 041 (ออกตรวจ) · 042 (ผอ.ลบรายชื่อ) ยังครบ',
    (select count(*) = 7 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gps_guard')
    and (select count(*) = 2 from pg_trigger where tgname in ('attendance_events_field_audit', 'attendance_daily_summary_field_audit') and tgenabled = 'O')
    and (select count(*) = 2 from pg_trigger where tgname in ('director_removals_guard', 'director_removals_immutable') and tgenabled = 'O'), ''
  union all select 'G10', 'ระบบ OT ยังปิดอยู่ (ไม่มีหน่วยงานใดเปิด) — ผอ.เปิดเองหลังยืนยันระเบียบ',
    not exists (select 1 from public.ot_settings where enabled),
    (select count(*) from public.ot_settings where enabled)::text || ' หน่วยงานที่เปิด'
)
select no as "ข้อ", item as "รายการตรวจ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;

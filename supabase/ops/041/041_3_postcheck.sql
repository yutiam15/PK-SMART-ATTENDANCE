-- =====================================================================
-- PK Smart Attendance — คำสั่ง 039/2569 + 041/2569 (ออกตรวจ ณ หน่วยรับตรวจ) — ชุด 041-3: ตรวจหลังติดตั้ง (อ่านอย่างเดียว)
-- วิธีใช้: รันหลังชุด 041-2 · วางทั้งไฟล์ → Run → ส่งตารางผล
-- ผลที่ต้องได้: ตาราง 12 แถว G01–G12 "ผ่าน" ทุกแถว
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-041-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================

with exp_dep(fn, md5) as (values
  ('app.effective_event', '1287a680438185a1176a742aad346200'),
  ('app.recompute_daily_summary', '70bd7fbf0f2ab4c1bafabf8941bbe7b7'),
  ('public.get_dashboard', 'a2ec3d8db03c3640b3b9f30f37e62ec1'),
  ('public.get_report', 'cfd82737e414bfdc286b7c82758a4de6')),
chk(no, item, ok, detail) as (
  select 'G01', 'schema field_audit + ฟังก์ชัน 2 ตัว: search_path ว่าง · ไม่มีใครเรียกผ่าน API ได้',
    (select count(*) = 2 and bool_and(p.proconfig @> array['search_path=""']) and bool_and(not has_function_privilege('anon', p.oid, 'execute'))
       and bool_and(not has_function_privilege('authenticated', p.oid, 'execute'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'field_audit')
    and not has_schema_privilege('authenticated', 'field_audit', 'usage') and not has_schema_privilege('anon', 'field_audit', 'usage'), ''
  union all select 'G02', 'Trigger 039/041 ครบ 2 ตัว และเปิดใช้งาน',
    (select count(*) = 2 from pg_trigger where tgname in ('attendance_events_field_audit', 'attendance_daily_summary_field_audit') and tgenabled = 'O' and not tgisinternal), ''
  union all select 'G03', 'สถานะรายวันใหม่ FIELD_AUDIT / FIELD_AUDIT_REVIEW',
    (select count(*) = 2 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'attendance_status' and e.enumlabel in ('FIELD_AUDIT', 'FIELD_AUDIT_REVIEW')), ''
  union all select 'G04', 'ระบบ GPS ขัดข้อง (040) ยังครบ: ฟังก์ชัน 7 · Trigger 8 เปิดใช้งาน',
    (select count(*) = 7 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gps_guard')
    and (select count(*) = 8 from pg_trigger t join pg_proc p on p.oid = t.tgfoid join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname = 'gps_guard' or t.tgname = 'audit_gps_fallback_requests') and t.tgenabled = 'O' and not t.tgisinternal), ''
  union all select 'G05', 'ไม่เพิ่ม/ลดฟังก์ชันใน public/app',
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')) = (select functions_public_app from backup_041._meta),
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app'))::text
      || ' (ก่อนติดตั้ง ' || (select functions_public_app from backup_041._meta) || ')'
  union all select 'G06', 'Policy เดิมเท่าก่อนติดตั้ง · RLS ตารางลงเวลา/สรุปยังเปิด',
    (select count(*) from pg_policies where schemaname = 'public') = (select policies_public from backup_041._meta)
    and (select bool_and(relrowsecurity) from pg_class where oid in ('public.attendance_events'::regclass, 'public.attendance_daily_summary'::regclass)),
    (select count(*) from pg_policies where schemaname = 'public')::text
  union all select 'G07', 'ฟังก์ชันเดิมที่ 041 ใช้ไม่ถูกแก้ (4)',
    not exists (select 1 from exp_dep e where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname || '.' || p.proname = e.fn and md5(regexp_replace(p.prosrc, E'\r\n?', E'\n', 'g')) = e.md5)), 'ตรง'
  union all select 'G08', 'ข้อมูลลงเวลาเดิมไม่หายและไม่ถูกแก้ (เทียบ backup_041)',
    not exists (select * from backup_041.attendance_events except select * from public.attendance_events),
    'attendance_events ต่าง ' || (select count(*) from (select * from backup_041.attendance_events except select * from public.attendance_events) x)
  union all select 'G09', 'สรุปรายวันวันก่อนหน้าที่ไม่มีรายการออกตรวจ ไม่เปลี่ยน',
    not exists (select * from (select user_id, work_date, attendance_status::text, check_in_at, check_out_at from backup_041.attendance_daily_summary
                  except select user_id, work_date, attendance_status::text, check_in_at, check_out_at from public.attendance_daily_summary) d
                where d.work_date < (now() at time zone 'Asia/Bangkok')::date
                  and not exists (select 1 from public.attendance_events e where e.user_id = d.user_id and e.work_date = d.work_date and e.work_type = 'AUDIT_FIELD')), ''
  union all select 'G10', 'วันที่ออกตรวจทั้งวัน ไม่เหลือสถานะมาสาย/ออกก่อน',
    not exists (select 1 from public.attendance_daily_summary s
                 where s.attendance_status::text in ('LATE', 'EARLY_LEAVE', 'LATE_AND_EARLY_LEAVE')
                   and exists (select 1 from public.attendance_events e where e.user_id = s.user_id and e.work_date = s.work_date and e.work_type = 'AUDIT_FIELD')
                   and not exists (select 1 from public.attendance_events e where e.user_id = s.user_id and e.work_date = s.work_date
                                     and e.work_type <> 'AUDIT_FIELD' and e.approval_status::text <> 'REJECTED')), ''
  union all select 'G11', 'วันออกตรวจ: สถานะก่อน → หลัง (ข้อมูลประกอบ ไม่มีชื่อบุคคล)', true,
    coalesce((select string_agg(b || '→' || a || ' ' || n, '; ' order by b, a) from (
       select coalesce(o.attendance_status::text, '-') b, s.attendance_status::text a, count(*) n
         from public.attendance_daily_summary s left join backup_041.attendance_daily_summary o using (user_id, work_date)
        where exists (select 1 from public.attendance_events e where e.user_id = s.user_id and e.work_date = s.work_date and e.work_type = 'AUDIT_FIELD')
        group by 1, 2) x), 'ไม่มี')
  union all select 'G12', 'คำขอ GPS ขัดข้องที่รอพิจารณา ยังเป็น "รอพิจารณา" (ไม่นับเป็นลงเวลาสำเร็จ)',
    not exists (select 1 from public.correction_requests c join public.attendance_daily_summary s on s.user_id = c.user_id and s.work_date = c.work_date
                 where c.request_type::text = 'GPS_UNAVAILABLE' and c.status::text = 'PENDING' and s.attendance_status::text not in ('PENDING_REVIEW', 'ON_LEAVE')),
    (select count(*) || ' รายการรอพิจารณา' from public.correction_requests where request_type::text = 'GPS_UNAVAILABLE' and status::text = 'PENDING')
)
select no as "ข้อ", item as "รายการ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;

-- =====================================================================
-- PK Smart Attendance — คำสั่ง 040/2569 — ชุด 040-3: ตรวจหลังติดตั้ง (อ่านอย่างเดียว)
-- วิธีใช้: SQL Editor → New query → วางทั้งไฟล์ → Run → คัดลอกตารางผลส่งให้ผู้ตรวจ
-- ผลที่ต้องได้: ทุกแถว "ผ่าน" (แถวที่เป็นข้อมูลประกอบจะ "ผ่าน" เสมอ)
-- ถ้าแถวใด "ไม่ผ่าน": หยุด · ห้าม Merge/Deploy หน้าเว็บ · แจ้งผู้ตรวจ (พิจารณาชุด 040-9 ย้อนกลับ)
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-040-ops.py — ห้ามแก้ด้วยมือ
-- =====================================================================

with exp_dep(sig, md5) as (values
    ('app.audit(p_org uuid, p_action text, p_entity_type text, p_entity_id text, p_details jsonb)', 'b2b7042522f1942cb81c8d950e01e7f4'),
    ('app.audit_row_change()', '92aa1213cdfc2a99599fc3289e14a624'),
    ('app.can_approve_for(p_subject_user uuid)', '54dc32d55a702a74660f0b0892e46814'),
    ('app.current_org_id()', '6d6d67c50431bce7c790eff7902f7682'),
    ('app.effective_event(p_user uuid, p_date date, p_type attendance_event_type)', '1287a680438185a1176a742aad346200'),
    ('app.is_staff_viewer()', '454ff7791788fcce898fc2bdb25eb6e0'),
    ('app.recompute_daily_summary(p_user uuid, p_date date)', '70bd7fbf0f2ab4c1bafabf8941bbe7b7'),
    ('app.server_now()', 'e458914a93bf2f3a40802d487544971c'),
    ('public.cancel_correction_request(p_id uuid)', '5952c17b6635748199284a9bb01e4df7'),
    ('public.decide_correction_request(p_id uuid, p_decision text, p_reason text)', '25a8d44f1a052108fb618e3cb9ff4705'),
    ('public.submit_correction_request(p_work_date date, p_request_type text, p_requested_event_type text, p_requested_time timestamp with time zone, p_requested_work_type text, p_requested_work_detail text, p_reason text, p_evidence_note text, p_target_event_id uuid)', '9fa14c0232337c3df976f76c32d1b513')
), live_dep as (
  select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as sig,
         md5(regexp_replace(p.prosrc, E'\r\n?', E'\n', 'g')) as md5
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')), exp_sec(sig, sec) as (values
    ('gps_guard.after_fallback_insert()', 'secdef=true; config=search_path=""; execute='),
    ('gps_guard.before_failure_report()', 'secdef=true; config=search_path=""; execute='),
    ('gps_guard.before_fallback_certify()', 'secdef=true; config=search_path=""; execute='),
    ('gps_guard.before_fallback_insert()', 'secdef=true; config=search_path=""; execute='),
    ('gps_guard.correction_after()', 'secdef=true; config=search_path=""; execute='),
    ('gps_guard.correction_guard()', 'secdef=true; config=search_path=""; execute='),
    ('gps_guard.day_status()', 'secdef=true; config=search_path=""; execute=')
),
live_sec(sig, sec) as (select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
  concat_ws('; ', 'secdef=' || p.prosecdef, 'config=' || coalesce(array_to_string(p.proconfig, ','), ''),
    'execute=' || coalesce((select string_agg(g, ',' order by g) from (
       select case a.grantee when 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end g
       from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE') x
     where g in ('PUBLIC', 'anon', 'authenticated')), ''))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gps_guard'),
exp_col(k, cols) as (values
    ('gps_failure_reports.INSERT', 'attempts,best_accuracy_m,error_code,event_type,is_pwa,organization_id,permission_state,platform'),
    ('gps_fallback_requests.INSERT', 'attempts,best_accuracy_m,error_code,event_type,evidence_note,idempotency_key,is_pwa,organization_id,permission_state,platform,reason,work_detail,work_type'),
    ('gps_fallback_requests.UPDATE', 'certified_basis,certified_evidence,certified_reason')
),
live_col(k, cols) as (select table_name||'.'||privilege_type, string_agg(column_name, ',' order by column_name)
  from information_schema.column_privileges
 where grantee = 'authenticated' and table_schema = 'public' and table_name in ('gps_failure_reports','gps_fallback_requests')
   and privilege_type in ('INSERT','UPDATE') group by 1),
diff as (
  select 'attendance_events' as t, true as strict,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) n from (select %1$s from backup_040.attendance_events except all select %1$s from public.attendance_events) z', (select string_agg(quote_ident(a.attname), ',' order by a.attnum) from pg_attribute a where a.attrelid = 'backup_040.attendance_events'::regclass and a.attnum > 0 and not a.attisdropped)), false, true, '')))[1]::text::bigint as n
  union all
  select 'audit_logs' as t, true as strict,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) n from (select %1$s from backup_040.audit_logs except all select %1$s from public.audit_logs) z', (select string_agg(quote_ident(a.attname), ',' order by a.attnum) from pg_attribute a where a.attrelid = 'backup_040.audit_logs'::regclass and a.attnum > 0 and not a.attisdropped)), false, true, '')))[1]::text::bigint as n
  union all
  select 'approval_records' as t, true as strict,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) n from (select %1$s from backup_040.approval_records except all select %1$s from public.approval_records) z', (select string_agg(quote_ident(a.attname), ',' order by a.attnum) from pg_attribute a where a.attrelid = 'backup_040.approval_records'::regclass and a.attnum > 0 and not a.attisdropped)), false, true, '')))[1]::text::bigint as n
  union all
  select 'correction_requests' as t, false as strict,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) n from (select %1$s from backup_040.correction_requests except all select %1$s from public.correction_requests) z', (select string_agg(quote_ident(a.attname), ',' order by a.attnum) from pg_attribute a where a.attrelid = 'backup_040.correction_requests'::regclass and a.attnum > 0 and not a.attisdropped)), false, true, '')))[1]::text::bigint as n
  union all
  select 'attendance_daily_summary' as t, false as strict,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) n from (select %1$s from backup_040.attendance_daily_summary except all select %1$s from public.attendance_daily_summary) z', (select string_agg(quote_ident(a.attname), ',' order by a.attnum) from pg_attribute a where a.attrelid = 'backup_040.attendance_daily_summary'::regclass and a.attnum > 0 and not a.attisdropped)), false, true, '')))[1]::text::bigint as n
),
chk(no, item, ok, detail) as (
  select 'G01', 'ตารางใหม่ 2 ตาราง + เปิด RLS',
         (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relname in ('gps_failure_reports','gps_fallback_requests') and c.relrowsecurity) = 2, ''
  union all select 'G02', 'ไม่มีคอลัมน์พิกัดในตารางใหม่',
         not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name like 'gps\_%'
                      and column_name ~* '(^|_)(lat|latitude|lng|lon|long|longitude|geom|geog|geometry|coords?|position)($|_)'),
         (select string_agg(table_name || '.' || column_name, ', ') from information_schema.columns where table_schema = 'public' and table_name like 'gps\_%'
           and column_name ~* '(^|_)(lat|latitude|lng|lon|long|longitude|geom|geog|geometry|coords?|position)($|_)')
  union all select 'G03', 'Policy ครบ 5 (gps_fail_ins, gps_fail_read, gps_fb_certify, gps_fb_ins, gps_fb_read)',
         (select array_agg(policyname::text order by policyname) from pg_policies where schemaname = 'public' and tablename like 'gps\_%') = array['gps_fail_ins', 'gps_fail_read', 'gps_fb_certify', 'gps_fb_ins', 'gps_fb_read'],
         (select string_agg(policyname || ':' || cmd, ', ' order by policyname) from pg_policies where schemaname = 'public' and tablename like 'gps\_%')
  union all select 'G04', 'anon ไม่มีสิทธิ์ใดกับตารางใหม่',
         not exists (select 1 from unnest(array['gps_failure_reports', 'gps_fallback_requests']) t where has_table_privilege('anon', 'public.' || t, 'select,insert,update,delete,truncate,references,trigger')
                      or has_any_column_privilege('anon', 'public.' || t, 'select,insert,update')), ''
  union all select 'G05', 'authenticated: ระดับตารางมีเฉพาะ SELECT (ไม่มี DELETE/UPDATE/INSERT ทั้งตาราง)',
         (select coalesce(array_agg(distinct privilege_type::text), '{}') from information_schema.table_privileges
           where grantee = 'authenticated' and table_schema = 'public' and table_name like 'gps\_%') = array['SELECT'], ''
  union all select 'G06', 'authenticated: สิทธิ์รายคอลัมน์ INSERT/UPDATE ตรงกับที่ออกแบบ',
         not exists (select 1 from exp_col e full join live_col l on l.k = e.k where l.cols is distinct from e.cols),
         coalesce((select string_agg(coalesce(e.k, l.k), ', ') from exp_col e full join live_col l on l.k = e.k where l.cols is distinct from e.cols), 'ตรง')
  union all select 'G07', 'ฟังก์ชัน gps_guard 7 ตัว: SECURITY DEFINER + search_path · ไม่มีใครเรียกผ่าน API ได้',
         not exists (select 1 from exp_sec e full join live_sec l on l.sig = e.sig where l.sec is distinct from e.sec),
         coalesce((select string_agg(coalesce(e.sig, l.sig), ', ') from exp_sec e full join live_sec l on l.sig = e.sig where l.sec is distinct from e.sec), 'ตรง')
  union all select 'G08', 'Trigger ครบ 8 ตัว และเปิดใช้งาน',
         (select count(*) from pg_trigger where tgname in ('attendance_daily_summary_gps_fallback', 'audit_gps_fallback_requests', 'correction_requests_gps_after', 'correction_requests_gps_guard', 'gps_failure_reports_guard', 'gps_fallback_requests_after', 'gps_fallback_requests_certify', 'gps_fallback_requests_guard') and tgenabled = 'O') = 8, ''
  union all select 'G09', 'Audit Log: Trigger บันทึกการเปลี่ยนแปลงคำขอสำรอง',
         exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid where t.tgname = 'audit_gps_fallback_requests' and p.proname = 'audit_row_change'), ''
  union all select 'G10', 'ฟังก์ชันเดิมที่ 040 ใช้ไม่ถูกแก้ (11 ตัว)', (select string_agg(e.sig, ', ' order by e.sig) from exp_dep e left join live_dep l on l.sig = e.sig where l.md5 is distinct from e.md5) is null, coalesce('ไม่ตรง: ' || (select string_agg(e.sig, ', ' order by e.sig) from exp_dep e left join live_dep l on l.sig = e.sig where l.md5 is distinct from e.md5), 'ตรง')
  union all select 'G11', 'ไม่เพิ่มฟังก์ชันใน public/app', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')) = (select functions_public_app from backup_040._meta),
         (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')) || ' (ก่อนติดตั้ง ' || (select functions_public_app from backup_040._meta) || ')'
  union all select 'G12', 'Policy เดิม (ไม่นับ gps_*) เท่าก่อนติดตั้ง', (select count(*) from pg_policies where schemaname = 'public' and tablename not like 'gps\_%') = (select policies_non_gps from backup_040._meta),
         (select count(*) from pg_policies where schemaname = 'public' and tablename not like 'gps\_%') || ' (ก่อนติดตั้ง ' || (select policies_non_gps from backup_040._meta) || ')'
  union all select 'G13', 'ประวัติลงเวลา / อนุมัติ / Audit ไม่หายและไม่ถูกแก้ (เทียบ backup_040)',
         coalesce((select sum(n) = 0 from diff where strict), false),
         (select string_agg(t || ' ต่าง ' || n, ', ') from diff where strict)
  union all select 'G14', 'คำขอแก้ไข / สรุปรายวัน — แถวที่เปลี่ยนตั้งแต่สำรอง (ข้อมูลประกอบ: เปลี่ยนได้จากการใช้งานปกติ)', true,
         (select string_agg(t || ' ' || n, ', ') from diff where not strict)
  union all select 'G15', 'จำนวนรายการในตารางใหม่ (ข้อมูลประกอบ)', true,
         'gps_failure_reports=' || (select count(*) from public.gps_failure_reports) || '; gps_fallback_requests=' || (select count(*) from public.gps_fallback_requests)
)
select no as "ข้อ", item as "รายการ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;

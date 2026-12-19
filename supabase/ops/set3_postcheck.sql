-- =====================================================================
-- PK Smart Attendance v1.0.1 — ชุดที่ 3: คำนวณสรุปรายวันใหม่ + ตรวจรับหลังติดตั้ง
-- วิธีใช้: SQL Editor → New query → วางทั้งไฟล์ → Run → คัดลอกตารางผลทั้งหมดส่งให้ผู้ตรวจ
-- ส่วนที่ 1 แก้ไขข้อมูลคำนวณเท่านั้น: คำนวณ attendance_daily_summary ใหม่ตามหลักเกณฑ์ v1.0.1
--   (ไม่แตะข้อมูลต้นฉบับ: ลงเวลา / อนุมัติ / Audit) · รันซ้ำได้
-- ส่วนที่ 2 ตรวจ (อ่านอย่างเดียว): ฟังก์ชัน, RLS, Policy, สิทธิ์ anon, ข้อมูลไม่หายเมื่อเทียบสำเนา
-- ผลที่ต้องได้: ทุกแถว PASS (แถว INFO เป็นข้อมูลประกอบ) · หยุดถ้า: มี FAIL แม้แถวเดียว → ส่งผลให้ผู้ตรวจ
-- =====================================================================
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-ops-sets.py — ห้ามแก้ด้วยมือ (แก้ที่ supabase/ops/_src แล้วสร้างใหม่)
do $$ declare r record; begin
  for r in select user_id, work_date from public.attendance_daily_summary loop
    perform app.recompute_daily_summary(r.user_id, r.work_date);
  end loop;
end $$;

with exp_v101(sig, md5) as (values
    ('app.audit(p_org uuid, p_action text, p_entity_type text, p_entity_id text, p_details jsonb)','b2b7042522f1942cb81c8d950e01e7f4'),
    ('app.audit_row_change()','92aa1213cdfc2a99599fc3289e14a624'),
    ('app.block_mutation()','063d8c2f2a240304db4cd13c6e7495e7'),
    ('app.can_approve_any()','d7e5d274e5b0b0a6f86eca18989d3355'),
    ('app.can_approve_for(p_subject_user uuid)','54dc32d55a702a74660f0b0892e46814'),
    ('app.classify_location(p_org uuid, p_work_date date, p_lat double precision, p_lng double precision, p_accuracy double precision)','92d9bb24d7ee25d6b1ab57f93013ce50'),
    ('app.current_org_id()','6d6d67c50431bce7c790eff7902f7682'),
    ('app.current_profile()','979117ad56ba9d4d6a5fcc90b6f284e9'),
    ('app.effective_approval(p_event attendance_events)','572854b103310c413ae50a1972330bb7'),
    ('app.effective_event(p_user uuid, p_date date, p_type attendance_event_type)','1287a680438185a1176a742aad346200'),
    ('app.event_json(e attendance_events)','fa465c879c3c052484274cf67014f43e'),
    ('app.fail(p_user uuid, p_type attendance_event_type, p_code text, p_message text, p_extra jsonb)','61f1ed6c6100030d30f649fc72493f64'),
    ('app.fallback_day_status(p_org uuid, p_user uuid, p_date date)','8a5a08195c1602f04bce9b4d821d261b'),
    ('app.guard_profile_update()','643ddab65d2367ab73b071253320688a'),
    ('app.guard_self_privilege()','2895f5bc28607f06ab61e803f2f72454'),
    ('app.has_role(p_role app_role)','1ab16c969b707ff4224b7a5422263448'),
    ('app.is_backup_approver()','dde4518686a83dec2b3553b250ad454b'),
    ('app.is_staff_viewer()','454ff7791788fcce898fc2bdb25eb6e0'),
    ('app.is_working_day(p_org uuid, p_date date)','1cf7823cd289e71c781d8c00036f8690'),
    ('app.mfa_missing_privileged(p_org uuid, p_backup uuid)','02d01e0fd32fae464510988d038c8333'),
    ('app.next_reference(p_date date)','17ea635a25298d2db696dec33693075b'),
    ('app.recompute_daily_summary(p_user uuid, p_date date)','70bd7fbf0f2ab4c1bafabf8941bbe7b7'),
    ('app.recompute_on_calendar_change()','ae3ec7bc718a8c1995fc6fdc0a215467'),
    ('app.run_retention_purge()','23eac1844579d41cfdbcb2d04bcfb623'),
    ('app.server_now()','e458914a93bf2f3a40802d487544971c'),
    ('app.stamp_actor()','3c886a50e827e88e2ea8051afed6d522'),
    ('public.acknowledge_privacy_notice(p_version text)','d2bc3c34a2a25d8d1e6a38737f17f0ef'),
    ('public.admin_save_office(p_office_code text, p_name text, p_latitude double precision, p_longitude double precision, p_radius_m integer, p_boundary_geojson jsonb, p_effective_from date, p_reason text)','db3a65cf677d9ed7d454e6ca9da77348'),
    ('public.admin_set_account_status(p_user uuid, p_status text)','33522a1faadea4fb96c67614ce2dc237'),
    ('public.admin_set_role(p_user uuid, p_role text, p_grant boolean)','605f869f141b7144dd93526495c5d1e1'),
    ('public.admin_update_profile(p_user uuid, p_first_name text, p_last_name text, p_position text, p_work_group_id uuid)','d673a126004b52322b170c1c60193049'),
    ('public.admin_update_settings(p jsonb)','14a32b3978e8c68f53dc0cddd9b37767'),
    ('public.cancel_correction_request(p_id uuid)','5952c17b6635748199284a9bb01e4df7'),
    ('public.confirm_office(p_id uuid, p_note text)','2ffa678236277b3e1496cbc633d1e598'),
    ('public.decide_attendance_event(p_event_id uuid, p_decision text, p_reason text)','d3b8f61ab06b4ec2a5cc72057a599166'),
    ('public.decide_correction_request(p_id uuid, p_decision text, p_reason text)','25a8d44f1a052108fb618e3cb9ff4705'),
    ('public.get_dashboard(p_date date, p_work_group_id uuid)','a2ec3d8db03c3640b3b9f30f37e62ec1'),
    ('public.get_event_location(p_event_id uuid)','3495bbf7f32ec7cf3d19c6100be303e7'),
    ('public.get_map_layers()','51be177652d1a8445125a0e0ce42657d'),
    ('public.get_my_status()','e130169fe4dcd596e4861dba2dee1a37'),
    ('public.get_report(p_kind text, p_from date, p_to date, p_work_group_id uuid, p_user_id uuid)','cfd82737e414bfdc286b7c82758a4de6'),
    ('public.list_pending_approvals()','a3c07d3fec2926bdd9e4525dc728fc64'),
    ('public.log_report_export(p_kind text, p_format text, p_from date, p_to date)','a4f8603659018605f5e5d3cbdc634e46'),
    ('public.record_attendance(p_event_type text, p_latitude double precision, p_longitude double precision, p_accuracy double precision, p_position_timestamp timestamp with time zone, p_client_time timestamp with time zone, p_work_type text, p_work_detail text, p_outside_reason text, p_approval_ref text, p_idempotency_key text)','58de15d60592b5fdcd62c0b2f25aaddd'),
    ('public.retire_office(p_id uuid, p_effective_to date)','03cbe094d3b595c41a094d855a7f272f'),
    ('public.service_import_province_boundary(p_code text, p_name_th text, p_name_en text, p_geojson jsonb, p_version text, p_source text, p_source_url text, p_license text, p_source_updated date, p_activate boolean)','ff30d9e16e095f61516a3e8d3fcb1afb'),
    ('public.service_provision_profile(p_actor uuid, p_user uuid, p_org uuid, p_employee_code text, p_first_name text, p_last_name text, p_position text, p_work_group_id uuid, p_email text, p_roles text[])','dea536d62695bf5df7f82a38ae802d32'),
    ('public.submit_correction_request(p_work_date date, p_request_type text, p_requested_event_type text, p_requested_time timestamp with time zone, p_requested_work_type text, p_requested_work_detail text, p_reason text, p_evidence_note text, p_target_event_id uuid)','9fa14c0232337c3df976f76c32d1b513')
), exp_sec(sig, sec) as (values
    ('app.audit(p_org uuid, p_action text, p_entity_type text, p_entity_id text, p_details jsonb)','secdef=true; config=search_path=""; vol=v; lang=sql; owner=postgres; execute='),
    ('app.audit_row_change()','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('app.block_mutation()','secdef=false; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('app.can_approve_any()','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute='),
    ('app.can_approve_for(p_subject_user uuid)','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute=authenticated'),
    ('app.classify_location(p_org uuid, p_work_date date, p_lat double precision, p_lng double precision, p_accuracy double precision)','secdef=true; config=search_path=""; vol=s; lang=plpgsql; owner=postgres; execute='),
    ('app.current_org_id()','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute=authenticated'),
    ('app.current_profile()','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute=authenticated'),
    ('app.effective_approval(p_event attendance_events)','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute=authenticated'),
    ('app.effective_event(p_user uuid, p_date date, p_type attendance_event_type)','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute='),
    ('app.event_json(e attendance_events)','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute=authenticated'),
    ('app.fail(p_user uuid, p_type attendance_event_type, p_code text, p_message text, p_extra jsonb)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('app.fallback_day_status(p_org uuid, p_user uuid, p_date date)','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute='),
    ('app.guard_profile_update()','secdef=false; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('app.guard_self_privilege()','secdef=false; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('app.has_role(p_role app_role)','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute=authenticated'),
    ('app.is_backup_approver()','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute='),
    ('app.is_staff_viewer()','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute=authenticated'),
    ('app.is_working_day(p_org uuid, p_date date)','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute='),
    ('app.mfa_missing_privileged(p_org uuid, p_backup uuid)','secdef=true; config=search_path=""; vol=s; lang=plpgsql; owner=postgres; execute='),
    ('app.next_reference(p_date date)','secdef=true; config=search_path=""; vol=v; lang=sql; owner=postgres; execute='),
    ('app.recompute_daily_summary(p_user uuid, p_date date)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('app.recompute_on_calendar_change()','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('app.run_retention_purge()','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('app.server_now()','secdef=false; config=search_path=""; vol=v; lang=sql; owner=postgres; execute='),
    ('app.stamp_actor()','secdef=false; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('public.acknowledge_privacy_notice(p_version text)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.admin_save_office(p_office_code text, p_name text, p_latitude double precision, p_longitude double precision, p_radius_m integer, p_boundary_geojson jsonb, p_effective_from date, p_reason text)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.admin_set_account_status(p_user uuid, p_status text)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.admin_set_role(p_user uuid, p_role text, p_grant boolean)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.admin_update_profile(p_user uuid, p_first_name text, p_last_name text, p_position text, p_work_group_id uuid)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.admin_update_settings(p jsonb)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.cancel_correction_request(p_id uuid)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.confirm_office(p_id uuid, p_note text)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.decide_attendance_event(p_event_id uuid, p_decision text, p_reason text)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.decide_correction_request(p_id uuid, p_decision text, p_reason text)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.get_dashboard(p_date date, p_work_group_id uuid)','secdef=true; config=search_path=""; vol=s; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.get_event_location(p_event_id uuid)','secdef=false; config=search_path=""; vol=s; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.get_map_layers()','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute=authenticated'),
    ('public.get_my_status()','secdef=true; config=search_path=""; vol=s; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.get_report(p_kind text, p_from date, p_to date, p_work_group_id uuid, p_user_id uuid)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.list_pending_approvals()','secdef=true; config=search_path=""; vol=s; lang=sql; owner=postgres; execute=authenticated'),
    ('public.log_report_export(p_kind text, p_format text, p_from date, p_to date)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.record_attendance(p_event_type text, p_latitude double precision, p_longitude double precision, p_accuracy double precision, p_position_timestamp timestamp with time zone, p_client_time timestamp with time zone, p_work_type text, p_work_detail text, p_outside_reason text, p_approval_ref text, p_idempotency_key text)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.retire_office(p_id uuid, p_effective_to date)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated'),
    ('public.service_import_province_boundary(p_code text, p_name_th text, p_name_en text, p_geojson jsonb, p_version text, p_source text, p_source_url text, p_license text, p_source_updated date, p_activate boolean)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('public.service_provision_profile(p_actor uuid, p_user uuid, p_org uuid, p_employee_code text, p_first_name text, p_last_name text, p_position text, p_work_group_id uuid, p_email text, p_roles text[])','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute='),
    ('public.submit_correction_request(p_work_date date, p_request_type text, p_requested_event_type text, p_requested_time timestamp with time zone, p_requested_work_type text, p_requested_work_detail text, p_reason text, p_evidence_note text, p_target_event_id uuid)','secdef=true; config=search_path=""; vol=v; lang=plpgsql; owner=postgres; execute=authenticated')
), live as (
  -- md5 = source หลังปรับรูปแบบขึ้นบรรทัดเป็น LF (CRLF/CR จากการคัดลอกข้อความ ไม่เปลี่ยนตรรกะ: ตัวแยกคำของ PostgreSQL ถือ CR เป็นช่องว่าง)
  -- md5_raw = source ทุกไบต์ (ใช้นับจำนวนที่ตรงทุกไบต์) · sec = คุณสมบัติความปลอดภัย (ตรวจใน P01b)
  select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as sig,
         md5(regexp_replace(p.prosrc, E'\r\n?', E'\n', 'g')) as md5, md5(p.prosrc) as md5_raw, p.oid,
         concat_ws('; ', 'secdef=' || p.prosecdef, 'config=' || coalesce(array_to_string(p.proconfig, ','), ''), 'vol=' || p.provolatile::text,
           'lang=' || l.lanname, 'owner=' || pg_get_userbyid(p.proowner),
           'execute=' || coalesce((select string_agg(g, ',' order by g) from (
              select case a.grantee when 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end g
              from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE') x
            where g in ('PUBLIC', 'anon', 'authenticated')), '')) as sec
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
  where n.nspname in ('public','app') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
), pk as (
  select c.relname, array_agg(quote_ident(a.attname) order by k.ord) cols
  from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  join pg_index i on i.indrelid = c.oid and i.indisprimary
  cross join lateral unnest(i.indkey) with ordinality k(attnum, ord)
  join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
  where c.relkind = 'r' and to_regclass('backup_v100.' || quote_ident(c.relname)) is not null
  group by c.relname
), lost as (
  select relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from backup_v100.%I b where not exists (select 1 from public.%I p where (%s) = (%s))',
           relname, relname, (select string_agg('p.'||x, ',') from unnest(cols) x), (select string_agg('b.'||x, ',') from unnest(cols) x)), false, true, '')))[1]::text::bigint n
  from pk
), changed as (   -- เทียบเฉพาะคอลัมน์ที่มีในสำเนา (คอลัมน์ใหม่ของ v1.0.1 ไม่นับ)
  select pk.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from (select %2$s from backup_v100.%1$I except all select %2$s from public.%1$I) z',
           pk.relname, (select string_agg(quote_ident(a.attname), ',' order by a.attnum) from pg_attribute a
                        where a.attrelid = to_regclass('backup_v100.' || quote_ident(pk.relname)) and a.attnum > 0 and not a.attisdropped)), false, true, '')))[1]::text::bigint n
  from pk where pk.relname in ('attendance_events','approval_records','audit_logs','attendance_attempts','privacy_notice_acknowledgements')
), chk(no, item, ok, detail) as (
  select 'P01', 'ฟังก์ชันตรงกับ v1.0.1 ทุกตัว (48)',
         not exists (select 1 from exp_v101 e left join live l on l.sig = e.sig where l.md5 is distinct from e.md5),
         coalesce('ไม่ตรง: ' || (select string_agg(e.sig, ', ') from exp_v101 e left join live l on l.sig = e.sig where l.md5 is distinct from e.md5),
                  (select 'ครบ · ตรงทุกไบต์ ' || count(*) filter (where l.md5_raw = e.md5) || '/' || count(*)
                          || coalesce(' · ต่างเฉพาะขึ้นบรรทัด (CRLF) ' || nullif(count(*) filter (where l.md5_raw <> e.md5), 0) || ' ตัว — ตรรกะเหมือนเดิม', '')
                   from exp_v101 e join live l on l.sig = e.sig))
  union all select 'P01b', 'คุณสมบัติความปลอดภัยของฟังก์ชันตรงกับ v1.0.1 (SECURITY DEFINER, search_path, เจ้าของ, volatility, ภาษา, EXECUTE ของ PUBLIC/anon/authenticated)',
         not exists (select 1 from exp_sec e left join live l on l.sig = e.sig where l.sec is distinct from e.sec),
         coalesce((select string_agg(e.sig || ' [' || coalesce(l.sec, 'ไม่พบ') || ' ≠ ' || e.sec || ']', ' ‖ ')
                   from exp_sec e left join live l on l.sig = e.sig where l.sec is distinct from e.sec), 'ครบ')
  union all select 'P02', 'ไม่มีฟังก์ชัน admin_save_office/confirm_office รุ่นเก่าค้าง',
         not exists (select 1 from live where sig in ('public.admin_save_office(p_office_code text, p_name text, p_latitude double precision, p_longitude double precision, p_radius_m integer, p_boundary_geojson jsonb, p_effective_from date)', 'public.confirm_office(p_id uuid)')), ''
  union all select 'P03', 'RLS เปิดครบทุกตาราง',
         not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity and c.relname <> 'spatial_ref_sys'), ''
<<<<<<< HEAD
  union all select 'P04', 'จำนวน Policy ของ v1.0.1 = 34 (ไม่นับตารางใบลาออนไลน์และ OT ที่เพิ่มภายหลัง)', (select count(*) from pg_policies where schemaname='public' and tablename <> 'leave_requests' and tablename not like 'ot\_%') = 34, (select count(*)::text from pg_policies where schemaname='public' and tablename <> 'leave_requests' and tablename not like 'ot\_%')
=======
  union all select 'P04', 'จำนวน Policy ของ v1.0.1 = 34 (ไม่นับตารางใบลาออนไลน์ ลงเวลาสำรอง GPS และบันทึกการลบของผู้อำนวยการ ที่เพิ่มภายหลัง)', (select count(*) from pg_policies where schemaname='public' and tablename <> 'leave_requests' and tablename not like 'gps\_%' and tablename <> 'director_removals') = 34, (select count(*)::text from pg_policies where schemaname='public' and tablename <> 'leave_requests' and tablename not like 'gps\_%' and tablename <> 'director_removals')
>>>>>>> 7d25490eca64174fcbd6878c9e8f582ac03ccc86
  union all select 'P05', 'anon เรียกฟังก์ชันใดไม่ได้', not exists (select 1 from live where has_function_privilege('anon', oid, 'execute')),
         coalesce((select string_agg(sig, ', ') from live where has_function_privilege('anon', oid, 'execute')), '')
  union all select 'P06', 'SECURITY DEFINER ทุกตัวกำหนด search_path',
         not exists (select 1 from live l join pg_proc p on p.oid = l.oid where p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')), ''
  union all select 'P07', 'Constraint ใหม่ครบ 4 รายการ',
         (select count(*) from pg_constraint where conname in ('system_settings_backup_same_org','work_assignments_approver_same_org','correction_requests_decider_same_org','office_locations_no_overlap')) = 4, ''
  union all select 'P08', 'Trigger ใหม่ครบ 6 รายการ',
         (select count(*) from pg_trigger where tgname in ('leave_records_stamp','work_assignments_stamp','holidays_stamp','leave_records_recompute','work_assignments_recompute','holidays_recompute')) = 6, ''
  union all select 'P09', 'สถานะ NOT_APPROVED พร้อมใช้', exists (select 1 from pg_enum where enumlabel = 'NOT_APPROVED'), ''
  union all select 'P10', 'authenticated เรียก service_provision_profile ไม่ได้',
         not has_function_privilege('authenticated', 'public.service_provision_profile(uuid,uuid,uuid,text,text,text,text,uuid,text,text[])', 'execute'), ''
  union all select 'P11', 'ไม่มีแถวข้อมูลหายเมื่อเทียบกับสำเนา backup_v100 (ตรวจ Primary Key ทุกตาราง)',
         case when to_regnamespace('backup_v100') is null then false else coalesce((select sum(n) = 0 from lost), true) end,
         case when to_regnamespace('backup_v100') is null then 'ไม่พบสำเนา backup_v100'
              else coalesce((select string_agg(relname||' หาย '||n, ', ') from lost where n > 0), 'ครบทุกตาราง ('||(select count(*) from lost)||' ตาราง)') end
  union all select 'P11b', 'ประวัติลงเวลา/อนุมัติ/Audit ไม่ถูกแก้ไข (เนื้อหาตรงกับสำเนาทุกแถว)',
         case when to_regnamespace('backup_v100') is null then false else coalesce((select sum(n) = 0 from changed), true) end,
         coalesce((select string_agg(relname||' ต่าง '||n, ', ') from changed where n > 0), 'ตรงกัน')
  union all select 'P12', 'สรุปรายวันที่คำนวณใหม่', true, (select count(*)::text from public.attendance_daily_summary)
  union all select 'P13', 'ตัวป้องกันเปิดบังคับ MFA ก่อนพร้อม (MFA_NOT_READY)', to_regprocedure('app.mfa_missing_privileged(uuid,uuid)') is not null, ''
  union all select 'P14', 'ขอบเขตจังหวัดสิงห์บุรี TH-17 เปิดใช้งาน', null::boolean,
         coalesce((select 'มีแล้ว · '||dataset_version||' · '||round((extensions.st_area(geom)/1e6)::numeric,1)||' ตร.กม.' from public.province_boundaries where province_code='TH-17' and is_active), 'ยังไม่มี → ต้องนำเข้า (ดูคู่มือ)')
  union all select 'P15', 'พิกัดสำนักงานที่ผู้อำนวยการยืนยันแล้ว', null::boolean,
         coalesce((select string_agg(office_code||' v'||version||' · '||case when is_confirmed then 'ยืนยันแล้ว' else 'รอผู้อำนวยการยืนยัน' end, E'\n' order by office_code, version)
                   from public.office_locations where effective_to is null or effective_to >= current_date), 'ยังไม่มีสำนักงาน')
  union all select 'P16', 'ผู้มีสิทธิ์พิเศษที่ยังไม่ตั้ง MFA (ยังไม่บังคับ)', null::boolean,
         case when to_regclass('auth.mfa_factors') is null then 'n/a' else coalesce((select string_agg(x::text, ', ') from unnest(xpath('//c/text()', query_to_xml($q$
           select p.employee_code c from public.profiles p where p.status='ACTIVE'
             and exists (select 1 from public.user_roles r where r.user_id=p.id and r.role in ('DIRECTOR','SYSTEM_ADMIN'))
             and not exists (select 1 from auth.mfa_factors f where f.user_id=p.id and f.status::text='verified') order by 1$q$, false, false, ''))) x), '(ครบทุกคน)') end
  union all select 'P17', 'บัญชี SYSTEM_ADMIN แยกจาก DIRECTOR (ทางเลือก B)', null::boolean,
         (select count(*) filter (where r.role='SYSTEM_ADMIN')||' บัญชี SYSTEM_ADMIN · ถือคู่กับ DIRECTOR '||
                 count(*) filter (where r.role='SYSTEM_ADMIN' and exists (select 1 from public.user_roles d where d.user_id=r.user_id and d.role='DIRECTOR'))||' บัญชี'
          from public.user_roles r)
)
select no, item, case when ok is null then 'INFO' when ok then 'PASS' else 'FAIL' end as result, detail from chk order by no;

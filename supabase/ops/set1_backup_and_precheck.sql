-- =====================================================================
-- PK Smart Attendance v1.0.1 — ชุดที่ 1: สำรองข้อมูล + ตรวจความพร้อมก่อนอัปเกรด
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → คัดลอกตารางผลทั้งหมดส่งให้ผู้ตรวจ
-- ส่วนที่ 1 สำรอง: คัดลอกทุกตาราง public + นิยามฟังก์ชัน/Policy ไปไว้ใน schema backup_v100 (ไม่แตะข้อมูลเดิม)
--   ถ้ามี backup_v100 อยู่แล้ว จะข้าม (ไม่เขียนทับ) · สำเนาไม่เปิดผ่าน API (ตัดสิทธิ์ anon/authenticated)
-- ส่วนที่ 2 ตรวจ: อ่านอย่างเดียว · ไม่แสดงชื่อ/อีเมล/พิกัดลงเวลาของบุคลากร
-- ผลที่ต้องได้: แถว 00 "ไม่ตรง 0" · แถว 07 = MISSING=10 · UNCHANGED=19 · V1_0_0=22 · แถว 08 "(ไม่มี — ตรงกับ Repository)"
-- หยุดถ้า: มี Error สีแดง · แถว 00 ขึ้น "ไม่พบสำเนา" หรือ "ไม่ตรง" มากกว่า 0 · แถว 08 มีรายการ DIFFERENT
-- =====================================================================
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-ops-sets.py — ห้ามแก้ด้วยมือ (แก้ที่ supabase/ops/_src แล้วสร้างใหม่)

-- ส่วนที่ 1: สำรองข้อมูล
do $$
declare t record; n int := 0;
begin
  if to_regnamespace('backup_v100') is not null then
    raise notice 'มีสำเนา backup_v100 อยู่แล้ว — ข้ามการสำรอง (ไม่เขียนทับสำเนาเดิม) · ดูผลตรวจแถว 00';
    return;
  end if;
  execute 'create schema backup_v100';
  for t in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
           where s.nspname = 'public' and c.relkind in ('r','p') and c.relname <> 'spatial_ref_sys' order by 1 loop
    execute format('create table backup_v100.%I as table public.%I', t.relname, t.relname);
    n := n + 1;
  end loop;
  create table backup_v100._functions as
    select n.nspname as schema, p.proname as name, pg_get_function_identity_arguments(p.oid) as args,
           pg_get_functiondef(p.oid) as definition, md5(p.prosrc) as fingerprint
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','app') and p.prokind = 'f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
  create table backup_v100._policies as select * from pg_policies where schemaname = 'public';
  create table backup_v100._grants as
    select routine_schema, routine_name, grantee, privilege_type from information_schema.role_routine_grants
    where routine_schema in ('public','app');
  create table backup_v100._meta as select now() as taken_at, n as tables_copied, version() as pg_version;
  execute 'revoke all on schema backup_v100 from public';
  execute 'revoke all on all tables in schema backup_v100 from public';
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema backup_v100 from anon, authenticated';
    execute 'revoke all on all tables in schema backup_v100 from anon, authenticated';
  end if;
end $$;

-- ส่วนที่ 2: ตรวจความพร้อม (อ่านอย่างเดียว)
with exp_v100(sig, md5) as (values
    ('app.audit(p_org uuid, p_action text, p_entity_type text, p_entity_id text, p_details jsonb)','b2b7042522f1942cb81c8d950e01e7f4'),
    ('app.audit_row_change()','92aa1213cdfc2a99599fc3289e14a624'),
    ('app.block_mutation()','063d8c2f2a240304db4cd13c6e7495e7'),
    ('app.can_approve_for(p_subject_user uuid)','77d2454a11ef2cbd63cb638c6685bbf8'),
    ('app.classify_location(p_org uuid, p_work_date date, p_lat double precision, p_lng double precision, p_accuracy double precision)','a8e7ee1342040fabacfb419b2b67172e'),
    ('app.current_org_id()','6d6d67c50431bce7c790eff7902f7682'),
    ('app.current_profile()','979117ad56ba9d4d6a5fcc90b6f284e9'),
    ('app.effective_approval(p_event attendance_events)','572854b103310c413ae50a1972330bb7'),
    ('app.event_json(e attendance_events)','fa465c879c3c052484274cf67014f43e'),
    ('app.fail(p_user uuid, p_type attendance_event_type, p_code text, p_message text, p_extra jsonb)','61f1ed6c6100030d30f649fc72493f64'),
    ('app.guard_profile_update()','643ddab65d2367ab73b071253320688a'),
    ('app.guard_self_privilege()','2895f5bc28607f06ab61e803f2f72454'),
    ('app.has_role(p_role app_role)','1ab16c969b707ff4224b7a5422263448'),
    ('app.is_staff_viewer()','6219b59e24fe2669162cdf3aacd1527c'),
    ('app.is_working_day(p_org uuid, p_date date)','1cf7823cd289e71c781d8c00036f8690'),
    ('app.next_reference(p_date date)','17ea635a25298d2db696dec33693075b'),
    ('app.recompute_daily_summary(p_user uuid, p_date date)','04e0522f7b53fa1b8a4aa6c8022f9335'),
    ('app.run_retention_purge()','23eac1844579d41cfdbcb2d04bcfb623'),
    ('app.server_now()','e458914a93bf2f3a40802d487544971c'),
    ('public.acknowledge_privacy_notice(p_version text)','d2bc3c34a2a25d8d1e6a38737f17f0ef'),
    ('public.admin_save_office(p_office_code text, p_name text, p_latitude double precision, p_longitude double precision, p_radius_m integer, p_boundary_geojson jsonb, p_effective_from date)','c5e4ac4de70d668d0aa5c4d292eb7250'),
    ('public.admin_set_account_status(p_user uuid, p_status text)','c83e2186d0a8ee5ac60581e8d25432a9'),
    ('public.admin_set_role(p_user uuid, p_role text, p_grant boolean)','0d6f8fd814e5b0207f87e1755d020002'),
    ('public.admin_update_profile(p_user uuid, p_first_name text, p_last_name text, p_position text, p_work_group_id uuid)','2962203ea49662497b9234e025173131'),
    ('public.admin_update_settings(p jsonb)','42f0947a9b9642afdfb50d9ddfbaca7f'),
    ('public.cancel_correction_request(p_id uuid)','f073c3181e0c38145cf7da7c972cb801'),
    ('public.confirm_office(p_id uuid)','f1352f2ca7090c8ae5a0a2f522ccd393'),
    ('public.decide_attendance_event(p_event_id uuid, p_decision text, p_reason text)','c8924b36e13a963eec726e0f914a9e48'),
    ('public.decide_correction_request(p_id uuid, p_decision text, p_reason text)','d62ce687bc196799552d9c060935ee0c'),
    ('public.get_dashboard(p_date date, p_work_group_id uuid)','15b46790b53978b5a22a40ad16b85a09'),
    ('public.get_event_location(p_event_id uuid)','3495bbf7f32ec7cf3d19c6100be303e7'),
    ('public.get_map_layers()','51be177652d1a8445125a0e0ce42657d'),
    ('public.get_my_status()','d2d870918541c7e41d29901a70e5c617'),
    ('public.get_report(p_kind text, p_from date, p_to date, p_work_group_id uuid, p_user_id uuid)','d39fe63e261154b8d524bf5a840c35c7'),
    ('public.list_pending_approvals()','b9c8fad5502381045efaa95c0d88a682'),
    ('public.log_report_export(p_kind text, p_format text, p_from date, p_to date)','6083bb59cf7cedba5739d1c092d9d0c2'),
    ('public.record_attendance(p_event_type text, p_latitude double precision, p_longitude double precision, p_accuracy double precision, p_position_timestamp timestamp with time zone, p_client_time timestamp with time zone, p_work_type text, p_work_detail text, p_outside_reason text, p_approval_ref text, p_idempotency_key text)','15ffd593db316f6694aa6a94949e42f2'),
    ('public.retire_office(p_id uuid, p_effective_to date)','21bc73477f2a1d1b72b63a721041849e'),
    ('public.service_import_province_boundary(p_code text, p_name_th text, p_name_en text, p_geojson jsonb, p_version text, p_source text, p_source_url text, p_license text, p_source_updated date, p_activate boolean)','ff30d9e16e095f61516a3e8d3fcb1afb'),
    ('public.service_provision_profile(p_actor uuid, p_user uuid, p_org uuid, p_employee_code text, p_first_name text, p_last_name text, p_position text, p_work_group_id uuid, p_email text, p_roles text[])','72c40a30697f40dcb61074b8391190c1'),
    ('public.submit_correction_request(p_work_date date, p_request_type text, p_requested_event_type text, p_requested_time timestamp with time zone, p_requested_work_type text, p_requested_work_detail text, p_reason text, p_evidence_note text, p_target_event_id uuid)','e59fd43057d4241d60161e451deb1a27')
), exp_v101(sig, md5) as (values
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
    ('public.service_update_profile_email(p_actor uuid, p_user uuid, p_org uuid, p_email text)','88f92bab7e5a2162abf98c30af5928c3'),
    ('public.submit_correction_request(p_work_date date, p_request_type text, p_requested_event_type text, p_requested_time timestamp with time zone, p_requested_work_type text, p_requested_work_detail text, p_reason text, p_evidence_note text, p_target_event_id uuid)','9fa14c0232337c3df976f76c32d1b513')
), live as (
  select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as sig, md5(regexp_replace(p.prosrc, E'\r\n?', E'\n', 'g')) as md5, p.oid  -- ปรับขึ้นบรรทัดเป็น LF (ดู P01 ในชุดที่ 3)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','app') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
), fn as (
  select coalesce(l.sig, a.sig, b.sig) as sig,
         case when l.sig is null then 'MISSING'
              when a.md5 = l.md5 and b.md5 = l.md5 then 'UNCHANGED'
              when b.md5 = l.md5 then 'V1_0_1'
              when a.md5 = l.md5 then 'V1_0_0'
              when a.sig is null and b.sig is null then 'EXTRA'
              else 'DIFFERENT' end as st
  from live l full join exp_v100 a on a.sig = l.sig full join exp_v101 b on b.sig = coalesce(l.sig, a.sig)
)
select '00' as no, 'สำรองข้อมูล' as section, 'สำเนา backup_v100: ตาราง / แถว / แถวที่ไม่ตรงข้อมูลจริง (คาด 0) / เวลา' as item,
       case when to_regnamespace('backup_v100') is null then 'ไม่พบสำเนา! (ห้ามทำชุดที่ 2)'
       else (select count(*)||' ตาราง · '||sum(b)||' แถว · ไม่ตรง '||sum(d)||' · ถ่ายเมื่อ '||(select to_char(taken_at at time zone 'Asia/Bangkok','YYYY-MM-DD HH24:MI')||' น.' from backup_v100._meta)
             from (select (xpath('/row/b/text()', x))[1]::text::bigint b, (xpath('/row/d/text()', x))[1]::text::bigint d
                   from (select query_to_xml(format('select (select count(*) from backup_v100.%1$I) b, (select count(*) from (select t::text from backup_v100.%1$I t except all select u::text from public.%1$I u) z) d', c.relname), false, true, '') x
                         from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='backup_v100' and c.relkind='r' and c.relname not like '\_%'
                           and to_regclass('public.'||quote_ident(c.relname)) is not null) q) t) end as result
union all select '01', 'ฐานข้อมูล' as section, 'PostgreSQL / PostGIS' as item,
       current_setting('server_version') || ' / ' || coalesce((select extversion from pg_extension where extname='postgis'), 'ไม่มี PostGIS') as result
union all select '02', 'ฐานข้อมูล', 'btree_gist พร้อมติดตั้ง (ใช้ใน v1.0.1)',
       coalesce((select 'ติดตั้งแล้ว '||extversion from pg_extension where extname='btree_gist'),
                (select 'มีให้ติดตั้ง '||default_version from pg_available_extensions where name='btree_gist'), 'ไม่พบ')
union all select '03', 'โครงสร้าง', 'จำนวนตาราง public (คาด 17)', (select count(*)::text from pg_tables where schemaname='public' and tablename <> 'spatial_ref_sys')
union all select '04', 'โครงสร้าง', 'ตารางที่ยังไม่เปิด RLS (คาด ว่าง)',
       coalesce((select string_agg(c.relname, ', ') from pg_class c join pg_namespace n on n.oid=c.relnamespace
                 where n.nspname='public' and c.relkind='r' and not c.relrowsecurity and c.relname <> 'spatial_ref_sys'), '(ว่าง)')
union all select '05', 'โครงสร้าง', 'จำนวน RLS Policy (v1.0.0 = 34)', (select count(*)::text from pg_policies where schemaname='public')
union all select '06', 'โครงสร้าง', 'ประวัติ migration (supabase_migrations)',
       case when to_regclass('supabase_migrations.schema_migrations') is null then 'ไม่มีตารางประวัติ (นำเข้าผ่าน SQL Editor)'
            else (select string_agg(x::text, ', ') from unnest(xpath('//version/text()', query_to_xml('select version from supabase_migrations.schema_migrations order by 1', false, false, ''))) x) end
union all select '07', 'ฟังก์ชัน', 'สรุปเทียบกับ Repository (ถ้าเป็น v1.0.0 ตรง: MISSING=10 · UNCHANGED=19 · V1_0_0=22)',
       (select string_agg(st || '=' || n, ' · ' order by st) from (select st, count(*) n from fn group by st) t)
union all select '08', 'ฟังก์ชัน', 'ฟังก์ชันที่ต่างจาก Repository (DIFFERENT) / ขาด (MISSING) / มีเพิ่ม (EXTRA)',
       coalesce((select string_agg(st||': '||sig, E'\n' order by st, sig) from fn
                 where st = 'DIFFERENT' or st = 'EXTRA'
                    or (st = 'MISSING' and sig in (select sig from exp_v100))), '(ไม่มี — ตรงกับ Repository)')
union all select '09', 'ฟังก์ชัน', 'ฟังก์ชันที่ anon เรียกได้ (คาด ว่าง)',
       coalesce((select string_agg(sig, ', ') from live where has_function_privilege('anon', oid, 'execute')), '(ว่าง)')
union all select '10', 'หน่วยงาน', 'หน่วยงาน (รหัส · demo · จำนวนบุคลากร ACTIVE/ทั้งหมด)',
       coalesce((select string_agg(o.code||' · demo='||o.is_demo||' · '||
                 (select count(*) from public.profiles p where p.organization_id=o.id and p.status='ACTIVE')||'/'||
                 (select count(*) from public.profiles p where p.organization_id=o.id), E'\n') from public.organizations o), '(ไม่มี)')
union all select '11', 'บัญชี', 'DIR001 (สถานะ · สิทธิ์)',
       coalesce((select string_agg(p.status||' · '||coalesce((select string_agg(r.role::text, ',' order by r.role) from public.user_roles r where r.user_id=p.id), 'ไม่มีสิทธิ์')
                 ||' · org='||(select code from public.organizations where id=p.organization_id), E'\n') from public.profiles p where p.employee_code='DIR001'), 'ไม่พบ DIR001')
union all select '12', 'บัญชี', 'จำนวนผู้มีสิทธิ์ SYSTEM_ADMIN / DIRECTOR / HR_OFFICER',
       (select count(*) filter (where role='SYSTEM_ADMIN')||' / '||count(*) filter (where role='DIRECTOR')||' / '||count(*) filter (where role='HR_OFFICER') from public.user_roles)
union all select '13', 'บัญชี', 'บัญชี Auth ทั้งหมด / ที่ตั้ง MFA แล้ว',
       (select count(*)::text from auth.users) || ' / ' ||
       case when to_regclass('auth.mfa_factors') is null then 'n/a'
            else (select string_agg(x::text,'') from unnest(xpath('//c/text()', query_to_xml('select count(distinct user_id) c from auth.mfa_factors where status = ''verified''', false, false, ''))) x) end
union all select '14', 'สำนักงาน', 'พิกัดสำนักงาน (รหัส v# · lat,lng · รัศมี · ยืนยัน · มีผล)',
       coalesce((select string_agg(office_code||' v'||version||' · '||latitude||','||longitude||' · '||radius_m||' ม. · confirmed='||is_confirmed
                 ||' · '||effective_from||'→'||coalesce(effective_to::text,'ปัจจุบัน'), E'\n' order by office_code, version) from public.office_locations), '(ไม่มี)')
union all select '15', 'ขอบเขตจังหวัด', 'TH-17 ที่เปิดใช้งาน',
       coalesce((select dataset_version||' · '||license||' · valid='||extensions.st_isvalid(geom::extensions.geometry)
                 ||' · พื้นที่ '||round((extensions.st_area(geom)/1e6)::numeric,1)||' ตร.กม.' from public.province_boundaries where province_code='TH-17' and is_active), 'ยังไม่มี → ต้องนำเข้า')
union all select '16', 'ขอบเขตจังหวัด', 'พิกัดสำนักงานอยู่ในขอบเขต TH-17 หรือไม่',
       coalesce((select string_agg(o.office_code||' v'||o.version||': '||case when extensions.st_covers(b.geom, o.location) then 'อยู่ในจังหวัด' else 'อยู่นอกจังหวัด!' end
                 ||' (ห่างเส้นเขต '||round(extensions.st_distance(b.boundary_line, o.location)::numeric)||' ม.)', E'\n')
                 from public.office_locations o join public.province_boundaries b on b.province_code='TH-17' and b.is_active), 'ตรวจไม่ได้ (ไม่มีขอบเขตหรือสำนักงาน)')
union all select '17', 'ค่าตั้ง', 'system_settings',
       coalesce((select string_agg('org='||(select code from public.organizations where id=s.organization_id)||' · เข้า '||work_start||' · เลิก '||work_end
                 ||' · ผ่อนผัน '||grace_minutes||' นาที · ความแม่นยำ '||accuracy_threshold_m||' ม. · MFA='||require_mfa_for_privileged
                 ||' · ผู้อนุมัติสำรอง='||case when backup_approver_id is null then 'ยังไม่กำหนด' else 'กำหนดแล้ว' end
                 ||' · notice='||privacy_notice_version||' · retention='||coalesce(retention_days::text,'ยังไม่กำหนด')||'/'||retention_policy_approved, E'\n')
                 from public.system_settings s), 'ไม่มีค่าตั้ง!')
union all select '18', 'ข้อมูล', 'จำนวนรายการ (events / corrections / approvals / audit / summary)',
       (select count(*) from public.attendance_events)||' / '||(select count(*) from public.correction_requests)||' / '||
       (select count(*) from public.approval_records)||' / '||(select count(*) from public.audit_logs)||' / '||(select count(*) from public.attendance_daily_summary)
union all select '19', 'ความพร้อม v1.0.1', 'ข้อมูลที่ขัดกับ constraint ใหม่ (คาด 0 / 0 / 0)',
       (select count(*) from public.system_settings s join public.profiles p on p.id=s.backup_approver_id where p.organization_id<>s.organization_id)||' / '||
       (select count(*) from public.office_locations a join public.office_locations b on a.organization_id=b.organization_id and a.office_code=b.office_code and a.id<b.id
          where a.is_confirmed and b.is_confirmed and daterange(a.effective_from,a.effective_to,'[]') && daterange(b.effective_from,b.effective_to,'[]'))||' / '||
       (select count(*) from public.work_assignments w join public.profiles p on p.id=w.approved_by where p.organization_id<>w.organization_id)
union all select '20', 'MFA (เตรียมไว้ ยังไม่บังคับ)', 'ผู้มีสิทธิ์พิเศษที่ยังไม่ตั้ง MFA (รหัสบุคลากร)',
       case when to_regclass('auth.mfa_factors') is null then 'n/a'
       else coalesce((select string_agg(x::text, ', ') from unnest(xpath('//c/text()', query_to_xml($q$
         select p.employee_code c from public.profiles p where p.status='ACTIVE'
           and exists (select 1 from public.user_roles r where r.user_id=p.id and r.role in ('DIRECTOR','SYSTEM_ADMIN'))
           and not exists (select 1 from auth.mfa_factors f where f.user_id=p.id and f.status::text='verified') order by 1$q$, false, false, ''))) x), '(ครบทุกคน)') end
order by 1;

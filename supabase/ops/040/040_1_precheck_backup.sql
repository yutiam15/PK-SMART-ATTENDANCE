-- =====================================================================
-- PK Smart Attendance — คำสั่ง 040/2569 — ชุด 040-1: ตรวจความพร้อม + สำเนาจุดย้อนกลับ
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → คัดลอก "ตารางผล" ส่งให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัดบุคลากร)
-- ส่วนที่ 1 ตรวจ: ถ้าไม่พร้อมจะขึ้น Error "STOP: ..." และไม่มีการเปลี่ยนแปลงใด ๆ
-- ส่วนที่ 2 สำรอง: คัดลอก 5 ตารางที่เกี่ยวข้องไปไว้ใน schema backup_040 (ไม่แตะข้อมูลเดิม · ไม่เปิดผ่าน API) · มีอยู่แล้วจะข้าม
-- ผลที่ต้องได้: ทุกแถว "ผ่าน" · หยุดถ้ามี Error สีแดง หรือแถวใด "ไม่ผ่าน"
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-040-ops.py — ห้ามแก้ด้วยมือ
-- =====================================================================

do $$
declare v_bad text; v_tab text;
begin
  if not (to_regclass('public.attendance_events') is not null and to_regclass('public.profiles') is not null) then raise exception 'STOP: ไม่พบตารางของ PK Smart Attendance — ตรวจว่าเลือกโปรเจกต์ถูกต้อง (ไม่มีการเปลี่ยนแปลงใด ๆ)'; end if;
  if not (to_regnamespace('gps_guard') is null and to_regclass('public.gps_fallback_requests') is null and to_regclass('public.gps_failure_reports') is null) then raise exception 'STOP: ติดตั้งคำสั่ง 040 แล้ว (พบ gps_guard / ตาราง gps_*) — ห้ามติดตั้งซ้ำ ให้รันชุด 040-3 ตรวจผล'; end if;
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
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')) select (select string_agg(e.sig, ', ' order by e.sig) from exp_dep e left join live_dep l on l.sig = e.sig where l.md5 is distinct from e.md5) into v_bad;
  if v_bad is not null then raise exception 'STOP: ฟังก์ชันที่ 040 ใช้ไม่ตรงกับ Repository: % (ไม่มีการเปลี่ยนแปลงใด ๆ)', v_bad; end if;
  select (select string_agg(t, ', ') from unnest(array['organizations', 'profiles', 'correction_requests', 'attendance_daily_summary', 'attendance_events', 'audit_logs', 'approval_records', 'device_binding_settings', 'device_passes']) t where to_regclass('public.' || t) is null) into v_tab;
  if v_tab is not null then raise exception 'STOP: ไม่พบตาราง: % (ไม่มีการเปลี่ยนแปลงใด ๆ)', v_tab; end if;
  if ((select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'device_passes' and column_name = any(array['id', 'user_id', 'event_type', 'used_at', 'expires_at', 'issued_at'])) + (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'device_binding_settings' and column_name = any(array['organization_id', 'mode']))) <> 8 then raise exception 'STOP: คอลัมน์ของตาราง device_passes / device_binding_settings ไม่ครบ'; end if;
  if not (exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'correction_type' and e.enumlabel = 'GPS_UNAVAILABLE') and (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'attendance_status' and e.enumlabel in ('PENDING_REVIEW','ON_LEAVE')) = 2) then raise exception 'STOP: ค่า enum ที่ต้องใช้ไม่ครบ (GPS_UNAVAILABLE / PENDING_REVIEW / ON_LEAVE)'; end if;
end $$;

do $$
begin
  if to_regnamespace('backup_040') is not null then
    raise notice 'มีสำเนา backup_040 อยู่แล้ว — ข้าม (ไม่เขียนทับ)';
    return;
  end if;
  execute 'create schema backup_040';
  execute 'create table backup_040.attendance_events as table public.attendance_events';
  execute 'create table backup_040.audit_logs as table public.audit_logs';
  execute 'create table backup_040.approval_records as table public.approval_records';
  execute 'create table backup_040.correction_requests as table public.correction_requests';
  execute 'create table backup_040.attendance_daily_summary as table public.attendance_daily_summary';
  create table backup_040._meta as
    select now() as created_at, (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')) as functions_public_app, (select count(*) from pg_policies where schemaname = 'public' and tablename not like 'gps\_%') as policies_non_gps, 'attendance_events=' || (select count(*) from public.attendance_events) || '; ' || 'audit_logs=' || (select count(*) from public.audit_logs) || '; ' || 'approval_records=' || (select count(*) from public.approval_records) || '; ' || 'correction_requests=' || (select count(*) from public.correction_requests) || '; ' || 'attendance_daily_summary=' || (select count(*) from public.attendance_daily_summary) as counts;
  execute 'revoke all on schema backup_040 from public, anon, authenticated';
  execute 'revoke all on all tables in schema backup_040 from public, anon, authenticated';
end $$;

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
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')),
chk(no, item, ok, detail) as (
  select 'B00', 'โปรเจกต์ PK Smart Attendance', to_regclass('public.attendance_events') is not null and to_regclass('public.profiles') is not null, ''
  union all select 'B01', 'ยังไม่ได้ติดตั้ง 040', to_regnamespace('gps_guard') is null and to_regclass('public.gps_fallback_requests') is null and to_regclass('public.gps_failure_reports') is null, ''
  union all select 'B02', 'ฟังก์ชันที่ 040 ใช้ตรงกับ Repository (11 ตัว)', (select string_agg(e.sig, ', ' order by e.sig) from exp_dep e left join live_dep l on l.sig = e.sig where l.md5 is distinct from e.md5) is null, coalesce('ไม่ตรง: ' || (select string_agg(e.sig, ', ' order by e.sig) from exp_dep e left join live_dep l on l.sig = e.sig where l.md5 is distinct from e.md5), 'ครบ')
  union all select 'B03', 'ตารางที่ 040 ใช้มีครบ (9)', (select string_agg(t, ', ') from unnest(array['organizations', 'profiles', 'correction_requests', 'attendance_daily_summary', 'attendance_events', 'audit_logs', 'approval_records', 'device_binding_settings', 'device_passes']) t where to_regclass('public.' || t) is null) is null, coalesce('ไม่พบ: ' || (select string_agg(t, ', ') from unnest(array['organizations', 'profiles', 'correction_requests', 'attendance_daily_summary', 'attendance_events', 'audit_logs', 'approval_records', 'device_binding_settings', 'device_passes']) t where to_regclass('public.' || t) is null), 'ครบ')
  union all select 'B04', 'คอลัมน์ Device Binding ที่ใช้มีครบ (8)', ((select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'device_passes' and column_name = any(array['id', 'user_id', 'event_type', 'used_at', 'expires_at', 'issued_at'])) + (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'device_binding_settings' and column_name = any(array['organization_id', 'mode']))) = 8, ''
  union all select 'B05', 'ค่า enum ที่ใช้มีครบ', exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'correction_type' and e.enumlabel = 'GPS_UNAVAILABLE') and (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'attendance_status' and e.enumlabel in ('PENDING_REVIEW','ON_LEAVE')) = 2, ''
  union all select 'B06', 'สำเนาจุดย้อนกลับ backup_040', to_regclass('backup_040._meta') is not null,
         coalesce((select 'สร้างเมื่อ ' || to_char(created_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') || ' · ' || counts from backup_040._meta), 'ไม่พบ')
  union all select 'B07', 'ฟังก์ชัน public/app · Policy (ไม่นับ gps_*) — ตัวเลขอ้างอิง', true, (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')) || ' · ' || (select count(*) from pg_policies where schemaname = 'public' and tablename not like 'gps\_%')
)
select no as "ข้อ", item as "รายการ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;

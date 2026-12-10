-- =====================================================================
-- PK Smart Attendance v1.0.1 — ชุดที่ 5: ย้อนกลับฐานข้อมูลเป็น v1.0.0 (ใช้เมื่อจำเป็นเท่านั้น)
-- ใช้เมื่อ: v1.0.1 ทำให้ระบบใช้งานไม่ได้ และเจ้าของโครงการอนุมัติให้ย้อนกลับ (ROLLBACK_GUIDE.md)
-- ไม่ลบข้อมูล: ลงเวลา/อนุมัติ/Audit/พิกัด/บัญชีคงอยู่ · คอลัมน์และค่า enum ใหม่คงไว้ (ไม่กระทบ v1.0.0)
-- คำเตือน: ช่องโหว่ที่แก้ใน v1.0.1 จะกลับมา — ใช้ชั่วคราว แล้วแก้ไขและติดตั้งใหม่
-- ผลที่ต้องได้: ตารางตรวจ แถว 07 = MISSING=10 · UNCHANGED=19 · V1_0_0=22 · แถว 00 "ไม่ตรง" อาจมากกว่า 0 ได้ถ้ามีการใช้งานหลังสำรอง
-- =====================================================================
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-ops-sets.py — ห้ามแก้ด้วยมือ (แก้ที่ supabase/ops/_src แล้วสร้างใหม่)
-- =====================================================================
-- PK Smart Attendance — ย้อนกลับ v1.0.1 → v1.0.0 (ฐานข้อมูล)
-- ใช้เมื่อ: v1.0.1 ทำให้ระบบใช้งานไม่ได้ และเจ้าของโครงการอนุมัติให้ย้อนกลับ (ดู ROLLBACK_GUIDE.md)
-- คำเตือน: การย้อนกลับจะนำช่องโหว่ SEC-001/SEC-005 กลับมา — ใช้ชั่วคราวเท่านั้น
-- ไม่ลบข้อมูล: คอลัมน์ change_reason / review_flags และค่า enum NOT_APPROVED คงอยู่ (ไม่กระทบ v1.0.0)
-- =====================================================================
begin;
-- 1) ถอด trigger / constraint / ฟังก์ชันใหม่
drop trigger if exists leave_records_stamp on public.leave_records;
drop trigger if exists work_assignments_stamp on public.work_assignments;
drop trigger if exists holidays_stamp on public.holidays;
drop trigger if exists leave_records_recompute on public.leave_records;
drop trigger if exists work_assignments_recompute on public.work_assignments;
drop trigger if exists holidays_recompute on public.holidays;
alter table public.system_settings drop constraint if exists system_settings_backup_same_org;
alter table public.work_assignments drop constraint if exists work_assignments_approver_same_org;
alter table public.correction_requests drop constraint if exists correction_requests_decider_same_org;
alter table public.office_locations drop constraint if exists office_locations_no_overlap;
drop function if exists public.admin_save_office(text, text, double precision, double precision, integer, jsonb, date, text);
drop function if exists public.confirm_office(uuid, text);

-- 2) Policy รุ่นเดิม
drop policy if exists profiles_self on public.profiles;
create policy profiles_self on public.profiles for select to authenticated
  using (id = auth.uid());
drop policy if exists roles_self on public.user_roles;
create policy roles_self on public.user_roles for select to authenticated
  using (user_id = auth.uid());
drop policy if exists ack_self on public.privacy_notice_acknowledgements;
create policy ack_self on public.privacy_notice_acknowledgements for select to authenticated
  using (user_id = auth.uid());
drop policy if exists leave_read on public.leave_records;
create policy leave_read on public.leave_records for select to authenticated
  using (user_id = auth.uid() or (organization_id = app.current_org_id() and app.is_staff_viewer()));
drop policy if exists assign_read on public.work_assignments;
create policy assign_read on public.work_assignments for select to authenticated
  using (user_id = auth.uid() or (organization_id = app.current_org_id() and app.is_staff_viewer()));

-- 3) ฟังก์ชันรุ่น v1.0.0 (คัดลอกจาก migration 0200/0300/0400/0500)
create or replace function app.is_staff_viewer() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_role('HR_OFFICER') or app.has_role('DIRECTOR')
$$;

create or replace function app.can_approve_for(p_subject_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
     and auth.uid() <> p_subject_user
     and exists (select 1 from public.profiles t where t.id = p_subject_user and t.organization_id = app.current_org_id())
     and (
       app.has_role('DIRECTOR')
       or exists (select 1 from public.system_settings s
                  where s.organization_id = app.current_org_id() and s.backup_approver_id = auth.uid())
     )
$$;

-- =====================================================================
-- Migration 0300: Attendance engine (Secure Database RPC)
-- Frontend ไม่มีสิทธิ์ INSERT attendance_events — ต้องผ่าน public.record_attendance เท่านั้น
-- =====================================================================

-- ---------------------------------------------------------------------
-- จำแนกพื้นที่ (Backend เป็นผลหลัก) — คำนึงถึงวงความคลาดเคลื่อน (accuracy)
-- ---------------------------------------------------------------------
create or replace function app.classify_location(
  p_org uuid, p_work_date date, p_lat double precision, p_lng double precision, p_accuracy double precision
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pt        extensions.geography := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;
  v_settings  public.system_settings;
  v_office    record;
  v_prov      public.province_boundaries;
  v_status    public.location_status;
  v_flags     text[] := '{}';
  v_office_in boolean := false;
  v_office_maybe boolean := false;
  v_in_prov   boolean;
  v_near_edge boolean;
begin
  select * into v_settings from public.system_settings where organization_id = p_org;

  -- สำนักงานที่ยืนยันแล้วและมีผล ณ วันลงเวลา (รองรับหลายสำนักงาน) — เลือกที่ใกล้ที่สุด
  select o.*, extensions.st_distance(o.location, v_pt) as dist,
         -- ภายในแน่นอน: ทั้งวงความคลาดเคลื่อนอยู่ในรัศมี หรืออยู่ใน polygon
         (case when o.boundary is not null
               then extensions.st_covers(o.boundary, extensions.st_buffer(v_pt, p_accuracy))
               else o.radius_m > p_accuracy and extensions.st_dwithin(o.location, v_pt, o.radius_m - p_accuracy) end) as certain_in,
         -- อาจอยู่ภายใน: วงความคลาดเคลื่อนแตะเขตสำนักงาน
         (case when o.boundary is not null
               then extensions.st_dwithin(o.boundary, v_pt, p_accuracy)
               else extensions.st_dwithin(o.location, v_pt, o.radius_m + p_accuracy) end) as maybe_in
    into v_office
  from public.office_locations o
  where o.organization_id = p_org and o.is_confirmed
    and o.effective_from <= p_work_date and (o.effective_to is null or o.effective_to >= p_work_date)
  order by (case when o.boundary is not null and extensions.st_dwithin(o.boundary, v_pt, p_accuracy) then 0 else 1 end),
           extensions.st_distance(o.location, v_pt)
  limit 1;

  if v_office.id is null then
    v_flags := v_flags || 'OFFICE_NOT_CONFIGURED'::text;
  else
    v_office_in := coalesce(v_office.certain_in, false);
    v_office_maybe := coalesce(v_office.maybe_in, false);
  end if;

  select * into v_prov from public.province_boundaries
  where province_code = coalesce(v_settings.home_province_code, 'TH-17') and is_active;

  if v_prov.id is null then
    v_flags := v_flags || 'BOUNDARY_NOT_CONFIGURED'::text;
  else
    v_in_prov := extensions.st_covers(v_prov.geom, v_pt);
    v_near_edge := extensions.st_dwithin(v_prov.boundary_line, v_pt, p_accuracy);
  end if;

  if v_office_in then
    v_status := 'OFFICE';
  elsif v_office_maybe then
    v_status := 'LOCATION_UNCERTAIN'; v_flags := v_flags || 'NEAR_OFFICE_EDGE'::text;
  elsif v_prov.id is null then
    v_status := 'LOCATION_UNCERTAIN';
  elsif v_near_edge then
    v_status := 'LOCATION_UNCERTAIN'; v_flags := v_flags || 'NEAR_PROVINCE_EDGE'::text;
  elsif v_in_prov then
    v_status := 'INSIDE_PROVINCE';
  else
    v_status := 'OUTSIDE_PROVINCE';
  end if;

  return jsonb_build_object(
    'location_status', v_status,
    'distance_from_office', case when v_office.id is null then null else round(v_office.dist::numeric, 1) end,
    'nearest_office_id', v_office.id,
    'office_config_version', case when v_office.id is null then null else v_office.office_code || '@v' || v_office.version end,
    'boundary_version', v_prov.dataset_version,
    'inside_province', v_in_prov,
    'flags', to_jsonb(v_flags)
  );
end $$;

-- ---------------------------------------------------------------------
-- วันทำงาน
-- ---------------------------------------------------------------------
create or replace function app.is_working_day(p_org uuid, p_date date) returns boolean
language sql stable security definer set search_path = '' as $$
  select extract(isodow from p_date)::smallint = any (s.workdays)
     and not exists (select 1 from public.holidays h where h.organization_id = p_org and h.holiday_date = p_date)
  from public.system_settings s where s.organization_id = p_org
$$;

-- สถานะการอนุมัติที่มีผลของ event (ล่าสุดจาก approval_records หรือค่าเริ่มต้น)
create or replace function app.effective_approval(p_event public.attendance_events) returns public.approval_status
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select a.decision::text::public.approval_status from public.approval_records a
     where a.subject_type = 'ATTENDANCE_EVENT' and a.subject_id = p_event.id
     order by a.decided_at desc limit 1),
    p_event.approval_status)
$$;

-- ---------------------------------------------------------------------
-- สรุปรายวัน (คำนวณใหม่ทุกครั้งที่มีการเปลี่ยนแปลง) — ไม่สรุป "ขาดราชการ" อัตโนมัติ
-- ---------------------------------------------------------------------
create or replace function app.recompute_daily_summary(p_user uuid, p_date date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org     uuid;
  v_s       public.system_settings;
  v_tz      text;
  v_in      public.attendance_events;
  v_out     public.attendance_events;
  v_working boolean;
  v_status  public.attendance_status;
  v_appr    public.approval_status := 'NOT_REQUIRED';
  v_a_in    public.approval_status;
  v_a_out   public.approval_status;
  v_late    boolean := false;
  v_early   boolean := false;
begin
  select p.organization_id, o.timezone into v_org, v_tz
  from public.profiles p join public.organizations o on o.id = p.organization_id where p.id = p_user;
  select * into v_s from public.system_settings where organization_id = v_org;
  v_working := coalesce(app.is_working_day(v_org, p_date), true);

  -- รายการที่แก้ไขโดยคำขอที่อนุมัติแล้ว มีลำดับเหนือกว่ารายการเดิม
  select * into v_in from public.attendance_events e
  where e.user_id = p_user and e.work_date = p_date and e.event_type = 'CHECK_IN'
  order by (e.source = 'CORRECTION') desc, e.created_at desc limit 1;
  select * into v_out from public.attendance_events e
  where e.user_id = p_user and e.work_date = p_date and e.event_type = 'CHECK_OUT'
  order by (e.source = 'CORRECTION') desc, e.created_at desc limit 1;

  if v_in.id is not null then v_a_in := app.effective_approval(v_in); end if;
  if v_out.id is not null then v_a_out := app.effective_approval(v_out); end if;
  if 'REJECTED' in (v_a_in, v_a_out) then v_appr := 'REJECTED';
  elsif 'PENDING' in (v_a_in, v_a_out) then v_appr := 'PENDING';
  elsif 'APPROVED' in (v_a_in, v_a_out) then v_appr := 'APPROVED';
  end if;

  if v_in.id is not null then
    v_late := (v_in.effective_time at time zone v_tz)::time > v_s.work_start + make_interval(mins => v_s.grace_minutes);
  end if;
  if v_out.id is not null then
    v_early := (v_out.effective_time at time zone v_tz)::time < v_s.work_end;
  end if;

  if exists (select 1 from public.leave_records l where l.user_id = p_user and p_date between l.start_date and l.end_date)
     or v_in.work_type = 'LEAVE' then
    v_status := 'ON_LEAVE';
  elsif v_in.id is null then
    if not v_working then v_status := 'NON_WORKING_DAY';
    elsif exists (select 1 from public.work_assignments w where w.user_id = p_user and p_date between w.start_date and w.end_date
                  and w.work_type = 'OFFICIAL_TRAVEL' and w.approved_by is not null) then v_status := 'OFFICIAL_DUTY';
    else v_status := 'NOT_CHECKED_IN';
    end if;
  elsif v_appr in ('PENDING', 'REJECTED') then
    v_status := 'PENDING_REVIEW';
  elsif v_in.work_type = 'OFFICIAL_TRAVEL' then
    v_status := 'OFFICIAL_DUTY';
  elsif not v_working then
    v_status := 'NON_WORKING_DAY';
  elsif v_late and v_early then v_status := 'LATE_AND_EARLY_LEAVE';
  elsif v_late then v_status := 'LATE';
  elsif v_early then v_status := 'EARLY_LEAVE';
  else v_status := 'ON_TIME';
  end if;

  insert into public.attendance_daily_summary as s (
    organization_id, user_id, work_date, check_in_event_id, check_out_event_id, check_in_at, check_out_at,
    work_type, location_status_in, location_status_out, attendance_status, approval_status, is_working_day, updated_at)
  values (v_org, p_user, p_date, v_in.id, v_out.id, v_in.effective_time, v_out.effective_time,
    coalesce(v_in.work_type, v_out.work_type), v_in.location_status, v_out.location_status, v_status, v_appr, v_working, now())
  on conflict (user_id, work_date) do update set
    check_in_event_id = excluded.check_in_event_id, check_out_event_id = excluded.check_out_event_id,
    check_in_at = excluded.check_in_at, check_out_at = excluded.check_out_at, work_type = excluded.work_type,
    location_status_in = excluded.location_status_in, location_status_out = excluded.location_status_out,
    attendance_status = excluded.attendance_status, approval_status = excluded.approval_status,
    is_working_day = excluded.is_working_day, updated_at = now();
end $$;

create or replace function app.next_reference(p_date date) returns text
language sql volatile security definer set search_path = '' as $$
  select 'PKSA-' || to_char(p_date, 'YYYYMMDD') || '-' || lpad(nextval('public.attendance_reference_seq')::text, 6, '0')
$$;

create or replace function app.event_json(e public.attendance_events) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', e.id, 'reference_no', e.reference_no, 'event_type', e.event_type, 'source', e.source,
    'server_timestamp', e.server_timestamp, 'effective_time', e.effective_time, 'work_date', e.work_date,
    'latitude', e.latitude, 'longitude', e.longitude, 'accuracy_meters', e.accuracy_meters,
    'distance_from_office', e.distance_from_office, 'location_status', e.location_status,
    'work_type', e.work_type, 'work_detail', e.work_detail, 'approval_status', app.effective_approval(e),
    'attendance_flags', e.attendance_flags, 'boundary_version', e.boundary_version,
    'office_config_version', e.office_config_version)
$$;

create or replace function app.fail(p_user uuid, p_type public.attendance_event_type, p_code text, p_message text, p_extra jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_user is not null then
    insert into public.attendance_attempts(user_id, event_type, result_code, attempted_at) values (p_user, p_type, p_code, app.server_now());
  end if;
  return jsonb_build_object('ok', false, 'code', p_code, 'message', p_message) || coalesce(p_extra, '{}');
end $$;

-- ---------------------------------------------------------------------
-- RPC หลัก: ลงเวลาเข้า/ออก
-- คืนค่า jsonb {ok, code, message, event?} — ไม่ raise เพื่อให้บันทึกความพยายาม (rate limit) ได้
-- ---------------------------------------------------------------------
create or replace function public.record_attendance(
  p_event_type          text,
  p_latitude            double precision,
  p_longitude           double precision,
  p_accuracy            double precision,
  p_position_timestamp  timestamptz,
  p_client_time         timestamptz,
  p_work_type           text,
  p_work_detail         text,
  p_outside_reason      text,
  p_approval_ref        text,
  p_idempotency_key     text
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  v_profile  public.profiles;
  v_s        public.system_settings;
  v_tz       text;
  v_now      timestamptz;
  v_date     date;
  v_type     public.attendance_event_type;
  v_wt       public.work_type;
  v_existing public.attendance_events;
  v_cls      jsonb;
  v_loc      public.location_status;
  v_flags    text[] := '{}';
  v_appr     public.approval_status := 'NOT_REQUIRED';
  v_prev     public.attendance_events;
  v_age_s    double precision;
  v_skew_s   integer;
  v_speed    double precision;
  v_has_assignment boolean;
  v_new      public.attendance_events;
  v_detail   text := nullif(btrim(coalesce(p_work_detail, '')), '');
  v_reason   text := nullif(btrim(coalesce(p_outside_reason, '')), '');
begin
  -- 1) Authentication & account
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 'AUTH_REQUIRED', 'message', 'กรุณาเข้าสู่ระบบ');
  end if;
  select * into v_profile from public.profiles where id = v_uid;
  if v_profile.id is null or v_profile.status <> 'ACTIVE' then
    return app.fail(null, null, 'ACCOUNT_INACTIVE', 'บัญชีผู้ใช้ไม่อยู่ในสถานะใช้งาน กรุณาติดต่อผู้ดูแลระบบ');
  end if;

  -- 2) Input validation (server-side)
  begin
    v_type := p_event_type::public.attendance_event_type;
    v_wt := coalesce(nullif(p_work_type, ''), 'OFFICE')::public.work_type;
  exception when invalid_text_representation then
    return app.fail(v_uid, null, 'INVALID_INPUT', 'ประเภทการลงเวลาหรือประเภทงานไม่ถูกต้อง');
  end;
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{8,80}$' then
    return app.fail(v_uid, v_type, 'INVALID_INPUT', 'รหัสอ้างอิงคำขอไม่ถูกต้อง');
  end if;
  if v_wt = 'LEAVE' then
    return app.fail(v_uid, v_type, 'INVALID_WORK_TYPE', 'การลาราชการบันทึกโดยเจ้าหน้าที่บริหารงานบุคคล ไม่ต้องลงเวลา');
  end if;
  if length(v_detail) > 500 or length(v_reason) > 500 or length(p_approval_ref) > 100 then
    return app.fail(v_uid, v_type, 'INVALID_INPUT', 'ข้อความยาวเกินกำหนด');
  end if;

  -- 3) Serialize per user (กันกดซ้ำ/ส่งพร้อมกัน) + idempotency
  perform pg_advisory_xact_lock(hashtextextended('pksa:' || v_uid::text, 0));
  select * into v_existing from public.attendance_events where user_id = v_uid and idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    return jsonb_build_object('ok', true, 'code', 'REPLAYED', 'message', 'รายการนี้บันทึกไว้แล้ว', 'event', app.event_json(v_existing));
  end if;

  select * into v_s from public.system_settings where organization_id = v_profile.organization_id;
  select timezone into v_tz from public.organizations where id = v_profile.organization_id;

  -- 4) Rate limiting
  if (select count(*) from public.attendance_attempts a
      where a.user_id = v_uid and a.attempted_at > app.server_now() - interval '1 minute') >= v_s.rate_limit_per_minute then
    return app.fail(v_uid, v_type, 'RATE_LIMITED', 'ส่งคำขอถี่เกินไป กรุณารอ 1 นาทีแล้วลองใหม่');
  end if;

  -- 5) Privacy notice (รับทราบ ≠ ความยินยอม)
  if not exists (select 1 from public.privacy_notice_acknowledgements k
                 where k.user_id = v_uid and k.notice_version = v_s.privacy_notice_version) then
    return app.fail(v_uid, v_type, 'PRIVACY_NOTICE_REQUIRED', 'กรุณาอ่านและรับทราบประกาศความเป็นส่วนตัวก่อนลงเวลา');
  end if;

  -- 6) Position validation
  if p_latitude is null or p_longitude is null or p_accuracy is null or p_position_timestamp is null then
    return app.fail(v_uid, v_type, 'LOCATION_UNAVAILABLE', 'ไม่ได้รับพิกัด กรุณาเปิดตำแหน่งที่ตั้งหรือยื่นคำขอลงเวลาด้วยเหตุจำเป็น');
  end if;
  if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 or p_accuracy <= 0 or p_accuracy > 100000
     or p_latitude = 'NaN'::float8 or p_longitude = 'NaN'::float8 then
    return app.fail(v_uid, v_type, 'INVALID_INPUT', 'ค่าพิกัดไม่ถูกต้อง');
  end if;
  if p_accuracy > v_s.accuracy_threshold_m then
    return app.fail(v_uid, v_type, 'ACCURACY_TOO_LOW',
      format('ความแม่นยำของพิกัด ±%s ม. เกินเกณฑ์ %s ม. กรุณาลองใหม่ในที่โล่ง หรือยื่นคำขอลงเวลาด้วยเหตุจำเป็น', round(p_accuracy::numeric), v_s.accuracy_threshold_m),
      jsonb_build_object('threshold_m', v_s.accuracy_threshold_m));
  end if;

  v_now := app.server_now();
  v_date := (v_now at time zone v_tz)::date;

  -- ความสดใหม่ของพิกัด: วัดเทียบนาฬิกาเครื่องเดียวกัน (ไม่ขึ้นกับการตั้งเวลาเครื่องผิด)
  v_age_s := extract(epoch from (coalesce(p_client_time, v_now) - p_position_timestamp));
  if v_age_s > v_s.max_position_age_s or v_age_s < -5 then
    return app.fail(v_uid, v_type, 'POSITION_STALE', 'พิกัดเก่าเกินไป กรุณาลองใหม่เพื่ออ่านพิกัดปัจจุบัน');
  end if;
  if p_client_time is not null then
    v_skew_s := round(extract(epoch from (p_client_time - v_now)));
    if abs(v_skew_s) > v_s.clock_skew_flag_s then v_flags := v_flags || 'DEVICE_CLOCK_SKEW'::text; end if;
  end if;

  -- 7) ลำดับ Check-in / Check-out
  if v_type = 'CHECK_IN' then
    if exists (select 1 from public.attendance_events where user_id = v_uid and work_date = v_date and event_type = 'CHECK_IN' and source = 'DEVICE_GPS') then
      return app.fail(v_uid, v_type, 'ALREADY_CHECKED_IN', 'วันนี้ลงเวลาเข้าแล้ว');
    end if;
  else
    if exists (select 1 from public.attendance_events where user_id = v_uid and work_date = v_date and event_type = 'CHECK_OUT' and source = 'DEVICE_GPS') then
      return app.fail(v_uid, v_type, 'ALREADY_CHECKED_OUT', 'วันนี้ลงเวลาออกแล้ว');
    end if;
    if not exists (select 1 from public.attendance_events where user_id = v_uid and work_date = v_date and event_type = 'CHECK_IN') then
      return app.fail(v_uid, v_type, 'CHECK_IN_REQUIRED', 'ยังไม่ได้ลงเวลาเข้าในวันนี้ กรุณาลงเวลาเข้าก่อน หรือยื่นคำขอแก้ไข');
    end if;
  end if;

  -- 8) จำแนกพื้นที่ (PostGIS)
  v_cls := app.classify_location(v_profile.organization_id, v_date, p_latitude, p_longitude, p_accuracy);
  v_loc := (v_cls ->> 'location_status')::public.location_status;
  v_flags := v_flags || array(select jsonb_array_elements_text(v_cls -> 'flags'));

  if v_loc in ('INSIDE_PROVINCE', 'OUTSIDE_PROVINCE') and v_wt = 'OFFICE' then
    return app.fail(v_uid, v_type, 'WORK_TYPE_REQUIRED', 'ท่านอยู่นอกสำนักงาน กรุณาเลือกประเภทการปฏิบัติราชการและระบุรายละเอียด',
      jsonb_build_object('location_status', v_loc, 'distance_from_office', v_cls -> 'distance_from_office'));
  end if;
  if v_wt <> 'OFFICE' and coalesce(length(v_detail), 0) < 5 then
    return app.fail(v_uid, v_type, 'WORK_DETAIL_REQUIRED', 'กรุณาระบุรายละเอียดภารกิจ (อย่างน้อย 5 ตัวอักษร)',
      jsonb_build_object('location_status', v_loc));
  end if;
  if v_loc = 'OUTSIDE_PROVINCE' and coalesce(length(v_reason), 0) < 5 then
    return app.fail(v_uid, v_type, 'OUTSIDE_REASON_REQUIRED', 'ท่านอยู่นอกจังหวัด กรุณาระบุเหตุผลและเลขที่หนังสืออนุมัติ (ถ้ามี)',
      jsonb_build_object('location_status', v_loc));
  end if;

  -- 9) สัญญาณผิดปกติ (ไม่ใช่หลักฐานการทุจริต) — ความเร็วระหว่างสองจุด
  select * into v_prev from public.attendance_events
  where user_id = v_uid and source = 'DEVICE_GPS' and location is not null
    and server_timestamp > v_now - interval '24 hours'
  order by server_timestamp desc limit 1;
  if v_prev.id is not null then
    v_speed := extensions.st_distance(v_prev.location,
                 extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography)
               / greatest(extract(epoch from (v_now - v_prev.server_timestamp)), 60) * 3.6;
    if v_speed > v_s.max_speed_kmh then v_flags := v_flags || 'SPEED_ANOMALY'::text; end if;
  end if;

  if not coalesce(app.is_working_day(v_profile.organization_id, v_date), true) then
    v_flags := v_flags || 'NON_WORKING_DAY'::text;
  end if;
  if v_type = 'CHECK_IN' and (v_now at time zone v_tz)::time > v_s.work_start + make_interval(mins => v_s.grace_minutes) then
    v_flags := v_flags || 'LATE'::text;
  elsif v_type = 'CHECK_OUT' and (v_now at time zone v_tz)::time < v_s.work_end then
    v_flags := v_flags || 'EARLY_LEAVE'::text;
  end if;

  -- 10) สถานะการอนุมัติ (แยกจากสถานะพื้นที่และสถานะการลงเวลา)
  select exists (select 1 from public.work_assignments w
                 where w.user_id = v_uid and v_date between w.start_date and w.end_date
                   and w.approved_by is not null and w.work_type = v_wt) into v_has_assignment;
  if v_loc = 'OFFICE' and v_wt = 'OFFICE' then
    v_appr := 'NOT_REQUIRED';
  elsif v_loc in ('LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE') then
    v_appr := 'PENDING';
  elsif v_has_assignment then
    v_appr := 'NOT_REQUIRED'; v_flags := v_flags || 'COVERED_BY_ASSIGNMENT'::text;
  else
    v_appr := 'PENDING';
  end if;
  if 'SPEED_ANOMALY' = any (v_flags) then v_appr := 'PENDING'; end if;

  -- 11) บันทึก (transaction เดียว)
  insert into public.attendance_events (
    reference_no, organization_id, user_id, event_type, source, server_timestamp, effective_time,
    position_timestamp, client_reported_time, clock_skew_s, work_date, latitude, longitude, accuracy_meters, location,
    distance_from_office, nearest_office_id, location_status, work_type, work_detail, outside_reason, approval_ref,
    approval_status, attendance_flags, boundary_version, office_config_version, idempotency_key)
  values (
    app.next_reference(v_date), v_profile.organization_id, v_uid, v_type, 'DEVICE_GPS', v_now, v_now,
    p_position_timestamp, p_client_time, v_skew_s, v_date, p_latitude, p_longitude, p_accuracy,
    extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
    (v_cls ->> 'distance_from_office')::double precision, (v_cls ->> 'nearest_office_id')::uuid, v_loc, v_wt, v_detail,
    v_reason, nullif(btrim(coalesce(p_approval_ref, '')), ''), v_appr, v_flags,
    v_cls ->> 'boundary_version', v_cls ->> 'office_config_version', p_idempotency_key)
  returning * into v_new;

  insert into public.attendance_attempts(user_id, event_type, result_code, attempted_at) values (v_uid, v_type, 'OK', v_now);
  perform app.recompute_daily_summary(v_uid, v_date);
  perform app.audit(v_profile.organization_id, 'ATTENDANCE_' || v_type, 'attendance_events', v_new.id::text,
    jsonb_build_object('reference_no', v_new.reference_no, 'location_status', v_loc, 'approval_status', v_appr, 'flags', v_flags));

  return jsonb_build_object('ok', true, 'code', 'RECORDED', 'message', 'บันทึกเวลาเรียบร้อย', 'event', app.event_json(v_new));
exception
  when unique_violation then
    -- แข่งกันส่งพร้อมกัน: อีกคำขอบันทึกไปแล้ว
    return jsonb_build_object('ok', false, 'code', case when v_type = 'CHECK_IN' then 'ALREADY_CHECKED_IN' else 'ALREADY_CHECKED_OUT' end,
                              'message', 'มีการบันทึกรายการนี้แล้ว');
end $$;

-- ---------------------------------------------------------------------
-- ข้อมูลหน้าหลักของผู้ใช้
-- ---------------------------------------------------------------------
create or replace function public.get_my_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_p public.profiles; v_s public.system_settings; v_tz text; v_now timestamptz := app.server_now(); v_date date; v_org public.organizations;
begin
  select * into v_p from public.profiles where id = auth.uid();
  if v_p.id is null then return jsonb_build_object('ok', false, 'code', 'NO_PROFILE'); end if;
  select * into v_org from public.organizations where id = v_p.organization_id;
  select * into v_s from public.system_settings where organization_id = v_p.organization_id;
  v_tz := v_org.timezone;
  v_date := (v_now at time zone v_tz)::date;
  return jsonb_build_object(
    'ok', true,
    'server_time', v_now,
    'work_date', v_date,
    'profile', jsonb_build_object('id', v_p.id, 'employee_code', v_p.employee_code, 'first_name', v_p.first_name,
      'last_name', v_p.last_name, 'position', v_p.position, 'status', v_p.status,
      'work_group', (select g.name from public.work_groups g where g.id = v_p.work_group_id)),
    'organization', jsonb_build_object('id', v_org.id, 'name_th', v_org.name_th, 'is_demo', v_org.is_demo, 'timezone', v_tz),
    'roles', coalesce((select jsonb_agg(r.role order by r.role) from public.user_roles r where r.user_id = v_p.id), '[]'),
    'settings', jsonb_build_object('accuracy_threshold_m', v_s.accuracy_threshold_m, 'max_position_age_s', v_s.max_position_age_s,
      'work_start', v_s.work_start, 'work_end', v_s.work_end, 'grace_minutes', v_s.grace_minutes,
      'privacy_notice_version', v_s.privacy_notice_version, 'reverse_geocoding_enabled', v_s.reverse_geocoding_enabled,
      'require_mfa_for_privileged', v_s.require_mfa_for_privileged, 'calendar_note', v_s.calendar_note),
    'privacy_acknowledged', exists (select 1 from public.privacy_notice_acknowledgements k where k.user_id = v_p.id and k.notice_version = v_s.privacy_notice_version),
    'is_working_day', app.is_working_day(v_p.organization_id, v_date),
    'holiday', (select h.name from public.holidays h where h.organization_id = v_p.organization_id and h.holiday_date = v_date),
    'today', coalesce((select jsonb_agg(app.event_json(e) order by e.created_at) from public.attendance_events e
                       where e.user_id = v_p.id and e.work_date = v_date), '[]'),
    'summary', (select to_jsonb(s) from public.attendance_daily_summary s where s.user_id = v_p.id and s.work_date = v_date),
    'can_approve', app.has_role('DIRECTOR') or v_s.backup_approver_id = v_p.id
  );
end $$;

create or replace function public.acknowledge_privacy_notice(p_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_p public.profiles; v_s public.system_settings;
begin
  select * into v_p from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if v_p.id is null then raise exception 'ACCOUNT_INACTIVE' using errcode = '42501'; end if;
  select * into v_s from public.system_settings where organization_id = v_p.organization_id;
  if p_version is distinct from v_s.privacy_notice_version then raise exception 'NOTICE_VERSION_MISMATCH' using errcode = '22023'; end if;
  insert into public.privacy_notice_acknowledgements(organization_id, user_id, notice_version)
  values (v_p.organization_id, v_p.id, p_version) on conflict (user_id, notice_version) do nothing;
  perform app.audit(v_p.organization_id, 'PRIVACY_NOTICE_ACK', 'privacy_notice', p_version, '{}');
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public.record_attendance(text, double precision, double precision, double precision, timestamptz, timestamptz, text, text, text, text, text) from public, anon;
revoke execute on function public.get_my_status() from public, anon;
revoke execute on function public.acknowledge_privacy_notice(text) from public, anon;
grant execute on function public.record_attendance(text, double precision, double precision, double precision, timestamptz, timestamptz, text, text, text, text, text) to authenticated;
grant execute on function public.get_my_status() to authenticated;
grant execute on function public.acknowledge_privacy_notice(text) to authenticated;
revoke execute on all functions in schema app from public, anon;


-- =====================================================================
-- Migration 0400: คำขอแก้ไข / ลงเวลาด้วยเหตุจำเป็น และการอนุมัติ
-- ห้ามแก้ไขต้นฉบับ: การอนุมัติสร้างรายการใหม่ (source = CORRECTION) อ้างอิงคำขอ
-- =====================================================================

create or replace function public.submit_correction_request(
  p_work_date            date,
  p_request_type         text,
  p_requested_event_type text,
  p_requested_time       timestamptz,
  p_requested_work_type  text,
  p_requested_work_detail text,
  p_reason               text,
  p_evidence_note        text,
  p_target_event_id      uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_p      public.profiles;
  v_s      public.system_settings;
  v_tz     text;
  v_now    timestamptz := app.server_now();
  v_today  date;
  v_target public.attendance_events;
  v_id     uuid;
  v_rt     public.correction_type;
  v_et     public.attendance_event_type;
  v_wt     public.work_type;
begin
  select * into v_p from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if v_p.id is null then return jsonb_build_object('ok', false, 'code', 'ACCOUNT_INACTIVE', 'message', 'บัญชีไม่อยู่ในสถานะใช้งาน'); end if;
  select * into v_s from public.system_settings where organization_id = v_p.organization_id;
  select timezone into v_tz from public.organizations where id = v_p.organization_id;
  v_today := (v_now at time zone v_tz)::date;

  begin
    v_rt := p_request_type::public.correction_type;
    v_et := p_requested_event_type::public.attendance_event_type;
    v_wt := p_requested_work_type::public.work_type;
  exception when invalid_text_representation then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อมูลประเภทคำขอไม่ถูกต้อง');
  end;
  if p_work_date is null or p_work_date > v_today then
    return jsonb_build_object('ok', false, 'code', 'INVALID_DATE', 'message', 'ไม่สามารถยื่นคำขอสำหรับวันในอนาคต');
  end if;
  if p_work_date < v_today - v_s.correction_window_days then
    return jsonb_build_object('ok', false, 'code', 'OUT_OF_WINDOW', 'message', format('ยื่นคำขอย้อนหลังได้ไม่เกิน %s วัน', v_s.correction_window_days));
  end if;
  if p_requested_time is null or p_requested_time > v_now or (p_requested_time at time zone v_tz)::date <> p_work_date then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TIME', 'message', 'เวลาที่ขอต้องอยู่ในวันที่ระบุและไม่เป็นเวลาในอนาคต');
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then
    return jsonb_build_object('ok', false, 'code', 'REASON_REQUIRED', 'message', 'กรุณาระบุเหตุผลอย่างน้อย 10 ตัวอักษร');
  end if;
  if v_wt <> 'OFFICE' and v_wt <> 'LEAVE' and length(btrim(coalesce(p_requested_work_detail, ''))) < 5 then
    return jsonb_build_object('ok', false, 'code', 'WORK_DETAIL_REQUIRED', 'message', 'กรุณาระบุรายละเอียดภารกิจ');
  end if;
  if length(p_requested_work_detail) > 500 or length(p_reason) > 1000 or length(p_evidence_note) > 500 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อความยาวเกินกำหนด');
  end if;

  if p_target_event_id is not null then
    select * into v_target from public.attendance_events where id = p_target_event_id and user_id = v_p.id;
    if v_target.id is null or v_target.work_date <> p_work_date or v_target.event_type <> v_et then
      return jsonb_build_object('ok', false, 'code', 'INVALID_TARGET', 'message', 'ไม่พบรายการเดิมที่ต้องการแก้ไข');
    end if;
  end if;

  begin
    insert into public.correction_requests (
      organization_id, user_id, work_date, request_type, target_event_id, original_data, requested_event_type,
      requested_time, requested_work_type, requested_work_detail, reason, evidence_note, submitted_at)
    values (v_p.organization_id, v_p.id, p_work_date, v_rt, v_target.id,
      case when v_target.id is null then null else app.event_json(v_target) end,
      v_et, p_requested_time, v_wt, nullif(btrim(coalesce(p_requested_work_detail, '')), ''), btrim(p_reason),
      nullif(btrim(coalesce(p_evidence_note, '')), ''), v_now)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'code', 'DUPLICATE_PENDING', 'message', 'มีคำขอที่รอพิจารณาสำหรับวันและประเภทนี้อยู่แล้ว');
  end;

  perform app.audit(v_p.organization_id, 'CORRECTION_SUBMITTED', 'correction_requests', v_id::text,
    jsonb_build_object('work_date', p_work_date, 'type', v_rt, 'event_type', v_et));
  return jsonb_build_object('ok', true, 'code', 'SUBMITTED', 'message', 'ส่งคำขอเรียบร้อย รอผู้มีอำนาจพิจารณา', 'id', v_id);
end $$;

create or replace function public.cancel_correction_request(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_r public.correction_requests;
begin
  select * into v_r from public.correction_requests where id = p_id and user_id = auth.uid() and status = 'PENDING' for update;
  if v_r.id is null then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบคำขอที่ยกเลิกได้'); end if;
  update public.correction_requests set status = 'CANCELLED' where id = p_id;
  perform app.audit(v_r.organization_id, 'CORRECTION_CANCELLED', 'correction_requests', p_id::text, '{}');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.decide_correction_request(p_id uuid, p_decision text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_r   public.correction_requests;
  v_dec public.decision;
  v_now timestamptz := app.server_now();
  v_ev  public.attendance_events;
begin
  begin v_dec := p_decision::public.decision;
  exception when invalid_text_representation then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ผลการพิจารณาไม่ถูกต้อง');
  end;
  select * into v_r from public.correction_requests where id = p_id for update;
  if v_r.id is null or v_r.organization_id is distinct from app.current_org_id() then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบคำขอ');
  end if;
  if v_r.user_id = auth.uid() then
    return jsonb_build_object('ok', false, 'code', 'SELF_APPROVAL_FORBIDDEN', 'message', 'ไม่สามารถพิจารณาคำขอของตนเองได้ ต้องให้ผู้มีอำนาจอนุมัติสำรองพิจารณา');
  end if;
  if not app.can_approve_for(v_r.user_id) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ท่านไม่มีอำนาจพิจารณาคำขอนี้');
  end if;
  if v_r.status <> 'PENDING' then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_DECIDED', 'message', 'คำขอนี้ได้รับการพิจารณาแล้ว');
  end if;
  if v_dec = 'REJECTED' and length(btrim(coalesce(p_reason, ''))) < 5 then
    return jsonb_build_object('ok', false, 'code', 'REASON_REQUIRED', 'message', 'กรุณาระบุเหตุผลที่ไม่อนุมัติ');
  end if;

  if v_dec = 'APPROVED' then
    insert into public.attendance_events (
      reference_no, organization_id, user_id, event_type, source, server_timestamp, effective_time, work_date,
      latitude, longitude, accuracy_meters, location, distance_from_office, nearest_office_id,
      location_status, work_type, work_detail, approval_status, attendance_flags, boundary_version, office_config_version,
      idempotency_key, correction_request_id)
    select app.next_reference(v_r.work_date), v_r.organization_id, v_r.user_id, v_r.requested_event_type, 'CORRECTION',
      v_now, v_r.requested_time, v_r.work_date,
      t.latitude, t.longitude, t.accuracy_meters, t.location, t.distance_from_office, t.nearest_office_id,
      coalesce(t.location_status, 'LOCATION_UNAVAILABLE'), v_r.requested_work_type, v_r.requested_work_detail,
      'APPROVED', array['CORRECTED', 'REQ_' || v_r.request_type::text], t.boundary_version, t.office_config_version,
      'corr-' || v_r.id::text, v_r.id
    from (select 1) x left join public.attendance_events t on t.id = v_r.target_event_id
    returning * into v_ev;
  end if;

  update public.correction_requests
     set status = v_dec::text::public.request_status, decided_by = auth.uid(), decided_at = v_now,
         decision_reason = nullif(btrim(coalesce(p_reason, '')), ''), resulting_event_id = v_ev.id
   where id = p_id;

  insert into public.approval_records(organization_id, subject_type, subject_id, subject_user_id, decision, reason, decided_by, decided_at)
  values (v_r.organization_id, 'CORRECTION_REQUEST', v_r.id, v_r.user_id, v_dec, nullif(btrim(coalesce(p_reason, '')), ''), auth.uid(), v_now);

  perform app.recompute_daily_summary(v_r.user_id, v_r.work_date);
  perform app.audit(v_r.organization_id, 'CORRECTION_' || v_dec::text, 'correction_requests', v_r.id::text,
    jsonb_build_object('resulting_event_id', v_ev.id, 'reference_no', v_ev.reference_no, 'reason', p_reason));
  return jsonb_build_object('ok', true, 'code', v_dec, 'reference_no', v_ev.reference_no);
end $$;

-- พิจารณารายการลงเวลาที่ "รอพิจารณา" (เช่น นอกจังหวัด/พิกัดไม่แน่นอน) — ไม่แก้ event เดิม บันทึกใน approval_records
create or replace function public.decide_attendance_event(p_event_id uuid, p_decision text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_e public.attendance_events; v_dec public.decision;
begin
  begin v_dec := p_decision::public.decision;
  exception when invalid_text_representation then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ผลการพิจารณาไม่ถูกต้อง');
  end;
  select * into v_e from public.attendance_events where id = p_event_id;
  if v_e.id is null or v_e.organization_id is distinct from app.current_org_id() then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบรายการ');
  end if;
  if v_e.user_id = auth.uid() then
    return jsonb_build_object('ok', false, 'code', 'SELF_APPROVAL_FORBIDDEN', 'message', 'ไม่สามารถพิจารณารายการของตนเองได้');
  end if;
  if not app.can_approve_for(v_e.user_id) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ท่านไม่มีอำนาจพิจารณารายการนี้');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pksa-appr:' || v_e.id::text, 0));
  if app.effective_approval(v_e) <> 'PENDING' then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_DECIDED', 'message', 'รายการนี้ได้รับการพิจารณาแล้ว');
  end if;
  if v_dec = 'REJECTED' and length(btrim(coalesce(p_reason, ''))) < 5 then
    return jsonb_build_object('ok', false, 'code', 'REASON_REQUIRED', 'message', 'กรุณาระบุเหตุผลที่ไม่อนุมัติ');
  end if;
  insert into public.approval_records(organization_id, subject_type, subject_id, subject_user_id, decision, reason, decided_by, decided_at)
  values (v_e.organization_id, 'ATTENDANCE_EVENT', v_e.id, v_e.user_id, v_dec, nullif(btrim(coalesce(p_reason, '')), ''), auth.uid(), app.server_now());
  perform app.recompute_daily_summary(v_e.user_id, v_e.work_date);
  perform app.audit(v_e.organization_id, 'ATTENDANCE_' || v_dec::text, 'attendance_events', v_e.id::text,
    jsonb_build_object('reference_no', v_e.reference_no, 'reason', p_reason));
  return jsonb_build_object('ok', true, 'code', v_dec);
end $$;

-- รายการรอพิจารณาที่ผู้เรียกมีอำนาจ
create or replace function public.list_pending_approvals() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(app.event_json(e) || jsonb_build_object('user_name', p.first_name || ' ' || p.last_name,
               'outside_reason', e.outside_reason, 'approval_ref', e.approval_ref) order by e.server_timestamp)
      from public.attendance_events e join public.profiles p on p.id = e.user_id
      where e.organization_id = app.current_org_id() and app.effective_approval(e) = 'PENDING' and app.can_approve_for(e.user_id)), '[]'),
    'corrections', coalesce((
      select jsonb_agg(to_jsonb(c) || jsonb_build_object('user_name', p.first_name || ' ' || p.last_name) order by c.submitted_at)
      from public.correction_requests c join public.profiles p on p.id = c.user_id
      where c.organization_id = app.current_org_id() and c.status = 'PENDING' and app.can_approve_for(c.user_id)), '[]'))
$$;

revoke execute on function public.submit_correction_request(date, text, text, timestamptz, text, text, text, text, uuid) from public, anon;
revoke execute on function public.cancel_correction_request(uuid) from public, anon;
revoke execute on function public.decide_correction_request(uuid, text, text) from public, anon;
revoke execute on function public.decide_attendance_event(uuid, text, text) from public, anon;
revoke execute on function public.list_pending_approvals() from public, anon;
grant execute on function public.submit_correction_request(date, text, text, timestamptz, text, text, text, text, uuid) to authenticated;
grant execute on function public.cancel_correction_request(uuid) to authenticated;
grant execute on function public.decide_correction_request(uuid, text, text) to authenticated;
grant execute on function public.decide_attendance_event(uuid, text, text) to authenticated;
grant execute on function public.list_pending_approvals() to authenticated;


-- =====================================================================
-- Migration 0500: Administration, dashboard, reports, retention, hardening
-- =====================================================================

-- ---------------------------------------------------------------------
-- สำนักงาน (หลายแห่ง + ประวัติตามช่วงเวลาที่มีผล) — ต้องยืนยันก่อนใช้งาน
-- ---------------------------------------------------------------------
create or replace function public.admin_save_office(
  p_office_code text, p_name text, p_latitude double precision, p_longitude double precision,
  p_radius_m integer, p_boundary_geojson jsonb, p_effective_from date
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id(); v_ver integer; v_id uuid; v_boundary extensions.geography;
begin
  if not app.has_role('SYSTEM_ADMIN') then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'เฉพาะผู้ดูแลระบบ');
  end if;
  if p_latitude is null or p_longitude is null or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'พิกัดไม่ถูกต้อง');
  end if;
  if p_radius_m is null or p_radius_m not between 10 and 5000 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'รัศมีต้องอยู่ระหว่าง 10–5,000 เมตร');
  end if;
  if p_effective_from is null then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'กรุณาระบุวันที่มีผล');
  end if;
  if p_boundary_geojson is not null and p_boundary_geojson <> 'null'::jsonb then
    begin
      v_boundary := extensions.st_multi(extensions.st_setsrid(extensions.st_geomfromgeojson(p_boundary_geojson::text), 4326))::extensions.geography;
      if not extensions.st_isvalid(v_boundary::extensions.geometry)
         or extensions.geometrytype(v_boundary::extensions.geometry) <> 'MULTIPOLYGON' then
        return jsonb_build_object('ok', false, 'code', 'INVALID_GEOMETRY', 'message', 'ขอบเขตสำนักงานต้องเป็น Polygon ที่ถูกต้อง');
      end if;
    exception when others then
      return jsonb_build_object('ok', false, 'code', 'INVALID_GEOMETRY', 'message', 'อ่าน GeoJSON ของขอบเขตสำนักงานไม่ได้');
    end;
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.office_locations
   where organization_id = v_org and office_code = p_office_code;
  insert into public.office_locations(organization_id, office_code, name, latitude, longitude, location, radius_m, boundary,
                                      version, effective_from, is_confirmed, created_by)
  values (v_org, p_office_code, btrim(p_name), p_latitude, p_longitude,
          extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
          p_radius_m, v_boundary, v_ver, p_effective_from, false, auth.uid())
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'version', v_ver, 'message', 'บันทึกแล้ว — ต้องกด "ยืนยันพิกัด" ก่อนมีผลใช้งาน');
end $$;

create or replace function public.confirm_office(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_o public.office_locations;
begin
  if not (app.has_role('SYSTEM_ADMIN') or app.has_role('DIRECTOR')) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ไม่มีสิทธิ์ยืนยันพิกัดสำนักงาน');
  end if;
  select * into v_o from public.office_locations where id = p_id and organization_id = app.current_org_id() for update;
  if v_o.id is null or v_o.is_confirmed then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบรายการที่รอยืนยัน');
  end if;
  if exists (select 1 from public.office_locations o where o.organization_id = v_o.organization_id and o.office_code = v_o.office_code
             and o.is_confirmed and o.effective_from >= v_o.effective_from) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_EFFECTIVE_DATE', 'message', 'วันที่มีผลต้องหลังจากค่าที่ใช้อยู่');
  end if;
  update public.office_locations set effective_to = v_o.effective_from - 1
   where organization_id = v_o.organization_id and office_code = v_o.office_code and is_confirmed
     and (effective_to is null or effective_to >= v_o.effective_from);
  update public.office_locations set is_confirmed = true, confirmed_by = auth.uid(), confirmed_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- สิ้นสุดการใช้งานสำนักงาน (เช่น ย้ายที่ตั้ง) — ไม่ลบประวัติ
create or replace function public.retire_office(p_id uuid, p_effective_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_role('SYSTEM_ADMIN') then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED'); end if;
  update public.office_locations set effective_to = p_effective_to
   where id = p_id and organization_id = app.current_org_id() and p_effective_to >= effective_from;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบรายการ หรือวันที่ไม่ถูกต้อง'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- ตั้งค่าระบบ (whitelist + ตรวจค่าโดย CHECK constraint)
-- ---------------------------------------------------------------------
create or replace function public.admin_update_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := app.current_org_id();
  v_allowed text[] := array['accuracy_threshold_m','max_position_age_s','clock_skew_flag_s','work_start','work_end','grace_minutes',
    'workdays','max_speed_kmh','rate_limit_per_minute','correction_window_days','backup_approver_id','require_mfa_for_privileged',
    'reverse_geocoding_enabled','privacy_notice_version','retention_days','retention_policy_approved','home_province_code','calendar_note'];
  v_key text;
begin
  if not app.has_role('SYSTEM_ADMIN') then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'เฉพาะผู้ดูแลระบบ');
  end if;
  for v_key in select jsonb_object_keys(p) loop
    if not v_key = any (v_allowed) then
      return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ไม่รู้จักค่าตั้ง: ' || v_key);
    end if;
  end loop;
  if p ? 'backup_approver_id' and p ->> 'backup_approver_id' is not null and not exists (
       select 1 from public.profiles where id = (p ->> 'backup_approver_id')::uuid and organization_id = v_org and status = 'ACTIVE') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ผู้อนุมัติสำรองไม่ถูกต้อง');
  end if;
  begin
    update public.system_settings s set
      accuracy_threshold_m = coalesce((p ->> 'accuracy_threshold_m')::int, s.accuracy_threshold_m),
      max_position_age_s = coalesce((p ->> 'max_position_age_s')::int, s.max_position_age_s),
      clock_skew_flag_s = coalesce((p ->> 'clock_skew_flag_s')::int, s.clock_skew_flag_s),
      work_start = coalesce((p ->> 'work_start')::time, s.work_start),
      work_end = coalesce((p ->> 'work_end')::time, s.work_end),
      grace_minutes = coalesce((p ->> 'grace_minutes')::int, s.grace_minutes),
      workdays = coalesce((select array_agg(x::smallint order by x::int) from jsonb_array_elements_text(p -> 'workdays') x), s.workdays),
      max_speed_kmh = coalesce((p ->> 'max_speed_kmh')::int, s.max_speed_kmh),
      rate_limit_per_minute = coalesce((p ->> 'rate_limit_per_minute')::int, s.rate_limit_per_minute),
      correction_window_days = coalesce((p ->> 'correction_window_days')::int, s.correction_window_days),
      backup_approver_id = case when p ? 'backup_approver_id' then (p ->> 'backup_approver_id')::uuid else s.backup_approver_id end,
      require_mfa_for_privileged = coalesce((p ->> 'require_mfa_for_privileged')::boolean, s.require_mfa_for_privileged),
      reverse_geocoding_enabled = coalesce((p ->> 'reverse_geocoding_enabled')::boolean, s.reverse_geocoding_enabled),
      privacy_notice_version = coalesce(p ->> 'privacy_notice_version', s.privacy_notice_version),
      retention_days = case when p ? 'retention_days' then (p ->> 'retention_days')::int else s.retention_days end,
      retention_policy_approved = coalesce((p ->> 'retention_policy_approved')::boolean, s.retention_policy_approved),
      home_province_code = coalesce(p ->> 'home_province_code', s.home_province_code),
      calendar_note = coalesce(p ->> 'calendar_note', s.calendar_note),
      updated_by = auth.uid(), updated_at = now()
    where s.organization_id = v_org;
  exception when check_violation or invalid_text_representation or invalid_datetime_format or numeric_value_out_of_range then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ค่าตั้งไม่อยู่ในช่วงที่อนุญาต: ' || sqlerrm);
  end;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- จัดการผู้ใช้ (SYSTEM_ADMIN) — ห้ามเปลี่ยนสิทธิ์/สถานะของตนเอง
-- ---------------------------------------------------------------------
create or replace function public.admin_set_role(p_user uuid, p_role text, p_grant boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id(); v_role public.app_role;
begin
  if not app.has_role('SYSTEM_ADMIN') then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'เฉพาะผู้ดูแลระบบ'); end if;
  if p_user = auth.uid() then return jsonb_build_object('ok', false, 'code', 'SELF_ROLE_CHANGE_FORBIDDEN', 'message', 'ไม่สามารถเปลี่ยนสิทธิ์ของตนเองได้'); end if;
  begin v_role := p_role::public.app_role;
  exception when invalid_text_representation then return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT'); end;
  if not exists (select 1 from public.profiles where id = p_user and organization_id = v_org) then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบผู้ใช้ในหน่วยงาน');
  end if;
  if p_grant then
    insert into public.user_roles(organization_id, user_id, role, granted_by) values (v_org, p_user, v_role, auth.uid())
    on conflict (user_id, role) do nothing;
  else
    delete from public.user_roles where user_id = p_user and role = v_role and organization_id = v_org;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_set_account_status(p_user uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id(); v_status public.account_status;
begin
  if not app.has_role('SYSTEM_ADMIN') then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'เฉพาะผู้ดูแลระบบ'); end if;
  if p_user = auth.uid() then return jsonb_build_object('ok', false, 'code', 'SELF_STATUS_CHANGE_FORBIDDEN', 'message', 'ไม่สามารถเปลี่ยนสถานะบัญชีของตนเองได้'); end if;
  begin v_status := p_status::public.account_status;
  exception when invalid_text_representation then return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT'); end;
  update public.profiles set status = v_status where id = p_user and organization_id = v_org;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบผู้ใช้ในหน่วยงาน'); end if;
  return jsonb_build_object('ok', true, 'note', 'หากระงับบัญชี ให้เรียก Edge Function admin-invite-user (action=ban) เพื่อยกเลิก Session ด้วย');
end $$;

create or replace function public.admin_update_profile(p_user uuid, p_first_name text, p_last_name text, p_position text, p_work_group_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id();
begin
  if not (app.has_role('SYSTEM_ADMIN') or app.has_role('HR_OFFICER')) then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED'); end if;
  update public.profiles set first_name = btrim(p_first_name), last_name = btrim(p_last_name),
         position = nullif(btrim(coalesce(p_position, '')), ''), work_group_id = p_work_group_id
   where id = p_user and organization_id = v_org;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true);
exception when check_violation or foreign_key_violation then
  return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อมูลไม่ถูกต้อง');
end $$;

-- เรียกโดย Edge Function (service_role) หลังสร้างบัญชีใน Supabase Auth แล้วเท่านั้น
create or replace function public.service_provision_profile(
  p_actor uuid, p_user uuid, p_org uuid, p_employee_code text, p_first_name text, p_last_name text,
  p_position text, p_work_group_id uuid, p_email text, p_roles text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  if not exists (select 1 from public.user_roles x join public.profiles a on a.id = x.user_id
                 where x.user_id = p_actor and x.role = 'SYSTEM_ADMIN' and x.organization_id = p_org and a.status = 'ACTIVE') then
    raise exception 'ACTOR_NOT_ADMIN' using errcode = '42501';
  end if;
  if p_actor = p_user then raise exception 'SELF_PROVISION_FORBIDDEN' using errcode = '42501'; end if;
  insert into public.profiles(id, organization_id, employee_code, first_name, last_name, position, work_group_id, email)
  values (p_user, p_org, p_employee_code, btrim(p_first_name), btrim(p_last_name), nullif(btrim(coalesce(p_position, '')), ''), p_work_group_id, lower(p_email));
  foreach r in array coalesce(p_roles, array['EMPLOYEE']) loop
    insert into public.user_roles(organization_id, user_id, role, granted_by) values (p_org, p_user, r::public.app_role, p_actor);
  end loop;
  insert into public.audit_logs(organization_id, actor_id, action, entity_type, entity_id, details)
  values (p_org, p_actor, 'USER_PROVISIONED', 'profiles', p_user::text, jsonb_build_object('roles', p_roles));
  return jsonb_build_object('ok', true);
end $$;

-- นำเข้าขอบเขตจังหวัด (service_role / ผู้ดูแลฐานข้อมูล) — ตรวจ Geometry และ SRID
create or replace function public.service_import_province_boundary(
  p_code text, p_name_th text, p_name_en text, p_geojson jsonb, p_version text,
  p_source text, p_source_url text, p_license text, p_source_updated date, p_activate boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_geom extensions.geometry; v_id uuid;
begin
  v_geom := extensions.st_setsrid(extensions.st_geomfromgeojson(p_geojson::text), 4326);
  if extensions.geometrytype(v_geom) not in ('POLYGON', 'MULTIPOLYGON') then
    raise exception 'INVALID_GEOMETRY_TYPE: %', extensions.geometrytype(v_geom);
  end if;
  if not extensions.st_isvalid(v_geom) then
    v_geom := extensions.st_collectionextract(extensions.st_makevalid(v_geom), 3);
  end if;
  v_geom := extensions.st_multi(v_geom);
  if not extensions.st_isvalid(v_geom) or extensions.st_isempty(v_geom) then raise exception 'GEOMETRY_INVALID_AFTER_REPAIR'; end if;
  if extensions.st_xmin(v_geom) < 97 or extensions.st_xmax(v_geom) > 106 or extensions.st_ymin(v_geom) < 5 or extensions.st_ymax(v_geom) > 21 then
    raise exception 'GEOMETRY_OUTSIDE_THAILAND (ตรวจสอบลำดับ lon/lat และระบบพิกัด EPSG:4326)';
  end if;
  if p_activate then update public.province_boundaries set is_active = false where province_code = p_code; end if;
  insert into public.province_boundaries(province_code, name_th, name_en, geom, boundary_line, dataset_version, source, source_url, license, source_updated_at, is_active)
  values (p_code, p_name_th, p_name_en, v_geom::extensions.geography,
          extensions.st_multi(extensions.st_boundary(v_geom))::extensions.geography,
          p_version, p_source, p_source_url, p_license, p_source_updated, p_activate)
  on conflict (province_code, dataset_version) do update set geom = excluded.geom, boundary_line = excluded.boundary_line, is_active = excluded.is_active
  returning id into v_id;
  insert into public.audit_logs(action, entity_type, entity_id, details)
  values ('BOUNDARY_IMPORTED', 'province_boundaries', v_id::text, jsonb_build_object('code', p_code, 'version', p_version, 'active', p_activate));
  return jsonb_build_object('ok', true, 'id', v_id, 'area_km2', round((extensions.st_area(v_geom::extensions.geography) / 1e6)::numeric, 2));
end $$;

-- ---------------------------------------------------------------------
-- Executive Dashboard (ไม่มี Live Tracking — แสดงเฉพาะจุด ณ เวลาที่ลงเวลา)
-- ---------------------------------------------------------------------
create or replace function public.get_dashboard(p_date date, p_work_group_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id(); v_working boolean;
begin
  if not app.is_staff_viewer() then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ไม่มีสิทธิ์ดู Dashboard');
  end if;
  v_working := coalesce(app.is_working_day(v_org, p_date), true);
  return (
    with people as (
      select p.id, p.first_name, p.last_name, p.employee_code, g.name as group_name, p.work_group_id
      from public.profiles p left join public.work_groups g on g.id = p.work_group_id
      where p.organization_id = v_org and p.status = 'ACTIVE' and (p_work_group_id is null or p.work_group_id = p_work_group_id)
    ), rows as (
      select pe.*, s.check_in_at, s.check_out_at, s.work_type, s.location_status_in, s.location_status_out, s.approval_status,
             coalesce(s.attendance_status,
               case when exists (select 1 from public.leave_records l where l.user_id = pe.id and p_date between l.start_date and l.end_date) then 'ON_LEAVE'
                    when not v_working then 'NON_WORKING_DAY'
                    when exists (select 1 from public.work_assignments w where w.user_id = pe.id and p_date between w.start_date and w.end_date and w.work_type = 'OFFICIAL_TRAVEL' and w.approved_by is not null) then 'OFFICIAL_DUTY'
                    else 'NOT_CHECKED_IN' end::public.attendance_status) as attendance_status,
             s.check_in_event_id, s.check_out_event_id
      from people pe left join public.attendance_daily_summary s on s.user_id = pe.id and s.work_date = p_date
    )
    select jsonb_build_object(
      'ok', true, 'date', p_date, 'is_working_day', v_working,
      'counts', jsonb_build_object(
        'total', (select count(*) from rows),
        'checked_in', (select count(*) from rows where check_in_at is not null),
        'not_checked_in', (select count(*) from rows where check_in_at is null and attendance_status = 'NOT_CHECKED_IN'),
        'late', (select count(*) from rows where attendance_status in ('LATE', 'LATE_AND_EARLY_LEAVE')),
        'at_office', (select count(*) from rows where location_status_in = 'OFFICE'),
        'inside_province', (select count(*) from rows where location_status_in = 'INSIDE_PROVINCE'),
        'outside_province', (select count(*) from rows where location_status_in = 'OUTSIDE_PROVINCE'),
        'on_leave', (select count(*) from rows where attendance_status = 'ON_LEAVE'),
        'pending_approval', (select count(*) from rows where approval_status = 'PENDING')
             + (select count(*) from public.correction_requests c join people pe on pe.id = c.user_id where c.status = 'PENDING'),
        'location_unverified', (select count(*) from rows where location_status_in in ('LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE')
                                                          or location_status_out in ('LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE'))
      ),
      'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.group_name nulls last, r.first_name) from rows r), '[]')
    )
  );
end $$;

-- ดูจุดลงเวลาบนแผนที่ (ตามสิทธิ์ RLS: ของตนเอง หรือ HR/Director ในหน่วยงาน)
create or replace function public.get_event_location(p_event_id uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare v jsonb;
begin
  select app.event_json(e) || jsonb_build_object(
      'user_name', p.first_name || ' ' || p.last_name,
      'office', (select jsonb_build_object('name', o.name, 'latitude', o.latitude, 'longitude', o.longitude, 'radius_m', o.radius_m,
                  'boundary', extensions.st_asgeojson(o.boundary::extensions.geometry)::jsonb) from public.office_locations o where o.id = e.nearest_office_id))
    into v
  from public.attendance_events e join public.profiles p on p.id = e.user_id
  where e.id = p_event_id;
  if v is null then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true, 'event', v);
end $$;

create or replace function public.get_map_layers() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when app.current_org_id() is null then jsonb_build_object('ok', false) else jsonb_build_object(
    'ok', true,
    'province', (select jsonb_build_object('code', b.province_code, 'name_th', b.name_th, 'version', b.dataset_version,
                   'source', b.source, 'license', b.license, 'geojson', extensions.st_asgeojson(b.geom::extensions.geometry, 6)::jsonb)
                 from public.province_boundaries b join public.system_settings s on s.home_province_code = b.province_code
                 where s.organization_id = app.current_org_id() and b.is_active),
    'offices', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'office_code', o.office_code, 'name', o.name, 'latitude', o.latitude,
                   'longitude', o.longitude, 'radius_m', o.radius_m, 'version', o.version, 'is_confirmed', o.is_confirmed,
                   'effective_from', o.effective_from, 'effective_to', o.effective_to,
                   'boundary', extensions.st_asgeojson(o.boundary::extensions.geometry)::jsonb) order by o.office_code, o.version)
                 from public.office_locations o where o.organization_id = app.current_org_id()), '[]'))
  end
$$;

-- ---------------------------------------------------------------------
-- รายงาน (8 ประเภท) — พิกัดละเอียดเฉพาะรายงานที่จำเป็น
-- ---------------------------------------------------------------------
create or replace function public.get_report(p_kind text, p_from date, p_to date, p_work_group_id uuid default null, p_user_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id(); v_staff boolean := app.is_staff_viewer(); v_rows jsonb; v_org_name text;
begin
  if v_org is null then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED'); end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_RANGE', 'message', 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 366 วัน)');
  end if;
  -- พนักงานทั่วไปดูได้เฉพาะรายงานรายบุคคลของตนเอง
  if not v_staff and not (p_kind = 'INDIVIDUAL' and p_user_id = auth.uid()) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ไม่มีสิทธิ์ดูรายงานนี้');
  end if;
  select name_th into v_org_name from public.organizations where id = v_org;

  if p_kind in ('DAILY', 'INDIVIDUAL', 'MONTHLY', 'BY_GROUP') then
    with people as (
      select p.id, p.employee_code, p.first_name || ' ' || p.last_name as full_name, g.name as group_name
      from public.profiles p left join public.work_groups g on g.id = p.work_group_id
      where p.organization_id = v_org and p.status <> 'DISABLED'
        and (p_work_group_id is null or p.work_group_id = p_work_group_id)
        and (p_user_id is null or p.id = p_user_id)
    ), grid as (
      select pe.*, d::date as work_date, coalesce(app.is_working_day(v_org, d::date), true) as working
      from people pe cross join generate_series(p_from, p_to, interval '1 day') d
    ), detail as (
      select g.*, s.check_in_at, s.check_out_at, s.work_type, s.location_status_in, s.location_status_out, s.approval_status,
        coalesce(s.attendance_status::text,
          case when exists (select 1 from public.leave_records l where l.user_id = g.id and g.work_date between l.start_date and l.end_date) then 'ON_LEAVE'
               when not g.working then 'NON_WORKING_DAY' else 'NOT_CHECKED_IN' end) as attendance_status,
        (select h.name from public.holidays h where h.organization_id = v_org and h.holiday_date = g.work_date) as holiday_name
      from grid g left join public.attendance_daily_summary s on s.user_id = g.id and s.work_date = g.work_date
    )
    select case
      when p_kind in ('DAILY', 'INDIVIDUAL') then
        (select coalesce(jsonb_agg(to_jsonb(d) - 'id' order by d.work_date, d.group_name nulls last, d.full_name), '[]') from detail d)
      when p_kind = 'MONTHLY' then
        (select coalesce(jsonb_agg(x order by x ->> 'group_name', x ->> 'full_name'), '[]') from (
          select jsonb_build_object('employee_code', employee_code, 'full_name', full_name, 'group_name', group_name,
            'working_days', count(*) filter (where working),
            'checked_in_days', count(*) filter (where check_in_at is not null),
            'late', count(*) filter (where attendance_status in ('LATE', 'LATE_AND_EARLY_LEAVE')),
            'early_leave', count(*) filter (where attendance_status in ('EARLY_LEAVE', 'LATE_AND_EARLY_LEAVE')),
            'on_leave', count(*) filter (where attendance_status = 'ON_LEAVE'),
            'official_duty', count(*) filter (where attendance_status = 'OFFICIAL_DUTY'),
            'pending_review', count(*) filter (where attendance_status = 'PENDING_REVIEW'),
            'not_checked_in', count(*) filter (where attendance_status = 'NOT_CHECKED_IN')) as x
          from detail group by employee_code, full_name, group_name) t)
      else
        (select coalesce(jsonb_agg(x order by x ->> 'group_name'), '[]') from (
          select jsonb_build_object('group_name', coalesce(group_name, '(ไม่ระบุกลุ่ม)'),
            'people', count(distinct id),
            'person_days', count(*) filter (where working),
            'checked_in', count(*) filter (where check_in_at is not null),
            'late', count(*) filter (where attendance_status in ('LATE', 'LATE_AND_EARLY_LEAVE')),
            'outside_office', count(*) filter (where location_status_in in ('INSIDE_PROVINCE', 'OUTSIDE_PROVINCE')),
            'outside_province', count(*) filter (where location_status_in = 'OUTSIDE_PROVINCE'),
            'on_leave', count(*) filter (where attendance_status = 'ON_LEAVE'),
            'not_checked_in', count(*) filter (where attendance_status = 'NOT_CHECKED_IN')) as x
          from detail group by group_name) t)
      end into v_rows;

  elsif p_kind in ('OUTSIDE_OFFICE', 'OUTSIDE_PROVINCE', 'ANOMALY') then
    select coalesce(jsonb_agg(jsonb_build_object(
        'reference_no', e.reference_no, 'work_date', e.work_date, 'employee_code', p.employee_code,
        'full_name', p.first_name || ' ' || p.last_name, 'group_name', g.name, 'event_type', e.event_type,
        'server_timestamp', e.server_timestamp, 'effective_time', e.effective_time, 'source', e.source,
        'work_type', e.work_type, 'work_detail', e.work_detail, 'outside_reason', e.outside_reason,
        'location_status', e.location_status, 'latitude', e.latitude, 'longitude', e.longitude,
        'accuracy_meters', e.accuracy_meters, 'distance_from_office', e.distance_from_office,
        'approval_status', app.effective_approval(e), 'flags', e.attendance_flags)
      order by e.server_timestamp), '[]') into v_rows
    from public.attendance_events e
    join public.profiles p on p.id = e.user_id
    left join public.work_groups g on g.id = p.work_group_id
    where e.organization_id = v_org and e.work_date between p_from and p_to
      and (p_work_group_id is null or p.work_group_id = p_work_group_id)
      and (p_user_id is null or e.user_id = p_user_id)
      and case p_kind
        when 'OUTSIDE_OFFICE' then e.location_status <> 'OFFICE'
        when 'OUTSIDE_PROVINCE' then e.location_status = 'OUTSIDE_PROVINCE'
        else e.attendance_flags && array['SPEED_ANOMALY', 'DEVICE_CLOCK_SKEW', 'NEAR_OFFICE_EDGE', 'NEAR_PROVINCE_EDGE', 'OFFICE_NOT_CONFIGURED', 'BOUNDARY_NOT_CONFIGURED']
             or e.location_status in ('LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE')
             or app.effective_approval(e) in ('PENDING', 'REJECTED')
      end;

  elsif p_kind = 'CORRECTIONS' then
    select coalesce(jsonb_agg(jsonb_build_object(
        'work_date', c.work_date, 'employee_code', p.employee_code, 'full_name', p.first_name || ' ' || p.last_name,
        'group_name', g.name, 'request_type', c.request_type, 'requested_event_type', c.requested_event_type,
        'requested_time', c.requested_time, 'requested_work_type', c.requested_work_type, 'reason', c.reason,
        'original_reference', c.original_data ->> 'reference_no', 'status', c.status, 'submitted_at', c.submitted_at,
        'decided_by', d.first_name || ' ' || d.last_name, 'decided_at', c.decided_at, 'decision_reason', c.decision_reason)
      order by c.submitted_at), '[]') into v_rows
    from public.correction_requests c
    join public.profiles p on p.id = c.user_id
    left join public.work_groups g on g.id = p.work_group_id
    left join public.profiles d on d.id = c.decided_by
    where c.organization_id = v_org and c.work_date between p_from and p_to
      and (p_work_group_id is null or p.work_group_id = p_work_group_id)
      and (p_user_id is null or c.user_id = p_user_id);
  else
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ไม่รู้จักประเภทรายงาน');
  end if;

  return jsonb_build_object('ok', true, 'kind', p_kind, 'organization', v_org_name, 'from', p_from, 'to', p_to,
                            'generated_at', app.server_now(), 'rows', v_rows);
end $$;

create or replace function public.log_report_export(p_kind text, p_format text, p_from date, p_to date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if app.current_org_id() is null then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  if p_format not in ('XLSX', 'PRINT') then raise exception 'INVALID_FORMAT' using errcode = '22023'; end if;
  perform app.audit(app.current_org_id(), 'REPORT_EXPORT', 'report', left(p_kind, 40),
    jsonb_build_object('format', p_format, 'from', p_from, 'to', p_to));
end $$;

-- ---------------------------------------------------------------------
-- Retention (ใช้ได้เมื่อนโยบายได้รับอนุมัติแล้วเท่านั้น) — ลบพิกัด/ข้อความ คงเวลาราชการไว้
-- ---------------------------------------------------------------------
create or replace function app.run_retention_purge() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; v_n bigint := 0; v_cnt bigint;
begin
  perform set_config('pk.retention_purge', 'on', true);
  for r in select organization_id, retention_days from public.system_settings
           where retention_policy_approved and retention_days is not null loop
    update public.attendance_events e set latitude = null, longitude = null, accuracy_meters = null, location = null,
           work_detail = null, outside_reason = null, location_purged_at = now()
     where e.organization_id = r.organization_id and e.location_purged_at is null
       and e.work_date < (now() at time zone 'Asia/Bangkok')::date - r.retention_days;
    get diagnostics v_cnt = row_count;
    v_n := v_n + v_cnt;
    delete from public.attendance_attempts a using public.profiles p
     where p.id = a.user_id and p.organization_id = r.organization_id and a.attempted_at < now() - interval '90 days';
    insert into public.audit_logs(organization_id, action, entity_type, details)
    values (r.organization_id, 'RETENTION_PURGE', 'attendance_events', jsonb_build_object('rows', v_cnt, 'retention_days', r.retention_days));
  end loop;
  perform set_config('pk.retention_purge', 'off', true);
  return jsonb_build_object('ok', true, 'purged', v_n);
end $$;

-- ---------------------------------------------------------------------
-- Hardening: ปิดสิทธิ์ฟังก์ชันภายในที่ไม่จำเป็นต่อ RLS
-- ---------------------------------------------------------------------
revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function app.current_org_id(), app.has_role(public.app_role), app.is_staff_viewer(),
  app.can_approve_for(uuid), app.effective_approval(public.attendance_events), app.event_json(public.attendance_events),
  app.current_profile() to authenticated;
grant execute on function app.run_retention_purge() to service_role;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.record_attendance(text, double precision, double precision, double precision, timestamptz, timestamptz, text, text, text, text, text),
  public.get_my_status(), public.acknowledge_privacy_notice(text),
  public.submit_correction_request(date, text, text, timestamptz, text, text, text, text, uuid), public.cancel_correction_request(uuid),
  public.decide_correction_request(uuid, text, text), public.decide_attendance_event(uuid, text, text), public.list_pending_approvals(),
  public.admin_save_office(text, text, double precision, double precision, integer, jsonb, date), public.confirm_office(uuid),
  public.retire_office(uuid, date), public.admin_update_settings(jsonb), public.admin_set_role(uuid, text, boolean),
  public.admin_set_account_status(uuid, text), public.admin_update_profile(uuid, text, text, text, uuid),
  public.get_dashboard(date, uuid), public.get_event_location(uuid), public.get_map_layers(),
  public.get_report(text, date, date, uuid, uuid), public.log_report_export(text, text, date, date)
  to authenticated;
revoke execute on function public.service_provision_profile(uuid, uuid, uuid, text, text, text, text, uuid, text, text[]) from authenticated;
revoke execute on function public.service_import_province_boundary(text, text, text, jsonb, text, text, text, text, date, boolean) from authenticated;
grant execute on function public.service_provision_profile(uuid, uuid, uuid, text, text, text, text, uuid, text, text[]) to service_role;
grant execute on function public.service_import_province_boundary(text, text, text, jsonb, text, text, text, text, date, boolean) to service_role;


-- 4) ถอดฟังก์ชันช่วยของ v1.0.1 (หลังจากไม่มีฟังก์ชันใดอ้างถึงแล้ว)
drop function if exists app.recompute_on_calendar_change();
drop function if exists app.stamp_actor();
drop function if exists app.fallback_day_status(uuid, uuid, date);
drop function if exists app.effective_event(uuid, date, public.attendance_event_type);
drop function if exists app.can_approve_any();
drop function if exists app.is_backup_approver();
drop function if exists app.mfa_missing_privileged(uuid, uuid);

-- 5) คำนวณสรุปรายวันใหม่ด้วยหลักเกณฑ์ v1.0.0
do $$ declare r record; begin
  for r in select user_id, work_date from public.attendance_daily_summary loop
    perform app.recompute_daily_summary(r.user_id, r.work_date);
  end loop;
end $$;
commit;

-- ตรวจหลังย้อนกลับ (อ่านอย่างเดียว)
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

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

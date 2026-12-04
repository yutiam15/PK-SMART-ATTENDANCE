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

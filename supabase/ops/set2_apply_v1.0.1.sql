-- =====================================================================
-- PK Smart Attendance v1.0.1 — ชุดที่ 2: ติดตั้ง Security Patch v1.0.1 (ฐานข้อมูล)
-- ทำหลังจาก: ผู้ตรวจยืนยันผลชุดที่ 1 แล้วเท่านั้น
-- วิธีใช้: SQL Editor → New query → วางทั้งไฟล์ → Run (ทั้งชุดอยู่ใน transaction เดียว ผิดพลาด = ยกเลิกทั้งหมด)
-- ตัวป้องกัน: หยุดทันทีถ้ายังไม่มีสำเนา backup_v100 หรือเคยติดตั้งแล้ว
-- ไม่ลบตาราง/ข้อมูลเดิม · ไม่ปิด RLS · ไม่แก้พิกัดสำนักงาน/บัญชี DIR001
-- ผลที่ต้องได้: 1 แถว "ติดตั้งสำเร็จ" · หยุดถ้า: มี Error (อ่านข้อความ STOP แล้วส่งให้ผู้ตรวจ)
-- ต้นฉบับ: supabase/migrations/20261204000100_v1_0_1_enum.sql + 20261204000200_security_hardening_v1_0_1.sql
-- =====================================================================
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-ops-sets.py — ห้ามแก้ด้วยมือ (แก้ที่ supabase/ops/_src แล้วสร้างใหม่)
begin;

do $$
begin
  if to_regnamespace('backup_v100') is null or to_regclass('backup_v100._meta') is null then
    raise exception 'STOP: ยังไม่มีสำเนา backup_v100 — ต้องรันชุดที่ 1 ก่อน (ไม่มีการเปลี่ยนแปลงใด ๆ)';
  end if;
  if to_regprocedure('app.fallback_day_status(uuid,uuid,date)') is not null then
    raise exception 'STOP: ฐานข้อมูลติดตั้ง v1.0.1 แล้ว — ไม่ต้องรันชุดที่ 2 ซ้ำ ให้รันชุดที่ 3 (ไม่มีการเปลี่ยนแปลงใด ๆ)';
  end if;
  if to_regclass('public.attendance_events') is null or to_regclass('public.profiles') is null then
    raise exception 'STOP: ไม่พบตารางของ PK Smart Attendance v1.0.0 — ตรวจว่าเลือกโปรเจกต์ถูกต้อง';
  end if;
end $$;

-- =====================================================================
-- PK Smart Attendance v1.0.1 — Migration 20261204000100 (แยกไฟล์ตามข้อจำกัด PostgreSQL)
-- เพิ่มสถานะ "ไม่ได้รับอนุมัติ" (SEC-009/SEC-011) — ค่า enum ใหม่ต้อง commit ก่อนจึงใช้ได้
-- ปลอดภัยต่อการรันซ้ำ (IF NOT EXISTS) · ไม่แก้/ลบข้อมูลเดิม
-- =====================================================================
alter type public.attendance_status add value if not exists 'NOT_APPROVED';

-- =====================================================================
-- PK Smart Attendance v1.0.1 — Security Hardening Patch (SEC-001 … SEC-015)
-- Migration 20261204000200
--
-- หลักการ
--   * Incremental: ไม่ลบตาราง/ข้อมูลเดิม ไม่ปิด RLS · ข้อมูล audit/การลงเวลาเดิมคงอยู่ทั้งหมด
--   * Fail-closed: ตรวจสิทธิ์ด้วย coalesce(..., false) / IS DISTINCT FROM ป้องกัน NULL (Three-valued logic)
--   * ทุก SECURITY DEFINER มี search_path = '' · ทบทวน GRANT/REVOKE ท้ายไฟล์
--   * ก่อนรันบน Production: รันชุดที่ 1 (supabase/ops/set1_backup_and_precheck.sql) ซึ่งสำรองข้อมูลและตรวจความพร้อม
--   * ย้อนกลับ: supabase/rollback/v1.0.1_to_v1.0.0.sql (ดู ROLLBACK_GUIDE.md)
-- =====================================================================
create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------
-- 0) Pre-migration guard: หยุดทันทีถ้าข้อมูลเดิมขัดกับ constraint ใหม่ (ไม่แก้ข้อมูลให้เอง)
-- ---------------------------------------------------------------------
do $$
declare v_n int;
begin
  select count(*) into v_n from public.system_settings s join public.profiles p on p.id = s.backup_approver_id
   where p.organization_id <> s.organization_id;
  if v_n > 0 then raise exception 'PRECHECK_FAILED: ผู้อนุมัติสำรองอยู่ต่างหน่วยงาน % รายการ', v_n; end if;

  select count(*) into v_n from public.office_locations a join public.office_locations b
    on a.organization_id = b.organization_id and a.office_code = b.office_code and a.id < b.id
   where a.is_confirmed and b.is_confirmed
     and daterange(a.effective_from, a.effective_to, '[]') && daterange(b.effective_from, b.effective_to, '[]');
  if v_n > 0 then raise exception 'PRECHECK_FAILED: พิกัดสำนักงานที่ยืนยันแล้วมีช่วงวันที่มีผลซ้อนกัน % คู่', v_n; end if;

  select count(*) into v_n from public.work_assignments w join public.profiles p on p.id = w.approved_by
   where p.organization_id <> w.organization_id;
  if v_n > 0 then raise exception 'PRECHECK_FAILED: ผู้อนุมัติการมอบหมายงานอยู่ต่างหน่วยงาน % รายการ', v_n; end if;
end $$;

-- ---------------------------------------------------------------------
-- 1) Schema additions (เพิ่มเท่านั้น)
-- ---------------------------------------------------------------------
alter table public.office_locations add column if not exists change_reason text check (length(change_reason) <= 500);
alter table public.correction_requests add column if not exists review_flags text[] not null default '{}';

-- SEC-015: ผูกผู้อนุมัติสำรอง / ผู้อนุมัติงาน / ผู้พิจารณาคำขอ ให้อยู่หน่วยงานเดียวกัน (Composite FK)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'system_settings_backup_same_org') then
    alter table public.system_settings add constraint system_settings_backup_same_org
      foreign key (organization_id, backup_approver_id) references public.profiles(organization_id, id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'work_assignments_approver_same_org') then
    alter table public.work_assignments add constraint work_assignments_approver_same_org
      foreign key (organization_id, approved_by) references public.profiles(organization_id, id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'correction_requests_decider_same_org') then
    alter table public.correction_requests add constraint correction_requests_decider_same_org
      foreign key (organization_id, decided_by) references public.profiles(organization_id, id);
  end if;
  -- SEC-013: ห้ามพิกัดที่ยืนยันแล้วของสำนักงานเดียวกันมีช่วงวันที่มีผลซ้อนทับ
  if not exists (select 1 from pg_constraint where conname = 'office_locations_no_overlap') then
    alter table public.office_locations add constraint office_locations_no_overlap
      exclude using gist (organization_id with =, office_code with =, daterange(effective_from, effective_to, '[]') with &&)
      where (is_confirmed);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2) Helper functions (app schema — ไม่เปิดผ่าน API)
-- ---------------------------------------------------------------------
-- SEC-002: ผู้อนุมัติสำรอง = ได้รับแต่งตั้งใน system_settings ของหน่วยงานตน + ACTIVE + MFA ตามนโยบาย
create or replace function app.is_backup_approver() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select true from public.system_settings s
      join public.profiles p on p.id = s.backup_approver_id and p.organization_id = s.organization_id and p.status = 'ACTIVE'
     where s.organization_id = app.current_org_id() and s.backup_approver_id = auth.uid()
       and (not s.require_mfa_for_privileged or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2')), false)
$$;

create or replace function app.can_approve_any() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.current_org_id() is not null and (app.has_role('DIRECTOR') or app.is_backup_approver()), false)
$$;

create or replace function app.can_approve_for(p_subject_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
       auth.uid() is not null and p_subject_user is not null
   and auth.uid() <> p_subject_user
   and app.current_org_id() is not null
   and exists (select 1 from public.profiles t where t.id = p_subject_user and t.organization_id = app.current_org_id())
   and app.can_approve_any(), false)
$$;

create or replace function app.is_staff_viewer() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.has_role('HR_OFFICER') or app.has_role('DIRECTOR'), false)
$$;

-- ประทับผู้บันทึกจากฝั่งเซิร์ฟเวอร์ (ห้ามปลอมผู้บันทึก)
create or replace function app.stamp_actor() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;   -- service_role / ผู้ดูแลฐานข้อมูล
  if tg_table_name = 'leave_records' then
    if tg_op = 'INSERT' then new.recorded_by := auth.uid(); else new.recorded_by := old.recorded_by; end if;
  else
    if tg_op = 'INSERT' then new.created_by := auth.uid(); else new.created_by := old.created_by; end if;
  end if;
  if tg_op = 'UPDATE' and new.organization_id is distinct from old.organization_id then
    raise exception 'ORGANIZATION_CHANGE_FORBIDDEN' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists leave_records_stamp on public.leave_records;
create trigger leave_records_stamp before insert or update on public.leave_records for each row execute function app.stamp_actor();
drop trigger if exists work_assignments_stamp on public.work_assignments;
create trigger work_assignments_stamp before insert or update on public.work_assignments for each row execute function app.stamp_actor();
drop trigger if exists holidays_stamp on public.holidays;
create trigger holidays_stamp before insert or update on public.holidays for each row execute function app.stamp_actor();

-- SEC-009: สถานะรายวันกรณียังไม่มีข้อมูลสรุป (หลักเกณฑ์เดียวกันทั้ง Dashboard / รายงาน / สรุปรายวัน)
create or replace function app.fallback_day_status(p_org uuid, p_user uuid, p_date date) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.leave_records l where l.user_id = p_user and p_date between l.start_date and l.end_date) then 'ON_LEAVE'
    when not coalesce(app.is_working_day(p_org, p_date), true) then 'NON_WORKING_DAY'
    when exists (select 1 from public.work_assignments w where w.user_id = p_user and p_date between w.start_date and w.end_date
                   and w.work_type = 'OFFICIAL_TRAVEL' and w.approved_by is not null) then 'OFFICIAL_DUTY'
    else 'NOT_CHECKED_IN' end
$$;

-- เลือกรายการที่ "มีผลใช้งาน" ของวัน: ไม่นับรายการที่ไม่ได้รับอนุมัติ · รายการแก้ไขที่อนุมัติแล้วมีลำดับเหนือกว่า
create or replace function app.effective_event(p_user uuid, p_date date, p_type public.attendance_event_type)
returns public.attendance_events
language sql stable security definer set search_path = '' as $$
  select e.* from public.attendance_events e
   where e.user_id = p_user and e.work_date = p_date and e.event_type = p_type
     and app.effective_approval(e) <> 'REJECTED'
   order by (e.source = 'CORRECTION') desc, e.created_at desc
   limit 1
$$;

-- ---------------------------------------------------------------------
-- 3) SEC-005: บัญชีที่ไม่ ACTIVE อ่านข้อมูลผ่าน Session เดิมไม่ได้ (รวมข้อมูลของตนเอง)
-- ---------------------------------------------------------------------
drop policy if exists profiles_self on public.profiles;
create policy profiles_self on public.profiles for select to authenticated
  using (id = auth.uid() and app.current_org_id() is not null);
drop policy if exists roles_self on public.user_roles;
create policy roles_self on public.user_roles for select to authenticated
  using (user_id = auth.uid() and app.current_org_id() is not null);
drop policy if exists ack_self on public.privacy_notice_acknowledgements;
create policy ack_self on public.privacy_notice_acknowledgements for select to authenticated
  using (user_id = auth.uid() and app.current_org_id() is not null);
drop policy if exists leave_read on public.leave_records;
create policy leave_read on public.leave_records for select to authenticated
  using ((user_id = auth.uid() and app.current_org_id() is not null)
         or (organization_id = app.current_org_id() and app.is_staff_viewer()));
drop policy if exists assign_read on public.work_assignments;
create policy assign_read on public.work_assignments for select to authenticated
  using ((user_id = auth.uid() and app.current_org_id() is not null)
         or (organization_id = app.current_org_id() and app.is_staff_viewer()));

-- ---------------------------------------------------------------------
-- 4) SEC-007: Geofencing — ตรวจสำนักงานที่ครอบคลุมตำแหน่งก่อน แล้วจึงใกล้ที่สุด
-- ---------------------------------------------------------------------
create or replace function app.classify_location(
  p_org uuid, p_work_date date, p_lat double precision, p_lng double precision, p_accuracy double precision
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pt        extensions.geography;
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
  if p_org is null or p_work_date is null or p_lat is null or p_lng is null or p_accuracy is null
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 or not (p_accuracy > 0 and p_accuracy <= 100000) then
    return jsonb_build_object('location_status', 'LOCATION_UNAVAILABLE', 'flags', '["INVALID_POSITION"]'::jsonb);
  end if;
  v_pt := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;
  select * into v_settings from public.system_settings where organization_id = p_org;

  -- สำนักงานที่มีผล ณ วันลงเวลา: 1) ครอบคลุมแน่นอน 2) อาจครอบคลุม 3) ใกล้ขอบเขต/รัศมีที่สุด
  select x.* into v_office from (
    select o.*, extensions.st_distance(o.location, v_pt) as dist,
           (case when o.boundary is not null
                 then extensions.st_covers(o.boundary, extensions.st_buffer(v_pt, p_accuracy))
                 else o.radius_m > p_accuracy and extensions.st_dwithin(o.location, v_pt, o.radius_m - p_accuracy) end) as certain_in,
           (case when o.boundary is not null
                 then extensions.st_dwithin(o.boundary, v_pt, p_accuracy)
                 else extensions.st_dwithin(o.location, v_pt, o.radius_m + p_accuracy) end) as maybe_in,
           (case when o.boundary is not null then extensions.st_distance(o.boundary, v_pt)
                 else greatest(extensions.st_distance(o.location, v_pt) - o.radius_m, 0) end) as edge_dist
    from public.office_locations o
    where o.organization_id = p_org and o.is_confirmed
      and o.effective_from <= p_work_date and (o.effective_to is null or o.effective_to >= p_work_date)
  ) x
  order by x.certain_in desc, x.maybe_in desc, x.edge_dist, x.dist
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
    v_status := 'LOCATION_UNCERTAIN';                         -- ไม่มีขอบเขตจังหวัด = ยืนยันพื้นที่ไม่ได้
  elsif v_near_edge then
    v_status := 'LOCATION_UNCERTAIN'; v_flags := v_flags || 'NEAR_PROVINCE_EDGE'::text;
  elsif v_in_prov and v_office.id is null then
    v_status := 'LOCATION_UNCERTAIN';                         -- ยังไม่มีพิกัดสำนักงานที่ยืนยัน = ยืนยันว่า "นอกสำนักงาน" ไม่ได้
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
-- 5) SEC-011 / SEC-009: สรุปรายวัน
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
  v_rejected boolean;
  v_bad_seq boolean := false;
begin
  if p_user is null or p_date is null then return; end if;
  select p.organization_id, o.timezone into v_org, v_tz
  from public.profiles p join public.organizations o on o.id = p.organization_id where p.id = p_user;
  if v_org is null then return; end if;
  select * into v_s from public.system_settings where organization_id = v_org;
  v_working := coalesce(app.is_working_day(v_org, p_date), true);

  v_in := app.effective_event(p_user, p_date, 'CHECK_IN');
  v_out := app.effective_event(p_user, p_date, 'CHECK_OUT');
  v_rejected := exists (select 1 from public.attendance_events e where e.user_id = p_user and e.work_date = p_date
                          and app.effective_approval(e) = 'REJECTED');

  -- เวลาออกต้องหลังเวลาเข้า (ข้อมูลผิดลำดับ → ส่งพิจารณา ไม่นับเป็นปกติ)
  if v_in.id is not null and v_out.id is not null and v_out.effective_time <= v_in.effective_time then
    v_bad_seq := true;
  end if;

  if v_in.id is not null then v_a_in := app.effective_approval(v_in); end if;
  if v_out.id is not null then v_a_out := app.effective_approval(v_out); end if;
  if 'PENDING' in (v_a_in, v_a_out) or v_bad_seq then v_appr := 'PENDING';
  elsif v_in.id is null and v_rejected then v_appr := 'REJECTED';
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
    if v_rejected and v_working then v_status := 'NOT_APPROVED';
    else v_status := app.fallback_day_status(v_org, p_user, p_date)::public.attendance_status;
    end if;
  elsif v_appr = 'PENDING' then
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

-- คำนวณใหม่เมื่อวันลา / การมอบหมายงาน / วันหยุด เปลี่ยน (เฉพาะวันที่มีข้อมูลสรุปอยู่แล้ว · จำกัด 400 วัน)
create or replace function app.recompute_on_calendar_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_table_name = 'holidays' then
    for r in select s.user_id, s.work_date from public.attendance_daily_summary s
              where s.organization_id = coalesce(new.organization_id, old.organization_id)
                and s.work_date in (new.holiday_date, old.holiday_date) loop
      perform app.recompute_daily_summary(r.user_id, r.work_date);
    end loop;
  else
    for r in select s.user_id, s.work_date from public.attendance_daily_summary s
              where (tg_op <> 'DELETE' and s.user_id = new.user_id and s.work_date between new.start_date and least(new.end_date, new.start_date + 400))
                 or (tg_op <> 'INSERT' and s.user_id = old.user_id and s.work_date between old.start_date and least(old.end_date, old.start_date + 400)) loop
      perform app.recompute_daily_summary(r.user_id, r.work_date);
    end loop;
  end if;
  return null;
end $$;

drop trigger if exists leave_records_recompute on public.leave_records;
create trigger leave_records_recompute after insert or update or delete on public.leave_records
  for each row execute function app.recompute_on_calendar_change();
drop trigger if exists work_assignments_recompute on public.work_assignments;
create trigger work_assignments_recompute after insert or update or delete on public.work_assignments
  for each row execute function app.recompute_on_calendar_change();
drop trigger if exists holidays_recompute on public.holidays;
create trigger holidays_recompute after insert or update or delete on public.holidays
  for each row execute function app.recompute_on_calendar_change();

-- ---------------------------------------------------------------------
-- 6) SEC-003 / SEC-010: ลงเวลา — ตรวจข้อมูลเข้มขึ้น ความผิดปกติส่งเข้าพิจารณา (ไม่ใช่หลักฐานทุจริต)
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
  v_srv_age_s double precision;
  v_skew_s   integer;
  v_speed    double precision;
  v_has_assignment boolean;
  v_new      public.attendance_events;
  v_detail   text := nullif(btrim(coalesce(p_work_detail, '')), '');
  v_reason   text := nullif(btrim(coalesce(p_outside_reason, '')), '');
  v_ref      text := nullif(btrim(coalesce(p_approval_ref, '')), '');
begin
  -- 1) Authentication & account
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 'AUTH_REQUIRED', 'message', 'กรุณาเข้าสู่ระบบ');
  end if;
  select * into v_profile from public.profiles where id = v_uid;
  if v_profile.id is null or v_profile.status is distinct from 'ACTIVE' then
    return app.fail(null, null, 'ACCOUNT_INACTIVE', 'บัญชีผู้ใช้ไม่อยู่ในสถานะใช้งาน กรุณาติดต่อผู้ดูแลระบบ');
  end if;

  -- 2) Input validation (server-side · fail-closed)
  if p_event_type is null or p_event_type not in ('CHECK_IN', 'CHECK_OUT') then
    return app.fail(v_uid, null, 'INVALID_INPUT', 'ประเภทการลงเวลาไม่ถูกต้อง');
  end if;
  v_type := p_event_type::public.attendance_event_type;
  begin
    v_wt := coalesce(nullif(btrim(coalesce(p_work_type, '')), ''), 'OFFICE')::public.work_type;
  exception when invalid_text_representation then
    return app.fail(v_uid, v_type, 'INVALID_INPUT', 'ประเภทงานไม่ถูกต้อง');
  end;
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{8,80}$' then
    return app.fail(v_uid, v_type, 'INVALID_INPUT', 'รหัสอ้างอิงคำขอไม่ถูกต้อง');
  end if;
  if v_wt = 'LEAVE' then
    return app.fail(v_uid, v_type, 'INVALID_WORK_TYPE', 'การลาราชการบันทึกโดยเจ้าหน้าที่บริหารงานบุคคล ไม่ต้องลงเวลา');
  end if;
  if coalesce(length(v_detail), 0) > 500 or coalesce(length(v_reason), 0) > 500 or coalesce(length(v_ref), 0) > 100 then
    return app.fail(v_uid, v_type, 'INVALID_INPUT', 'ข้อความยาวเกินกำหนด');
  end if;

  -- 3) Serialize per user (กันกดซ้ำ/ส่งพร้อมกัน) + idempotency
  perform pg_advisory_xact_lock(hashtextextended('pksa:' || v_uid::text, 0));
  select * into v_existing from public.attendance_events where user_id = v_uid and idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.event_type <> v_type then
      return app.fail(v_uid, v_type, 'IDEMPOTENCY_CONFLICT', 'รหัสอ้างอิงคำขอนี้ถูกใช้กับรายการประเภทอื่นแล้ว');
    end if;
    return jsonb_build_object('ok', true, 'code', 'REPLAYED', 'message', 'รายการนี้บันทึกไว้แล้ว', 'event', app.event_json(v_existing));
  end if;

  select * into v_s from public.system_settings where organization_id = v_profile.organization_id;
  select timezone into v_tz from public.organizations where id = v_profile.organization_id;
  if v_s.organization_id is null or v_tz is null then
    return app.fail(v_uid, v_type, 'NOT_CONFIGURED', 'หน่วยงานยังไม่ได้ตั้งค่าระบบ กรุณาติดต่อผู้ดูแลระบบ');
  end if;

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

  -- 6) Position validation: NULL / NaN / Infinity / ช่วงค่า / ความแม่นยำ / อายุพิกัด / นาฬิกาเครื่อง
  if p_latitude is null or p_longitude is null or p_accuracy is null or p_position_timestamp is null then
    return app.fail(v_uid, v_type, 'LOCATION_UNAVAILABLE', 'ไม่ได้รับพิกัด กรุณาเปิดตำแหน่งที่ตั้งหรือยื่นคำขอลงเวลาด้วยเหตุจำเป็น');
  end if;
  -- (NaN/±Infinity ไม่ผ่านเงื่อนไข between และ > 0 and <= 100000)
  if not (p_latitude between -90 and 90) or not (p_longitude between -180 and 180)
     or not (p_accuracy > 0 and p_accuracy <= 100000)
     or p_latitude = 'NaN'::float8 or p_longitude = 'NaN'::float8 or p_accuracy = 'NaN'::float8
     or not isfinite(p_position_timestamp) or (p_client_time is not null and not isfinite(p_client_time)) then
    return app.fail(v_uid, v_type, 'INVALID_INPUT', 'ค่าพิกัดหรือเวลาไม่ถูกต้อง');
  end if;
  if p_client_time is null then
    return app.fail(v_uid, v_type, 'INVALID_INPUT', 'ไม่พบเวลาของอุปกรณ์ กรุณาโหลดหน้าเว็บใหม่');
  end if;
  if p_accuracy > v_s.accuracy_threshold_m then
    return app.fail(v_uid, v_type, 'ACCURACY_TOO_LOW',
      format('ความแม่นยำของพิกัด ±%s ม. เกินเกณฑ์ %s ม. กรุณาลองใหม่ในที่โล่ง หรือยื่นคำขอลงเวลาด้วยเหตุจำเป็น', round(p_accuracy::numeric), v_s.accuracy_threshold_m),
      jsonb_build_object('threshold_m', v_s.accuracy_threshold_m));
  end if;

  v_now := app.server_now();                      -- เวลาราชการหลัก = เวลาเซิร์ฟเวอร์
  v_date := (v_now at time zone v_tz)::date;

  -- อายุพิกัดวัดเทียบนาฬิกาเครื่องเดียวกัน (ไม่ขึ้นกับการตั้งเวลาเครื่องผิด)
  v_age_s := extract(epoch from (p_client_time - p_position_timestamp));
  if v_age_s > v_s.max_position_age_s or v_age_s < -5 then
    return app.fail(v_uid, v_type, 'POSITION_STALE', 'พิกัดเก่าเกินไป กรุณาลองใหม่เพื่ออ่านพิกัดปัจจุบัน');
  end if;
  v_skew_s := round(extract(epoch from (p_client_time - v_now)));
  if abs(v_skew_s) > v_s.clock_skew_flag_s then
    v_flags := v_flags || 'DEVICE_CLOCK_SKEW'::text;
  else
    -- นาฬิกาเครื่องตรง → อายุพิกัดเทียบเวลาเซิร์ฟเวอร์ต้องอยู่ในเกณฑ์ด้วย (กันส่งพิกัดเก่าพร้อมเวลาเครื่องปลอม)
    v_srv_age_s := extract(epoch from (v_now - p_position_timestamp));
    if v_srv_age_s > v_s.max_position_age_s + v_s.clock_skew_flag_s then
      return app.fail(v_uid, v_type, 'POSITION_STALE', 'พิกัดเก่าเกินไป กรุณาลองใหม่เพื่ออ่านพิกัดปัจจุบัน');
    end if;
  end if;
  if p_accuracy < 1 then
    v_flags := v_flags || 'ACCURACY_IMPLAUSIBLE'::text;   -- ค่าความแม่นยำต่ำกว่าที่อุปกรณ์ทั่วไปให้ได้ (สัญญาณเท่านั้น)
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
    if (app.effective_event(v_uid, v_date, 'CHECK_IN')).id is null then
      return app.fail(v_uid, v_type, 'CHECK_IN_REQUIRED', 'ยังไม่ได้ลงเวลาเข้าในวันนี้ กรุณาลงเวลาเข้าก่อน หรือยื่นคำขอแก้ไข');
    end if;
    if (app.effective_event(v_uid, v_date, 'CHECK_IN')).effective_time >= v_now then
      return app.fail(v_uid, v_type, 'INVALID_SEQUENCE', 'เวลาออกต้องอยู่หลังเวลาเข้า');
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

  -- 9) สัญญาณผิดปกติ — ความเร็วระหว่างสองจุด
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

  -- 10) สถานะการอนุมัติ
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
  -- ความผิดปกติ → ส่งเข้ากระบวนการพิจารณา (ไม่ใช่การกล่าวหาว่าทุจริต)
  if v_flags && array['SPEED_ANOMALY', 'DEVICE_CLOCK_SKEW', 'ACCURACY_IMPLAUSIBLE'] then v_appr := 'PENDING'; end if;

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
    v_reason, v_ref, v_appr, v_flags,
    v_cls ->> 'boundary_version', v_cls ->> 'office_config_version', p_idempotency_key)
  returning * into v_new;

  insert into public.attendance_attempts(user_id, event_type, result_code, attempted_at) values (v_uid, v_type, 'OK', v_now);
  perform app.recompute_daily_summary(v_uid, v_date);
  perform app.audit(v_profile.organization_id, 'ATTENDANCE_' || v_type, 'attendance_events', v_new.id::text,
    jsonb_build_object('reference_no', v_new.reference_no, 'location_status', v_loc, 'approval_status', v_appr, 'flags', v_flags));

  return jsonb_build_object('ok', true, 'code', 'RECORDED', 'message', 'บันทึกเวลาเรียบร้อย', 'event', app.event_json(v_new));
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'code', case when v_type = 'CHECK_IN' then 'ALREADY_CHECKED_IN' else 'ALREADY_CHECKED_OUT' end,
                              'message', 'มีการบันทึกรายการนี้แล้ว');
end $$;

-- ---------------------------------------------------------------------
-- 7) SEC-005 / SEC-002: get_my_status — บัญชีไม่ ACTIVE ได้รับเฉพาะสถานะบัญชี · can_approve ตรงกับ Backend
-- ---------------------------------------------------------------------
create or replace function public.get_my_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_p public.profiles; v_s public.system_settings; v_tz text; v_now timestamptz := app.server_now(); v_date date; v_org public.organizations;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'code', 'AUTH_REQUIRED'); end if;
  select * into v_p from public.profiles where id = auth.uid();
  if v_p.id is null then return jsonb_build_object('ok', false, 'code', 'NO_PROFILE', 'message', 'ไม่พบข้อมูลบุคลากรของบัญชีนี้'); end if;
  if v_p.status is distinct from 'ACTIVE' then
    -- ไม่ส่งข้อมูลอื่นใด (ประวัติ พิกัด หน่วยงาน สิทธิ์) ให้บัญชีที่ถูกระงับ
    return jsonb_build_object('ok', false, 'code', 'ACCOUNT_INACTIVE', 'account_status', v_p.status,
                              'message', 'บัญชีของท่านถูกระงับหรือปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ');
  end if;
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
    'can_approve', app.can_approve_any(),
    'is_backup_approver', app.is_backup_approver(),
    'office_setup', jsonb_build_object(
      'confirmed', exists (select 1 from public.office_locations o where o.organization_id = v_p.organization_id and o.is_confirmed
                              and o.effective_from <= v_date and (o.effective_to is null or o.effective_to >= v_date)),
      'pending', (select count(*) from public.office_locations o where o.organization_id = v_p.organization_id and not o.is_confirmed),
      'boundary', exists (select 1 from public.province_boundaries b where b.province_code = v_s.home_province_code and b.is_active))
  );
end $$;

-- ---------------------------------------------------------------------
-- 8) SEC-004: คำขอแก้ไขเวลาย้อนหลัง
-- ---------------------------------------------------------------------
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
  v_in     public.attendance_events;
  v_out    public.attendance_events;
  v_id     uuid;
  v_rt     public.correction_type;
  v_et     public.attendance_event_type;
  v_wt     public.work_type;
  v_flags  text[] := '{}';
begin
  select * into v_p from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if v_p.id is null then return jsonb_build_object('ok', false, 'code', 'ACCOUNT_INACTIVE', 'message', 'บัญชีไม่อยู่ในสถานะใช้งาน'); end if;
  select * into v_s from public.system_settings where organization_id = v_p.organization_id;
  select timezone into v_tz from public.organizations where id = v_p.organization_id;
  v_today := (v_now at time zone v_tz)::date;

  if p_request_type is null or p_requested_event_type is null or p_requested_work_type is null then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อมูลประเภทคำขอไม่ครบถ้วน');
  end if;
  begin
    v_rt := p_request_type::public.correction_type;
    v_et := p_requested_event_type::public.attendance_event_type;
    v_wt := p_requested_work_type::public.work_type;
  exception when invalid_text_representation then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อมูลประเภทคำขอไม่ถูกต้อง');
  end;
  if v_wt = 'LEAVE' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_WORK_TYPE', 'message', 'การลาราชการบันทึกโดยเจ้าหน้าที่บริหารงานบุคคล');
  end if;
  if p_work_date is null or p_work_date > v_today then
    return jsonb_build_object('ok', false, 'code', 'INVALID_DATE', 'message', 'ไม่สามารถยื่นคำขอสำหรับวันในอนาคต');
  end if;
  if p_work_date < v_today - v_s.correction_window_days then
    return jsonb_build_object('ok', false, 'code', 'OUT_OF_WINDOW', 'message', format('ยื่นคำขอย้อนหลังได้ไม่เกิน %s วัน', v_s.correction_window_days));
  end if;
  if p_requested_time is null or not isfinite(p_requested_time) or p_requested_time > v_now
     or (p_requested_time at time zone v_tz)::date <> p_work_date then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TIME', 'message', 'เวลาที่ขอต้องอยู่ในวันที่ระบุและไม่เป็นเวลาในอนาคต');
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then
    return jsonb_build_object('ok', false, 'code', 'REASON_REQUIRED', 'message', 'กรุณาระบุเหตุผลอย่างน้อย 10 ตัวอักษร');
  end if;
  if v_wt <> 'OFFICE' and length(btrim(coalesce(p_requested_work_detail, ''))) < 5 then
    return jsonb_build_object('ok', false, 'code', 'WORK_DETAIL_REQUIRED', 'message', 'กรุณาระบุรายละเอียดภารกิจ');
  end if;
  if coalesce(length(p_requested_work_detail), 0) > 500 or length(p_reason) > 1000 or coalesce(length(p_evidence_note), 0) > 500 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อความยาวเกินกำหนด');
  end if;

  -- รายการต้นฉบับต้องเป็นของผู้ยื่น (หน่วยงานเดียวกันโดยปริยาย) วันที่และประเภทตรงกัน
  if p_target_event_id is not null then
    select * into v_target from public.attendance_events
     where id = p_target_event_id and user_id = v_p.id and organization_id = v_p.organization_id;
    if v_target.id is null or v_target.work_date <> p_work_date or v_target.event_type <> v_et then
      return jsonb_build_object('ok', false, 'code', 'INVALID_TARGET', 'message', 'ไม่พบรายการเดิมที่ต้องการแก้ไข');
    end if;
  else
    -- มีรายการเดิมอยู่แล้ว → ผูกอ้างอิงอัตโนมัติ เพื่อเก็บข้อมูลก่อนแก้ไข
    v_target := app.effective_event(v_p.id, p_work_date, v_et);
  end if;

  -- ลำดับเวลา: เข้า < ออก (เทียบรายการที่มีผลของอีกประเภท)
  v_in := app.effective_event(v_p.id, p_work_date, 'CHECK_IN');
  v_out := app.effective_event(v_p.id, p_work_date, 'CHECK_OUT');
  if v_et = 'CHECK_OUT' and v_in.id is not null and p_requested_time <= v_in.effective_time then
    return jsonb_build_object('ok', false, 'code', 'INVALID_SEQUENCE', 'message', 'เวลาออกที่ขอต้องอยู่หลังเวลาเข้าของวันนั้น');
  end if;
  if v_et = 'CHECK_IN' and v_out.id is not null and p_requested_time >= v_out.effective_time then
    return jsonb_build_object('ok', false, 'code', 'INVALID_SEQUENCE', 'message', 'เวลาเข้าที่ขอต้องอยู่ก่อนเวลาออกของวันนั้น');
  end if;

  -- สัญญาณให้ผู้อนุมัติพิจารณา (ไม่ปฏิเสธอัตโนมัติ)
  if v_target.id is not null and v_et = 'CHECK_IN' and p_requested_time < v_target.effective_time then
    v_flags := v_flags || 'EARLIER_THAN_RECORDED'::text;          -- ขอเวลาเข้าก่อนเวลาที่บันทึกจริง
  end if;
  if v_target.id is not null and v_et = 'CHECK_OUT' and p_requested_time > v_target.effective_time then
    v_flags := v_flags || 'LATER_THAN_RECORDED'::text;
  end if;
  if v_target.id is not null and 'LATE' = any (v_target.attendance_flags) then
    v_flags := v_flags || 'ORIGINAL_WAS_LATE'::text;
  end if;

  begin
    insert into public.correction_requests (
      organization_id, user_id, work_date, request_type, target_event_id, original_data, requested_event_type,
      requested_time, requested_work_type, requested_work_detail, reason, evidence_note, submitted_at, review_flags)
    values (v_p.organization_id, v_p.id, p_work_date, v_rt, v_target.id,
      case when v_target.id is null then null else app.event_json(v_target) end,
      v_et, p_requested_time, v_wt, nullif(btrim(coalesce(p_requested_work_detail, '')), ''), btrim(p_reason),
      nullif(btrim(coalesce(p_evidence_note, '')), ''), v_now, v_flags)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'code', 'DUPLICATE_PENDING', 'message', 'มีคำขอที่รอพิจารณาสำหรับวันและประเภทนี้อยู่แล้ว');
  end;

  perform app.audit(v_p.organization_id, 'CORRECTION_SUBMITTED', 'correction_requests', v_id::text,
    jsonb_build_object('work_date', p_work_date, 'type', v_rt, 'event_type', v_et, 'requested_time', p_requested_time,
                       'original', case when v_target.id is null then null else app.event_json(v_target) end, 'review_flags', v_flags));
  return jsonb_build_object('ok', true, 'code', 'SUBMITTED', 'message', 'ส่งคำขอเรียบร้อย รอผู้มีอำนาจพิจารณา', 'id', v_id, 'review_flags', v_flags);
end $$;

create or replace function public.cancel_correction_request(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_r public.correction_requests;
begin
  if app.current_org_id() is null then return jsonb_build_object('ok', false, 'code', 'ACCOUNT_INACTIVE', 'message', 'บัญชีไม่อยู่ในสถานะใช้งาน'); end if;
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
  v_in  public.attendance_events;
  v_out public.attendance_events;
begin
  if p_id is null or p_decision is null or p_decision not in ('APPROVED', 'REJECTED') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ผลการพิจารณาไม่ถูกต้อง');
  end if;
  v_dec := p_decision::public.decision;
  if coalesce(length(p_reason), 0) > 1000 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'เหตุผลยาวเกินกำหนด');
  end if;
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
    -- ตรวจลำดับเวลาอีกครั้ง ณ เวลาอนุมัติ (อาจมีรายการอื่นอนุมัติไปก่อน)
    perform pg_advisory_xact_lock(hashtextextended('pksa:' || v_r.user_id::text, 0));
    v_in := app.effective_event(v_r.user_id, v_r.work_date, 'CHECK_IN');
    v_out := app.effective_event(v_r.user_id, v_r.work_date, 'CHECK_OUT');
    if (v_r.requested_event_type = 'CHECK_OUT' and v_in.id is not null and v_r.requested_time <= v_in.effective_time)
       or (v_r.requested_event_type = 'CHECK_IN' and v_out.id is not null and v_r.requested_time >= v_out.effective_time) then
      return jsonb_build_object('ok', false, 'code', 'INVALID_SEQUENCE',
        'message', 'อนุมัติไม่ได้: เวลาที่ขอทำให้เวลาออกอยู่ก่อนเวลาเข้า กรุณาพิจารณา "ไม่อนุมัติ" พร้อมเหตุผล');
    end if;

    insert into public.attendance_events (
      reference_no, organization_id, user_id, event_type, source, server_timestamp, effective_time, work_date,
      latitude, longitude, accuracy_meters, location, distance_from_office, nearest_office_id,
      location_status, work_type, work_detail, approval_status, attendance_flags, boundary_version, office_config_version,
      idempotency_key, correction_request_id)
    select app.next_reference(v_r.work_date), v_r.organization_id, v_r.user_id, v_r.requested_event_type, 'CORRECTION',
      v_now, v_r.requested_time, v_r.work_date,
      t.latitude, t.longitude, t.accuracy_meters, t.location, t.distance_from_office, t.nearest_office_id,
      coalesce(t.location_status, 'LOCATION_UNAVAILABLE'), v_r.requested_work_type, v_r.requested_work_detail,
      'APPROVED', array['CORRECTED', 'REQ_' || v_r.request_type::text] || v_r.review_flags, t.boundary_version, t.office_config_version,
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
    jsonb_build_object('before', v_r.original_data, 'after', case when v_ev.id is null then null else app.event_json(v_ev) end,
                       'reference_no', v_ev.reference_no, 'reason', p_reason, 'approver_is_backup', not app.has_role('DIRECTOR')));
  return jsonb_build_object('ok', true, 'code', v_dec, 'reference_no', v_ev.reference_no);
end $$;

create or replace function public.decide_attendance_event(p_event_id uuid, p_decision text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_e public.attendance_events; v_dec public.decision;
begin
  if p_event_id is null or p_decision is null or p_decision not in ('APPROVED', 'REJECTED') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ผลการพิจารณาไม่ถูกต้อง');
  end if;
  v_dec := p_decision::public.decision;
  if coalesce(length(p_reason), 0) > 1000 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'เหตุผลยาวเกินกำหนด');
  end if;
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
    jsonb_build_object('reference_no', v_e.reference_no, 'reason', p_reason, 'approver_is_backup', not app.has_role('DIRECTOR')));
  return jsonb_build_object('ok', true, 'code', v_dec);
end $$;

create or replace function public.list_pending_approvals() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when not app.can_approve_any() then jsonb_build_object('events', '[]'::jsonb, 'corrections', '[]'::jsonb) else
  jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(app.event_json(e) || jsonb_build_object('user_name', p.first_name || ' ' || p.last_name,
               'outside_reason', e.outside_reason, 'approval_ref', e.approval_ref) order by e.server_timestamp)
      from public.attendance_events e join public.profiles p on p.id = e.user_id
      where e.organization_id = app.current_org_id() and app.effective_approval(e) = 'PENDING' and app.can_approve_for(e.user_id)), '[]'),
    'corrections', coalesce((
      select jsonb_agg(to_jsonb(c) || jsonb_build_object('user_name', p.first_name || ' ' || p.last_name) order by c.submitted_at)
      from public.correction_requests c join public.profiles p on p.id = c.user_id
      where c.organization_id = app.current_org_id() and c.status = 'PENDING' and app.can_approve_for(c.user_id)), '[]'))
  end
$$;

-- ---------------------------------------------------------------------
-- 9) SEC-013: พิกัดสำนักงาน (เวอร์ชัน · ยืนยันพร้อมกัน · ช่วงวันที่ซ้อน · ย้อนหลังต้องมีเหตุผล)
-- ---------------------------------------------------------------------
drop function if exists public.admin_save_office(text, text, double precision, double precision, integer, jsonb, date);
create or replace function public.admin_save_office(
  p_office_code text, p_name text, p_latitude double precision, p_longitude double precision,
  p_radius_m integer, p_boundary_geojson jsonb, p_effective_from date, p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := app.current_org_id(); v_ver integer; v_id uuid; v_boundary extensions.geography;
  v_today date; v_last public.office_locations; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not app.has_role('SYSTEM_ADMIN') then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'เฉพาะผู้ดูแลระบบ');
  end if;
  if p_office_code is null or p_office_code !~ '^[A-Za-z0-9_-]{1,32}$' or length(btrim(coalesce(p_name, ''))) not between 3 and 200 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'รหัสหรือชื่อสำนักงานไม่ถูกต้อง');
  end if;
  if p_latitude is null or p_longitude is null or not (p_latitude between -90 and 90) or not (p_longitude between -180 and 180) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'พิกัดไม่ถูกต้อง');
  end if;
  if p_radius_m is null or p_radius_m not between 10 and 5000 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'รัศมีต้องอยู่ระหว่าง 10–5,000 เมตร');
  end if;
  select (app.server_now() at time zone o.timezone)::date into v_today from public.organizations o where o.id = v_org;
  if p_effective_from is null or p_effective_from > v_today + 365 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'กรุณาระบุวันที่มีผล (ไม่เกิน 1 ปีล่วงหน้า)');
  end if;
  if p_effective_from < v_today and coalesce(length(v_reason), 0) < 10 then
    return jsonb_build_object('ok', false, 'code', 'REASON_REQUIRED', 'message', 'การกำหนดวันที่มีผลย้อนหลังต้องระบุเหตุผล/หลักฐานอย่างน้อย 10 ตัวอักษร');
  end if;
  if coalesce(length(v_reason), 0) > 500 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'เหตุผลยาวเกินกำหนด');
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

  perform pg_advisory_xact_lock(hashtextextended('pksa-office:' || v_org::text || ':' || p_office_code, 0));
  select * into v_last from public.office_locations
   where organization_id = v_org and office_code = p_office_code order by version desc limit 1;
  if v_last.id is not null and not v_last.is_confirmed and v_last.latitude = p_latitude and v_last.longitude = p_longitude
     and v_last.radius_m = p_radius_m and v_last.effective_from = p_effective_from then
    return jsonb_build_object('ok', false, 'code', 'DUPLICATE_VERSION', 'message', 'มีรายการเดียวกันรอยืนยันอยู่แล้ว', 'id', v_last.id);
  end if;
  v_ver := coalesce(v_last.version, 0) + 1;
  insert into public.office_locations(organization_id, office_code, name, latitude, longitude, location, radius_m, boundary,
                                      version, effective_from, is_confirmed, created_by, change_reason)
  values (v_org, p_office_code, btrim(p_name), p_latitude, p_longitude,
          extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography,
          p_radius_m, v_boundary, v_ver, p_effective_from, false, auth.uid(), v_reason)
  returning id into v_id;
  perform app.audit(v_org, 'OFFICE_SAVED', 'office_locations', v_id::text,
    jsonb_build_object('office_code', p_office_code, 'version', v_ver, 'latitude', p_latitude, 'longitude', p_longitude,
                       'radius_m', p_radius_m, 'effective_from', p_effective_from, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'id', v_id, 'version', v_ver, 'message', 'บันทึกแล้ว — ผู้อำนวยการต้องกด "ยืนยันพิกัด" ก่อนมีผลใช้งาน');
end $$;

drop function if exists public.confirm_office(uuid);
create or replace function public.confirm_office(p_id uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_o public.office_locations; v_org uuid := app.current_org_id(); v_max int;
begin
  if not app.has_role('DIRECTOR') then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'การยืนยันพิกัดสำนักงานเป็นอำนาจของผู้อำนวยการ');
  end if;
  if p_id is null or coalesce(length(p_note), 0) > 500 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อมูลไม่ถูกต้อง');
  end if;
  select * into v_o from public.office_locations where id = p_id and organization_id = v_org;
  if v_o.id is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบรายการที่รอยืนยัน');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pksa-office:' || v_org::text || ':' || v_o.office_code, 0));
  select * into v_o from public.office_locations where id = p_id for update;
  if v_o.is_confirmed then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_CONFIRMED', 'message', 'รายการนี้ยืนยันแล้ว');
  end if;
  select max(version) into v_max from public.office_locations where organization_id = v_org and office_code = v_o.office_code;
  if v_o.version <> v_max then
    return jsonb_build_object('ok', false, 'code', 'SUPERSEDED', 'message', 'มีรายการฉบับใหม่กว่า กรุณายืนยันฉบับล่าสุด');
  end if;
  if exists (select 1 from public.office_locations o where o.organization_id = v_o.organization_id and o.office_code = v_o.office_code
             and o.is_confirmed and o.effective_from >= v_o.effective_from) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_EFFECTIVE_DATE', 'message', 'วันที่มีผลต้องหลังจากค่าที่ใช้อยู่');
  end if;
  update public.office_locations set effective_to = v_o.effective_from - 1
   where organization_id = v_o.organization_id and office_code = v_o.office_code and is_confirmed
     and (effective_to is null or effective_to >= v_o.effective_from);
  update public.office_locations set is_confirmed = true, confirmed_by = auth.uid(), confirmed_at = now() where id = p_id;
  perform app.audit(v_org, 'OFFICE_CONFIRMED', 'office_locations', p_id::text,
    jsonb_build_object('office_code', v_o.office_code, 'version', v_o.version, 'latitude', v_o.latitude, 'longitude', v_o.longitude,
                       'radius_m', v_o.radius_m, 'effective_from', v_o.effective_from, 'note', p_note,
                       'confirmed_by_creator', v_o.created_by is not distinct from auth.uid()));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.retire_office(p_id uuid, p_effective_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_role('SYSTEM_ADMIN') then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED'); end if;
  if p_id is null or p_effective_to is null then return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT'); end if;
  update public.office_locations set effective_to = p_effective_to
   where id = p_id and organization_id = app.current_org_id() and p_effective_to >= effective_from;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบรายการ หรือวันที่ไม่ถูกต้อง'); end if;
  perform app.audit(app.current_org_id(), 'OFFICE_RETIRED', 'office_locations', p_id::text, jsonb_build_object('effective_to', p_effective_to));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- 10) SEC-012: ค่าตั้งระบบ — ช่วงค่าที่ปลอดภัย · ค่าเชิงนโยบายเป็นอำนาจผู้อำนวยการ · Audit ก่อน/หลัง
-- ---------------------------------------------------------------------
-- ความพร้อม MFA (ข้อ 1.4): รหัสบุคลากรที่มีสิทธิ์พิเศษ (DIRECTOR / SYSTEM_ADMIN / ผู้อนุมัติสำรอง) ที่ยังไม่มี MFA ที่ยืนยันแล้ว
-- ใช้ก่อนเปิด "บังคับ MFA" เพื่อไม่ให้ผู้มีสิทธิ์ถูกล็อกออก · อ่าน auth.mfa_factors ด้วย dynamic SQL (ถ้าไม่มีตาราง = ไม่พร้อม)
create or replace function app.mfa_missing_privileged(p_org uuid, p_backup uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare v text[];
begin
  if to_regclass('auth.mfa_factors') is null then return array['(ไม่พบระบบ MFA)']; end if;
  execute $q$
    select coalesce(array_agg(p.employee_code order by p.employee_code), '{}')
    from public.profiles p
    where p.organization_id = $1 and p.status = 'ACTIVE'
      and (p.id = $2 or exists (select 1 from public.user_roles r where r.user_id = p.id and r.role in ('DIRECTOR','SYSTEM_ADMIN')))
      and not exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status::text = 'verified')$q$
    into v using p_org, p_backup;
  return v;
end $$;

create or replace function public.admin_update_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := app.current_org_id();
  v_admin boolean := app.has_role('SYSTEM_ADMIN');
  v_dir boolean := app.has_role('DIRECTOR');
  v_allowed text[] := array['accuracy_threshold_m','max_position_age_s','clock_skew_flag_s','work_start','work_end','grace_minutes',
    'workdays','max_speed_kmh','rate_limit_per_minute','correction_window_days','backup_approver_id','require_mfa_for_privileged',
    'reverse_geocoding_enabled','privacy_notice_version','retention_days','retention_policy_approved','home_province_code','calendar_note'];
  -- ค่าเชิงนโยบาย/ความปลอดภัย: เปลี่ยนได้โดยผู้อำนวยการเท่านั้น
  v_governance text[] := array['backup_approver_id','require_mfa_for_privileged','privacy_notice_version','retention_days',
    'retention_policy_approved','home_province_code'];
  v_old public.system_settings;
  v_new public.system_settings;
  v_key text;
  v_changed text[] := '{}';
  v_diff jsonb := '{}';
  v_missing text[];
begin
  if v_org is null or not (v_admin or v_dir) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'เฉพาะผู้ดูแลระบบหรือผู้อำนวยการ');
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'รูปแบบข้อมูลไม่ถูกต้อง');
  end if;
  for v_key in select jsonb_object_keys(p) loop
    if not v_key = any (v_allowed) then
      return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ไม่รู้จักค่าตั้ง: ' || v_key);
    end if;
  end loop;

  select * into v_old from public.system_settings where organization_id = v_org for update;
  v_new := v_old;
  begin
    if p ? 'accuracy_threshold_m' then v_new.accuracy_threshold_m := (p ->> 'accuracy_threshold_m')::int; end if;
    if p ? 'max_position_age_s' then v_new.max_position_age_s := (p ->> 'max_position_age_s')::int; end if;
    if p ? 'clock_skew_flag_s' then v_new.clock_skew_flag_s := (p ->> 'clock_skew_flag_s')::int; end if;
    if p ? 'work_start' then v_new.work_start := (p ->> 'work_start')::time; end if;
    if p ? 'work_end' then v_new.work_end := (p ->> 'work_end')::time; end if;
    if p ? 'grace_minutes' then v_new.grace_minutes := (p ->> 'grace_minutes')::int; end if;
    if p ? 'workdays' then
      if jsonb_typeof(p -> 'workdays') <> 'array' then raise exception using errcode = '22P02'; end if;
      v_new.workdays := (select array_agg(distinct x::smallint order by x::smallint) from jsonb_array_elements_text(p -> 'workdays') x);
    end if;
    if p ? 'max_speed_kmh' then v_new.max_speed_kmh := (p ->> 'max_speed_kmh')::int; end if;
    if p ? 'rate_limit_per_minute' then v_new.rate_limit_per_minute := (p ->> 'rate_limit_per_minute')::int; end if;
    if p ? 'correction_window_days' then v_new.correction_window_days := (p ->> 'correction_window_days')::int; end if;
    if p ? 'backup_approver_id' then v_new.backup_approver_id := nullif(p ->> 'backup_approver_id', '')::uuid; end if;
    if p ? 'require_mfa_for_privileged' then v_new.require_mfa_for_privileged := coalesce((p ->> 'require_mfa_for_privileged')::boolean, v_old.require_mfa_for_privileged); end if;
    if p ? 'reverse_geocoding_enabled' then v_new.reverse_geocoding_enabled := coalesce((p ->> 'reverse_geocoding_enabled')::boolean, v_old.reverse_geocoding_enabled); end if;
    if p ? 'privacy_notice_version' then v_new.privacy_notice_version := coalesce(p ->> 'privacy_notice_version', v_old.privacy_notice_version); end if;
    if p ? 'retention_days' then v_new.retention_days := (p ->> 'retention_days')::int; end if;
    if p ? 'retention_policy_approved' then v_new.retention_policy_approved := coalesce((p ->> 'retention_policy_approved')::boolean, v_old.retention_policy_approved); end if;
    if p ? 'home_province_code' then v_new.home_province_code := coalesce(p ->> 'home_province_code', v_old.home_province_code); end if;
    if p ? 'calendar_note' then v_new.calendar_note := coalesce(p ->> 'calendar_note', v_old.calendar_note); end if;
  exception when invalid_text_representation or invalid_datetime_format or numeric_value_out_of_range
                 or datetime_field_overflow or invalid_parameter_value or sqlstate '22P02' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'รูปแบบค่าตั้งไม่ถูกต้อง');
  end;

  -- ช่วงค่าที่ปลอดภัย (เข้มกว่า CHECK constraint ของตาราง)
  if v_new.accuracy_threshold_m is null or v_new.accuracy_threshold_m not between 10 and 200
     or v_new.max_position_age_s is null or v_new.max_position_age_s not between 15 and 300
     or v_new.clock_skew_flag_s is null or v_new.clock_skew_flag_s not between 30 and 900
     or v_new.rate_limit_per_minute is null or v_new.rate_limit_per_minute not between 2 and 20
     or v_new.max_speed_kmh is null or v_new.max_speed_kmh not between 80 and 1000
     or v_new.correction_window_days is null or v_new.correction_window_days not between 1 and 90
     or v_new.grace_minutes is null or v_new.grace_minutes not between 0 and 60
     or v_new.work_start is null or v_new.work_start not between time '06:00' and time '12:00'
     or v_new.work_end is null or v_new.work_end not between time '12:00' and time '21:00'
     or v_new.work_end <= v_new.work_start
     or v_new.workdays is null or cardinality(v_new.workdays) not between 1 and 7 or not (v_new.workdays <@ '{1,2,3,4,5,6,7}'::smallint[])
     or (v_new.retention_days is not null and v_new.retention_days not between 365 and 3650)
     or (v_new.retention_policy_approved and v_new.retention_days is null)
     or v_new.privacy_notice_version !~ '^[0-9A-Za-z._-]{1,32}$'
     or length(v_new.calendar_note) > 500
     or v_new.home_province_code !~ '^TH-[0-9]{2}$' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message',
      'ค่าตั้งไม่อยู่ในช่วงที่อนุญาต (ความแม่นยำ 10–200 ม. · อายุพิกัด 15–300 วิ · เวลาเครื่อง 30–900 วิ · ลงเวลาถี่ 2–20/นาที · ความเร็ว 80–1,000 กม./ชม. · ขอแก้ไขย้อนหลัง 1–90 วัน · ผ่อนผัน 0–60 นาที · เข้างาน 06:00–12:00 · เลิกงาน 12:00–21:00 · เก็บข้อมูล 365–3,650 วัน)');
  end if;
  if v_new.home_province_code is distinct from v_old.home_province_code
     and not exists (select 1 from public.province_boundaries b where b.province_code = v_new.home_province_code and b.is_active) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ยังไม่มีขอบเขตจังหวัดที่เปิดใช้งานสำหรับรหัสนี้');
  end if;
  if v_new.backup_approver_id is distinct from v_old.backup_approver_id and v_new.backup_approver_id is not null then
    if v_new.backup_approver_id = auth.uid() then
      return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ไม่สามารถแต่งตั้งตนเองเป็นผู้อนุมัติสำรอง');
    end if;
    if not exists (select 1 from public.profiles where id = v_new.backup_approver_id and organization_id = v_org and status = 'ACTIVE') then
      return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ผู้อนุมัติสำรองต้องเป็นบุคลากรที่ใช้งานอยู่ในหน่วยงานเดียวกัน');
    end if;
  end if;

  -- รายการที่เปลี่ยนจริง + ตรวจอำนาจตามประเภทค่า
  for v_key in select unnest(v_allowed) loop
    if (to_jsonb(v_new) -> v_key) is distinct from (to_jsonb(v_old) -> v_key) then
      v_changed := v_changed || v_key;
      v_diff := v_diff || jsonb_build_object(v_key, jsonb_build_object('old', to_jsonb(v_old) -> v_key, 'new', to_jsonb(v_new) -> v_key));
      if v_key = any (v_governance) and not v_dir then
        return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED',
          'message', 'ค่า "' || v_key || '" เป็นค่าเชิงนโยบาย ต้องให้ผู้อำนวยการเป็นผู้เปลี่ยน');
      end if;
      if not (v_key = any (v_governance)) and not v_admin then
        return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED',
          'message', 'ค่า "' || v_key || '" เป็นค่าทางเทคนิค ต้องให้ผู้ดูแลระบบเป็นผู้เปลี่ยน');
      end if;
    end if;
  end loop;
  if cardinality(v_changed) = 0 then
    return jsonb_build_object('ok', true, 'changed', '[]'::jsonb, 'message', 'ไม่มีค่าที่เปลี่ยนแปลง');
  end if;
  -- เปิดบังคับ MFA ได้เมื่อผู้มีสิทธิ์พิเศษทุกคนตั้ง MFA แล้ว (กันการล็อกตนเอง/ผู้อนุมัติออกจากระบบ)
  if v_new.require_mfa_for_privileged and not coalesce(v_old.require_mfa_for_privileged, false) then
    v_missing := app.mfa_missing_privileged(v_org, v_new.backup_approver_id);
    if cardinality(v_missing) > 0 then
      return jsonb_build_object('ok', false, 'code', 'MFA_NOT_READY', 'missing', to_jsonb(v_missing),
        'message', 'ยังเปิดบังคับ MFA ไม่ได้ — บัญชีรหัสต่อไปนี้ยังไม่ได้ตั้ง MFA: ' || array_to_string(v_missing, ', '));
    end if;
  end if;

  update public.system_settings s set
    accuracy_threshold_m = v_new.accuracy_threshold_m, max_position_age_s = v_new.max_position_age_s,
    clock_skew_flag_s = v_new.clock_skew_flag_s, work_start = v_new.work_start, work_end = v_new.work_end,
    grace_minutes = v_new.grace_minutes, workdays = v_new.workdays, max_speed_kmh = v_new.max_speed_kmh,
    rate_limit_per_minute = v_new.rate_limit_per_minute, correction_window_days = v_new.correction_window_days,
    backup_approver_id = v_new.backup_approver_id, require_mfa_for_privileged = v_new.require_mfa_for_privileged,
    reverse_geocoding_enabled = v_new.reverse_geocoding_enabled, privacy_notice_version = v_new.privacy_notice_version,
    retention_days = v_new.retention_days, retention_policy_approved = v_new.retention_policy_approved,
    home_province_code = v_new.home_province_code, calendar_note = v_new.calendar_note,
    updated_by = auth.uid(), updated_at = now()
  where s.organization_id = v_org;

  perform app.audit(v_org, case when v_changed && v_governance then 'SECURITY_SETTINGS_CHANGED' else 'SETTINGS_CHANGED' end,
                    'system_settings', v_org::text, jsonb_build_object('changed', v_diff));
  return jsonb_build_object('ok', true, 'changed', to_jsonb(v_changed));
exception when check_violation or foreign_key_violation then
  return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ค่าตั้งไม่อยู่ในช่วงที่อนุญาต');
end $$;

-- ---------------------------------------------------------------------
-- 11) จัดการผู้ใช้ — ตรวจ NULL / สถานะ / หน่วยงาน · Audit ชัดเจน
-- ---------------------------------------------------------------------
create or replace function public.admin_set_role(p_user uuid, p_role text, p_grant boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id(); v_role public.app_role; v_target public.profiles;
begin
  if not app.has_role('SYSTEM_ADMIN') then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'เฉพาะผู้ดูแลระบบ'); end if;
  if p_user is null or p_role is null or p_grant is null then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อมูลไม่ครบถ้วน');
  end if;
  if p_user = auth.uid() then return jsonb_build_object('ok', false, 'code', 'SELF_ROLE_CHANGE_FORBIDDEN', 'message', 'ไม่สามารถเปลี่ยนสิทธิ์ของตนเองได้'); end if;
  begin v_role := p_role::public.app_role;
  exception when invalid_text_representation then return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ไม่รู้จักสิทธิ์นี้'); end;
  select * into v_target from public.profiles where id = p_user and organization_id = v_org;
  if v_target.id is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบผู้ใช้ในหน่วยงาน');
  end if;
  if p_grant and v_target.status <> 'ACTIVE' then
    return jsonb_build_object('ok', false, 'code', 'ACCOUNT_INACTIVE', 'message', 'ไม่สามารถเพิ่มสิทธิ์ให้บัญชีที่ไม่ได้ใช้งาน');
  end if;
  if p_grant then
    insert into public.user_roles(organization_id, user_id, role, granted_by) values (v_org, p_user, v_role, auth.uid())
    on conflict (user_id, role) do nothing;
  else
    delete from public.user_roles where user_id = p_user and role = v_role and organization_id = v_org;
  end if;
  perform app.audit(v_org, case when p_grant then 'ROLE_GRANTED' else 'ROLE_REVOKED' end, 'user_roles', p_user::text,
                    jsonb_build_object('role', v_role));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_set_account_status(p_user uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id(); v_status public.account_status; v_old public.account_status;
begin
  if not app.has_role('SYSTEM_ADMIN') then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'เฉพาะผู้ดูแลระบบ'); end if;
  if p_user is null or p_status is null then return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อมูลไม่ครบถ้วน'); end if;
  if p_user = auth.uid() then return jsonb_build_object('ok', false, 'code', 'SELF_STATUS_CHANGE_FORBIDDEN', 'message', 'ไม่สามารถเปลี่ยนสถานะบัญชีของตนเองได้'); end if;
  begin v_status := p_status::public.account_status;
  exception when invalid_text_representation then return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT'); end;
  select status into v_old from public.profiles where id = p_user and organization_id = v_org for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบผู้ใช้ในหน่วยงาน'); end if;
  update public.profiles set status = v_status where id = p_user and organization_id = v_org;
  perform app.audit(v_org, 'ACCOUNT_STATUS_CHANGED', 'profiles', p_user::text, jsonb_build_object('old', v_old, 'new', v_status));
  return jsonb_build_object('ok', true, 'note', 'หากระงับบัญชี ระบบหน้าเว็บจะเรียก Edge Function admin-invite-user (action=ban) เพื่อยกเลิก Session ใน Supabase Auth ด้วย');
end $$;

create or replace function public.admin_update_profile(p_user uuid, p_first_name text, p_last_name text, p_position text, p_work_group_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id();
begin
  if not (app.has_role('SYSTEM_ADMIN') or app.has_role('HR_OFFICER')) then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED'); end if;
  if p_user is null or length(btrim(coalesce(p_first_name, ''))) not between 1 and 100 or length(btrim(coalesce(p_last_name, ''))) not between 1 and 100
     or coalesce(length(p_position), 0) > 150 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อมูลไม่ถูกต้อง');
  end if;
  if p_work_group_id is not null and not exists (select 1 from public.work_groups g where g.id = p_work_group_id and g.organization_id = v_org and g.is_active) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'กลุ่มงานไม่ถูกต้อง');
  end if;
  update public.profiles set first_name = btrim(p_first_name), last_name = btrim(p_last_name),
         position = nullif(btrim(coalesce(p_position, '')), ''), work_group_id = p_work_group_id
   where id = p_user and organization_id = v_org;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true);
exception when check_violation or foreign_key_violation or not_null_violation then
  return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อมูลไม่ถูกต้อง');
end $$;

-- SEC-006: เรียกได้เฉพาะ service_role (Edge Function ตรวจ JWT ของผู้เรียกแล้ว) — ตรวจซ้ำที่ฐานข้อมูล
create or replace function public.service_provision_profile(
  p_actor uuid, p_user uuid, p_org uuid, p_employee_code text, p_first_name text, p_last_name text,
  p_position text, p_work_group_id uuid, p_email text, p_roles text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r text; v_roles text[];
begin
  if p_actor is null or p_user is null or p_org is null then raise exception 'INVALID_INPUT' using errcode = '22023'; end if;
  if not exists (select 1 from public.user_roles x join public.profiles a on a.id = x.user_id and a.organization_id = x.organization_id
                 where x.user_id = p_actor and x.role = 'SYSTEM_ADMIN' and x.organization_id = p_org and a.status = 'ACTIVE') then
    raise exception 'ACTOR_NOT_ADMIN' using errcode = '42501';
  end if;
  if p_actor = p_user then raise exception 'SELF_PROVISION_FORBIDDEN' using errcode = '42501'; end if;
  if p_employee_code is null or p_employee_code !~ '^[A-Za-z0-9_-]{1,32}$'
     or length(btrim(coalesce(p_first_name, ''))) not between 1 and 100 or length(btrim(coalesce(p_last_name, ''))) not between 1 and 100
     or p_email is null or p_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 254 then
    raise exception 'INVALID_INPUT' using errcode = '22023';
  end if;
  if p_work_group_id is not null and not exists (select 1 from public.work_groups g where g.id = p_work_group_id and g.organization_id = p_org and g.is_active) then
    raise exception 'WORK_GROUP_NOT_IN_ORGANIZATION' using errcode = '42501';
  end if;
  v_roles := (select array_agg(distinct x) from unnest(coalesce(p_roles, array['EMPLOYEE']) || array['EMPLOYEE']) x);
  if exists (select 1 from unnest(v_roles) x where x not in ('EMPLOYEE', 'HR_OFFICER', 'DIRECTOR', 'SYSTEM_ADMIN')) then
    raise exception 'INVALID_ROLE' using errcode = '22023';
  end if;
  insert into public.profiles(id, organization_id, employee_code, first_name, last_name, position, work_group_id, email)
  values (p_user, p_org, p_employee_code, btrim(p_first_name), btrim(p_last_name), nullif(btrim(coalesce(p_position, '')), ''), p_work_group_id, lower(p_email));
  foreach r in array v_roles loop
    insert into public.user_roles(organization_id, user_id, role, granted_by) values (p_org, p_user, r::public.app_role, p_actor);
  end loop;
  insert into public.audit_logs(organization_id, actor_id, action, entity_type, entity_id, details)
  values (p_org, p_actor, 'USER_PROVISIONED', 'profiles', p_user::text, jsonb_build_object('roles', v_roles, 'employee_code', p_employee_code));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- 12) SEC-008 / SEC-009: Dashboard — แยกรออนุมัติประจำวัน / สะสม · หลักเกณฑ์สถานะเดียวกับรายงาน
-- ---------------------------------------------------------------------
create or replace function public.get_dashboard(p_date date, p_work_group_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id(); v_working boolean;
begin
  if v_org is null or not app.is_staff_viewer() then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ไม่มีสิทธิ์ดู Dashboard');
  end if;
  if p_date is null or p_date not between date '2020-01-01' and date '2100-12-31' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'วันที่ไม่ถูกต้อง');
  end if;
  if p_work_group_id is not null and not exists (select 1 from public.work_groups g where g.id = p_work_group_id and g.organization_id = v_org) then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบกลุ่มงาน');
  end if;
  v_working := coalesce(app.is_working_day(v_org, p_date), true);
  return (
    with people as (
      select p.id, p.first_name, p.last_name, p.employee_code, p.position, g.name as group_name, p.work_group_id
      from public.profiles p left join public.work_groups g on g.id = p.work_group_id
      where p.organization_id = v_org and p.status = 'ACTIVE' and (p_work_group_id is null or p.work_group_id = p_work_group_id)
    ), rows as (
      select pe.*, s.check_in_at, s.check_out_at, s.work_type, s.location_status_in, s.location_status_out, s.approval_status,
             coalesce(s.attendance_status::text, app.fallback_day_status(v_org, pe.id, p_date)) as attendance_status,
             s.check_in_event_id, s.check_out_event_id,
             (select count(*) from public.attendance_events e where e.user_id = pe.id and e.work_date = p_date
                and app.effective_approval(e) = 'PENDING')
           + (select count(*) from public.correction_requests c where c.user_id = pe.id and c.work_date = p_date and c.status = 'PENDING') as pending_items
      from people pe left join public.attendance_daily_summary s on s.user_id = pe.id and s.work_date = p_date
    )
    select jsonb_build_object(
      'ok', true, 'date', p_date, 'is_working_day', v_working,
      'counts', jsonb_build_object(
        'total', (select count(*) from rows),
        'checked_in', (select count(*) from rows where check_in_at is not null),
        'not_checked_in', (select count(*) from rows where attendance_status = 'NOT_CHECKED_IN'),
        'late', (select count(*) from rows where attendance_status in ('LATE', 'LATE_AND_EARLY_LEAVE')),
        'early_leave', (select count(*) from rows where attendance_status in ('EARLY_LEAVE', 'LATE_AND_EARLY_LEAVE')),
        'at_office', (select count(*) from rows where location_status_in = 'OFFICE'),
        'inside_province', (select count(*) from rows where location_status_in = 'INSIDE_PROVINCE'),
        'outside_province', (select count(*) from rows where location_status_in = 'OUTSIDE_PROVINCE'),
        'on_leave', (select count(*) from rows where attendance_status = 'ON_LEAVE'),
        'official_duty', (select count(*) from rows where attendance_status = 'OFFICIAL_DUTY'),
        'offsite', (select count(*) from rows where check_in_at is not null
                      and work_type in ('AUDIT_FIELD', 'EXTERNAL_MEETING', 'OFFSITE', 'WFH', 'OTHER')),
        'not_approved', (select count(*) from rows where attendance_status = 'NOT_APPROVED'),
        -- รออนุมัติ "ของวันที่เลือก" (SEC-008) และ "สะสมทั้งหมด" แยกกัน
        'pending_approval', (select coalesce(sum(pending_items), 0) from rows),
        'pending_today', (select coalesce(sum(pending_items), 0) from rows),
        'pending_total', (select count(*) from public.attendance_events e join people pe on pe.id = e.user_id
                            where app.effective_approval(e) = 'PENDING')
                       + (select count(*) from public.correction_requests c join people pe on pe.id = c.user_id where c.status = 'PENDING'),
        'location_unverified', (select count(*) from rows where location_status_in in ('LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE')
                                                          or location_status_out in ('LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE'))
      ),
      'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.group_name nulls last, r.first_name) from rows r), '[]')
    )
  );
end $$;

-- ---------------------------------------------------------------------
-- 13) SEC-001 (CRITICAL) / SEC-009 / SEC-014: รายงาน — Fail-closed · หลักเกณฑ์เดียวกัน · บันทึกการเรียกดู
-- ---------------------------------------------------------------------
create or replace function public.get_report(p_kind text, p_from date, p_to date, p_work_group_id uuid default null, p_user_id uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id(); v_staff boolean := coalesce(app.is_staff_viewer(), false); v_rows jsonb; v_org_name text;
begin
  if v_org is null or auth.uid() is null then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ไม่มีสิทธิ์ดูรายงานนี้'); end if;
  if p_kind is null or p_kind not in ('DAILY', 'INDIVIDUAL', 'MONTHLY', 'BY_GROUP', 'OUTSIDE_OFFICE', 'OUTSIDE_PROVINCE', 'ANOMALY', 'CORRECTIONS') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ไม่รู้จักประเภทรายงาน');
  end if;
  -- พนักงานทั่วไปดูได้เฉพาะรายงานรายบุคคลของตนเอง (NULL ไม่ผ่าน)
  if not v_staff and (p_kind is distinct from 'INDIVIDUAL' or p_user_id is distinct from auth.uid()) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ไม่มีสิทธิ์ดูรายงานนี้');
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_RANGE', 'message', 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 366 วัน)');
  end if;
  if p_work_group_id is not null and not exists (select 1 from public.work_groups g where g.id = p_work_group_id and g.organization_id = v_org) then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบกลุ่มงาน');
  end if;
  if p_user_id is not null and not exists (select 1 from public.profiles x where x.id = p_user_id and x.organization_id = v_org) then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบบุคลากร');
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
        coalesce(s.attendance_status::text, app.fallback_day_status(v_org, g.id, g.work_date)) as attendance_status,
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
            'not_approved', count(*) filter (where attendance_status = 'NOT_APPROVED'),
            'not_checked_in', count(*) filter (where attendance_status = 'NOT_CHECKED_IN')) as x
          from detail group by id, employee_code, full_name, group_name) t)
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
        else e.attendance_flags && array['SPEED_ANOMALY', 'DEVICE_CLOCK_SKEW', 'ACCURACY_IMPLAUSIBLE', 'NEAR_OFFICE_EDGE', 'NEAR_PROVINCE_EDGE', 'OFFICE_NOT_CONFIGURED', 'BOUNDARY_NOT_CONFIGURED']
             or e.location_status in ('LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE')
             or app.effective_approval(e) in ('PENDING', 'REJECTED')
      end;

  else -- CORRECTIONS
    select coalesce(jsonb_agg(jsonb_build_object(
        'work_date', c.work_date, 'employee_code', p.employee_code, 'full_name', p.first_name || ' ' || p.last_name,
        'group_name', g.name, 'request_type', c.request_type, 'requested_event_type', c.requested_event_type,
        'requested_time', c.requested_time, 'requested_work_type', c.requested_work_type, 'reason', c.reason,
        'original_reference', c.original_data ->> 'reference_no', 'status', c.status, 'submitted_at', c.submitted_at,
        'decided_by', d.first_name || ' ' || d.last_name, 'decided_at', c.decided_at, 'decision_reason', c.decision_reason,
        'review_flags', c.review_flags)
      order by c.submitted_at), '[]') into v_rows
    from public.correction_requests c
    join public.profiles p on p.id = c.user_id
    left join public.work_groups g on g.id = p.work_group_id
    left join public.profiles d on d.id = c.decided_by
    where c.organization_id = v_org and c.work_date between p_from and p_to
      and (p_work_group_id is null or p.work_group_id = p_work_group_id)
      and (p_user_id is null or c.user_id = p_user_id);
  end if;

  perform app.audit(v_org, 'REPORT_VIEW', 'report', p_kind,
    jsonb_build_object('from', p_from, 'to', p_to, 'work_group_id', p_work_group_id, 'user_id', p_user_id));
  return jsonb_build_object('ok', true, 'kind', p_kind, 'organization', v_org_name, 'from', p_from, 'to', p_to,
                            'generated_at', app.server_now(), 'rows', v_rows);
end $$;

create or replace function public.log_report_export(p_kind text, p_format text, p_from date, p_to date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if app.current_org_id() is null then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  if p_format is null or p_format not in ('XLSX', 'PRINT') then raise exception 'INVALID_FORMAT' using errcode = '22023'; end if;
  if p_kind is null or p_kind not in ('DAILY', 'INDIVIDUAL', 'MONTHLY', 'BY_GROUP', 'OUTSIDE_OFFICE', 'OUTSIDE_PROVINCE', 'ANOMALY', 'CORRECTIONS') then
    raise exception 'INVALID_KIND' using errcode = '22023';
  end if;
  perform app.audit(app.current_org_id(), 'REPORT_EXPORT', 'report', p_kind,
    jsonb_build_object('format', p_format, 'from', p_from, 'to', p_to));
end $$;

-- ---------------------------------------------------------------------
-- 14) GRANT / REVOKE (ทบทวนทั้งหมดหลังแก้ไข)
-- ---------------------------------------------------------------------
revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function app.current_org_id(), app.has_role(public.app_role), app.is_staff_viewer(),
  app.can_approve_for(uuid), app.effective_approval(public.attendance_events), app.event_json(public.attendance_events),
  app.current_profile() to authenticated;
grant execute on function app.run_retention_purge() to service_role;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.record_attendance(text, double precision, double precision, double precision, timestamptz, timestamptz, text, text, text, text, text),
  public.get_my_status(), public.acknowledge_privacy_notice(text),
  public.submit_correction_request(date, text, text, timestamptz, text, text, text, text, uuid), public.cancel_correction_request(uuid),
  public.decide_correction_request(uuid, text, text), public.decide_attendance_event(uuid, text, text), public.list_pending_approvals(),
  public.admin_save_office(text, text, double precision, double precision, integer, jsonb, date, text), public.confirm_office(uuid, text),
  public.retire_office(uuid, date), public.admin_update_settings(jsonb), public.admin_set_role(uuid, text, boolean),
  public.admin_set_account_status(uuid, text), public.admin_update_profile(uuid, text, text, text, uuid),
  public.get_dashboard(date, uuid), public.get_event_location(uuid), public.get_map_layers(),
  public.get_report(text, date, date, uuid, uuid), public.log_report_export(text, text, date, date)
  to authenticated;
grant execute on function public.service_provision_profile(uuid, uuid, uuid, text, text, text, text, uuid, text, text[]) to service_role;
grant execute on function public.service_import_province_boundary(text, text, text, jsonb, text, text, text, text, date, boolean) to service_role;

-- ฟังก์ชันใหม่ใน public ต้องไม่ถูกเปิดให้ anon โดย default privileges ของ Supabase
alter default privileges in schema public revoke execute on functions from public, anon;

-- ---------------------------------------------------------------------
-- 15) คำนวณสรุปรายวันใหม่ตามหลักเกณฑ์ v1.0.1 (ข้อมูลสรุปเป็นข้อมูลคำนวณ ไม่ใช่ต้นฉบับ)
--     ทำในชุดที่ 3 (supabase/ops/set3_postcheck.sql) หลัง migration (ต้อง commit ค่า enum ก่อน)
-- ---------------------------------------------------------------------

commit;

select 'ติดตั้งสำเร็จ — ทำชุดที่ 3 ต่อ' as ผล,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')) as จำนวนฟังก์ชัน,
       (select count(*) from pg_policies where schemaname = 'public') as จำนวน_policy;

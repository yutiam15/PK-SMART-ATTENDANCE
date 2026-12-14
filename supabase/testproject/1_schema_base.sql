-- PK Smart Attendance · ชุดติดตั้งบน Supabase โครงการทดสอบ ไฟล์ 1/5: โครงสร้างหลัก v1.0.0
-- สร้างโดย scripts/build-ot-testproject.py (คำสั่ง 037/2569) · ห้ามรันกับ Production
-- มีด่านหยุดอัตโนมัติ: ถ้าพบบัญชีผู้ใช้/หน่วยงานที่ไม่ใช่ข้อมูลสาธิต จะหยุดและไม่เปลี่ยนแปลงอะไร
-- ★ ถ้าผลเป็น STOP หรือ Error: หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แคปหน้าจอแจ้งผู้ดูแลระบบเพื่อตรวจสอบก่อน
-- ทั้งไฟล์เป็นธุรกรรมเดียว: ผิดพลาดตรงไหน = ย้อนกลับทั้งไฟล์ · หาก Supabase ถาม "Potential issues" ให้เลือก Run and enable RLS
-- ★ ก่อนรัน: ใช้ Find/Replace แทนคำว่า __TEST_PROJECT_REF__ (กด Replace all ให้ครบทุกแห่ง) ด้วย Project ID ของโครงการทดสอบ
--   (20 ตัวอักษร จาก URL หน้า Dashboard: supabase.com/dashboard/project/<Project ID>) · ใส่ของ Production = หยุดเอง
begin;
do $guard$ declare v_real boolean; begin
  if exists (select 1 from auth.users where email is null or email not like '%@demo.pksa.invalid') then
    raise exception 'STOP: พบบัญชีผู้ใช้ที่ไม่ใช่บัญชีสาธิต — โครงการนี้อาจเป็น Production · ไม่มีการเปลี่ยนแปลงใด · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ';
  end if;
  if to_regclass('public.organizations') is not null then
    execute 'select exists (select 1 from public.organizations where not is_demo)' into v_real;
    if v_real then raise exception 'STOP: พบข้อมูลหน่วยงานจริง — โครงการนี้อาจเป็น Production · ไม่มีการเปลี่ยนแปลงใด · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ'; end if;
  end if;
  if not ('__TEST_PROJECT_REF__' ~ '^[a-z]{20}$') then raise exception 'STOP: ยังไม่ได้ใส่ Project ID ของโครงการทดสอบ (แทนคำว่า __TEST_PROJECT_REF__ ในไฟล์นี้) · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ'; end if;
  if not ('__TEST_PROJECT_REF__' <> 'ldtzsacbkaoolyyvfyhw') then raise exception 'STOP: Project ID ที่ใส่เป็นของ Production · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ'; end if;
  if not (to_regclass('pksa_testproject.identity') is null) then raise exception 'STOP: โครงการนี้ติดตั้งไฟล์ 1 ไปแล้ว · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ'; end if;
  if not (to_regclass('public.organizations') is null) then raise exception 'STOP: โครงการนี้มีตารางของระบบอยู่แล้ว — ไฟล์ 1 ใช้กับโครงการใหม่ที่ว่างเท่านั้น · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ'; end if;
end $guard$;
-- เครื่องหมายยืนยันตัวตนโครงการทดสอบ: สร้างได้เฉพาะในโครงการว่าง · ไฟล์ 2–5 และ CI ต้องพบเครื่องหมายนี้ (Production ไม่มี)
create schema pksa_testproject;
revoke all on schema pksa_testproject from public;
create table pksa_testproject.identity (
  project_ref text primary key check (project_ref ~ '^[a-z]{20}$' and project_ref <> 'ldtzsacbkaoolyyvfyhw'),
  nonce uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now());
revoke all on pksa_testproject.identity from public;
insert into pksa_testproject.identity(project_ref) values ('__TEST_PROJECT_REF__');
-- ▼ migration 20261203000100_core_schema.sql
create extension if not exists postgis with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists app;          -- ฟังก์ชันภายใน (ไม่เปิดผ่าน API)
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;
create type public.app_role as enum ('EMPLOYEE', 'HR_OFFICER', 'DIRECTOR', 'SYSTEM_ADMIN');
create type public.account_status as enum ('ACTIVE', 'SUSPENDED', 'DISABLED');
create type public.attendance_event_type as enum ('CHECK_IN', 'CHECK_OUT');
create type public.location_status as enum ('OFFICE', 'INSIDE_PROVINCE', 'OUTSIDE_PROVINCE', 'LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE');
create type public.work_type as enum ('OFFICE', 'AUDIT_FIELD', 'EXTERNAL_MEETING', 'OFFICIAL_TRAVEL', 'OFFSITE', 'WFH', 'LEAVE', 'OTHER');
create type public.approval_status as enum ('NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED');
create type public.attendance_status as enum ('ON_TIME', 'LATE', 'EARLY_LEAVE', 'LATE_AND_EARLY_LEAVE', 'NOT_CHECKED_IN', 'ON_LEAVE', 'OFFICIAL_DUTY', 'PENDING_REVIEW', 'NON_WORKING_DAY');
create type public.event_source as enum ('DEVICE_GPS', 'CORRECTION');
create type public.correction_type as enum ('FORGOT', 'NETWORK_FAILURE', 'GPS_UNAVAILABLE', 'WRONG_WORK_TYPE', 'OTHER');
create type public.request_status as enum ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');
create type public.decision as enum ('APPROVED', 'REJECTED');
create table public.organizations (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique check (code ~ '^[A-Z0-9_-]{2,32}$'),
  name_th       text not null check (length(name_th) between 3 and 200),
  timezone      text not null default 'Asia/Bangkok',
  is_demo       boolean not null default false,
  created_at    timestamptz not null default now()
);
create table public.work_groups (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name            text not null check (length(name) between 1 and 120),
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  unique (organization_id, name),
  unique (organization_id, id)
);
create table public.profiles (
  id              uuid primary key references auth.users(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  employee_code   text not null check (employee_code ~ '^[A-Za-z0-9_-]{1,32}$'),
  first_name      text not null check (length(first_name) between 1 and 100),
  last_name       text not null check (length(last_name) between 1 and 100),
  position        text check (length(position) <= 150),
  work_group_id   uuid,
  email           text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  status          public.account_status not null default 'ACTIVE',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, employee_code),
  unique (organization_id, id),
  foreign key (organization_id, work_group_id) references public.work_groups(organization_id, id)
);
create index profiles_org_group_idx on public.profiles(organization_id, work_group_id);
create table public.user_roles (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  user_id         uuid not null,
  role            public.app_role not null,
  granted_by      uuid references public.profiles(id),
  granted_at      timestamptz not null default now(),
  unique (user_id, role),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id) on delete cascade
);
create table public.office_locations (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id),
  office_code      text not null check (office_code ~ '^[A-Za-z0-9_-]{1,32}$'),
  name             text not null check (length(name) between 3 and 200),
  latitude         double precision not null check (latitude between -90 and 90),
  longitude        double precision not null check (longitude between -180 and 180),
  location         extensions.geography(Point, 4326) not null,
  radius_m         integer not null default 150 check (radius_m between 10 and 5000),
  boundary         extensions.geography(MultiPolygon, 4326),
  version          integer not null check (version >= 1),
  effective_from   date not null,
  effective_to     date,
  is_confirmed     boolean not null default false,
  confirmed_by     uuid references public.profiles(id),
  confirmed_at     timestamptz,
  created_by       uuid references public.profiles(id),
  created_at       timestamptz not null default now(),
  unique (organization_id, office_code, version),
  check (effective_to is null or effective_to >= effective_from),
  check (not is_confirmed or (confirmed_by is not null and confirmed_at is not null))
);
create index office_locations_geo_idx on public.office_locations using gist (location);
create index office_locations_eff_idx on public.office_locations(organization_id, effective_from, effective_to);
create table public.province_boundaries (
  id                 uuid primary key default gen_random_uuid(),
  province_code      text not null check (province_code ~ '^TH-[0-9]{2}$'),
  name_th            text not null,
  name_en            text not null,
  geom               extensions.geography(MultiPolygon, 4326) not null,
  boundary_line      extensions.geography(MultiLineString, 4326) not null,
  dataset_version    text not null,
  source             text not null,
  source_url         text not null,
  license            text not null,
  source_updated_at  date,
  imported_at        timestamptz not null default now(),
  is_active          boolean not null default false,
  unique (province_code, dataset_version)
);
create index province_boundaries_geom_idx on public.province_boundaries using gist (geom);
create unique index province_boundaries_one_active on public.province_boundaries(province_code) where is_active;
create table public.system_settings (
  organization_id              uuid primary key references public.organizations(id),
  home_province_code           text not null default 'TH-17',
  accuracy_threshold_m         integer not null default 100 check (accuracy_threshold_m between 10 and 1000),
  max_position_age_s           integer not null default 120 check (max_position_age_s between 10 and 900),
  clock_skew_flag_s            integer not null default 120 check (clock_skew_flag_s between 10 and 86400),
  work_start                   time not null default '08:30',
  work_end                     time not null default '16:30',
  grace_minutes                integer not null default 0 check (grace_minutes between 0 and 120),
  workdays                     smallint[] not null default '{1,2,3,4,5}' check (workdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
  max_speed_kmh                integer not null default 200 check (max_speed_kmh between 50 and 1200),
  rate_limit_per_minute        integer not null default 6 check (rate_limit_per_minute between 1 and 60),
  correction_window_days       integer not null default 30 check (correction_window_days between 1 and 365),
  backup_approver_id           uuid references public.profiles(id),
  require_mfa_for_privileged   boolean not null default false,
  reverse_geocoding_enabled    boolean not null default false,
  privacy_notice_version       text not null default '1.0.0-draft',
  retention_days               integer check (retention_days is null or retention_days >= 365),
  retention_policy_approved    boolean not null default false,
  calendar_note                text not null default 'ค่าเริ่มต้นสำหรับทดลองระบบ ยังไม่ใช่ระเบียบที่ได้รับอนุมัติ',
  updated_by                   uuid references public.profiles(id),
  updated_at                   timestamptz not null default now(),
  check (work_end > work_start),
  check (not retention_policy_approved or retention_days is not null)
);
create table public.holidays (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  holiday_date    date not null,
  name            text not null check (length(name) between 2 and 200),
  kind            text not null default 'PUBLIC' check (kind in ('PUBLIC', 'SPECIAL')),
  created_by      uuid references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  unique (organization_id, holiday_date)
);
create table public.leave_records (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  user_id         uuid not null,
  leave_type      text not null check (leave_type in ('SICK', 'PERSONAL', 'VACATION', 'MATERNITY', 'ORDINATION', 'OTHER')),
  start_date      date not null,
  end_date        date not null,
  note            text check (length(note) <= 500),
  recorded_by     uuid references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  check (end_date >= start_date),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id)
);
create index leave_records_user_idx on public.leave_records(user_id, start_date, end_date);
create table public.work_assignments (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  user_id         uuid not null,
  work_type       public.work_type not null check (work_type not in ('OFFICE', 'LEAVE')),
  title           text not null check (length(title) between 3 and 300),
  location_text   text check (length(location_text) <= 300),
  order_ref       text check (length(order_ref) <= 100),
  start_date      date not null,
  end_date        date not null,
  approved_by     uuid references public.profiles(id),
  approved_at     timestamptz,
  created_by      uuid references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  check (end_date >= start_date),
  check (approved_by is null or approved_by <> user_id),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id)
);
create index work_assignments_user_idx on public.work_assignments(user_id, start_date, end_date);
create sequence public.attendance_reference_seq;
create table public.attendance_events (
  id                     uuid primary key default gen_random_uuid(),
  reference_no           text not null unique,
  organization_id        uuid not null references public.organizations(id),
  user_id                uuid not null,
  event_type             public.attendance_event_type not null,
  source                 public.event_source not null default 'DEVICE_GPS',
  server_timestamp       timestamptz not null,
  effective_time         timestamptz not null,
  position_timestamp     timestamptz,
  client_reported_time   timestamptz,
  clock_skew_s           integer,
  work_date              date not null,
  latitude               double precision check (latitude between -90 and 90),
  longitude              double precision check (longitude between -180 and 180),
  accuracy_meters        double precision check (accuracy_meters > 0 and accuracy_meters <= 100000),
  location               extensions.geography(Point, 4326),
  distance_from_office   double precision check (distance_from_office >= 0),
  nearest_office_id      uuid references public.office_locations(id),
  location_status        public.location_status not null,
  work_type              public.work_type not null,
  work_detail            text check (length(work_detail) <= 500),
  outside_reason         text check (length(outside_reason) <= 500),
  approval_ref           text check (length(approval_ref) <= 100),
  approval_status        public.approval_status not null,
  attendance_flags       text[] not null default '{}',
  boundary_version       text,
  office_config_version  text,
  idempotency_key        text not null check (length(idempotency_key) between 8 and 80),
  correction_request_id  uuid,
  location_purged_at     timestamptz,
  created_at             timestamptz not null default now(),
  unique (user_id, idempotency_key),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id),
  check ((latitude is null) = (longitude is null)),
  constraint attendance_events_gps_required check (source = 'CORRECTION' or location_purged_at is not null
         or (latitude is not null and accuracy_meters is not null and position_timestamp is not null)),
  check (source = 'DEVICE_GPS' or correction_request_id is not null),
  check (work_type <> 'LEAVE' or source = 'CORRECTION')
);
create unique index attendance_events_one_per_day
  on public.attendance_events(user_id, work_date, event_type) where source = 'DEVICE_GPS';
create index attendance_events_org_date_idx on public.attendance_events(organization_id, work_date);
create index attendance_events_user_time_idx on public.attendance_events(user_id, server_timestamp desc);
create table public.attendance_attempts (
  id            bigint generated always as identity primary key,
  user_id       uuid not null,
  event_type    public.attendance_event_type,
  attempted_at  timestamptz not null default clock_timestamp(),
  result_code   text not null
);
create index attendance_attempts_user_idx on public.attendance_attempts(user_id, attempted_at desc);
create table public.attendance_daily_summary (
  organization_id     uuid not null references public.organizations(id),
  user_id             uuid not null,
  work_date           date not null,
  check_in_event_id   uuid references public.attendance_events(id),
  check_out_event_id  uuid references public.attendance_events(id),
  check_in_at         timestamptz,
  check_out_at        timestamptz,
  work_type           public.work_type,
  location_status_in  public.location_status,
  location_status_out public.location_status,
  attendance_status   public.attendance_status not null,
  approval_status     public.approval_status not null default 'NOT_REQUIRED',
  is_working_day      boolean not null,
  updated_at          timestamptz not null default now(),
  primary key (user_id, work_date),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id)
);
create index attendance_daily_summary_org_date_idx on public.attendance_daily_summary(organization_id, work_date);
create table public.correction_requests (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations(id),
  user_id                uuid not null,
  work_date              date not null,
  request_type           public.correction_type not null,
  target_event_id        uuid references public.attendance_events(id),
  original_data          jsonb,
  requested_event_type   public.attendance_event_type not null,
  requested_time         timestamptz not null,
  requested_work_type    public.work_type not null,
  requested_work_detail  text check (length(requested_work_detail) <= 500),
  reason                 text not null check (length(btrim(reason)) between 10 and 1000),
  evidence_note          text check (length(evidence_note) <= 500),
  status                 public.request_status not null default 'PENDING',
  submitted_at           timestamptz not null default now(),
  decided_by             uuid references public.profiles(id),
  decided_at             timestamptz,
  decision_reason        text check (length(decision_reason) <= 1000),
  resulting_event_id     uuid references public.attendance_events(id),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id),
  check (decided_by is null or decided_by <> user_id),
  check ((status in ('PENDING', 'CANCELLED')) = (decided_at is null))
);
create unique index correction_requests_one_pending
  on public.correction_requests(user_id, work_date, requested_event_type) where status = 'PENDING';
create index correction_requests_org_status_idx on public.correction_requests(organization_id, status);
alter table public.attendance_events
  add constraint attendance_events_correction_fk foreign key (correction_request_id) references public.correction_requests(id);
create table public.approval_records (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  subject_type    text not null check (subject_type in ('ATTENDANCE_EVENT', 'CORRECTION_REQUEST')),
  subject_id      uuid not null,
  subject_user_id uuid not null,
  decision        public.decision not null,
  reason          text check (length(reason) <= 1000),
  decided_by      uuid not null references public.profiles(id),
  decided_at      timestamptz not null default now(),
  check (decided_by <> subject_user_id)
);
create index approval_records_subject_idx on public.approval_records(subject_type, subject_id, decided_at desc);
create table public.audit_logs (
  id              bigint generated always as identity primary key,
  organization_id uuid references public.organizations(id),
  actor_id        uuid,
  action          text not null,
  entity_type     text not null,
  entity_id       text,
  details         jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default clock_timestamp()
);
create index audit_logs_org_time_idx on public.audit_logs(organization_id, created_at desc);
create table public.privacy_notice_acknowledgements (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  user_id         uuid not null,
  notice_version  text not null,
  acknowledged_at timestamptz not null default now(),
  unique (user_id, notice_version),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id)
);
comment on table public.privacy_notice_acknowledgements is
  'บันทึกการรับทราบประกาศความเป็นส่วนตัว — ไม่ถือเป็นความยินยอม (consent) ตาม PDPA โดยอัตโนมัติ';
comment on table public.attendance_events is
  'รายการลงเวลา (append-only) — ห้าม UPDATE/DELETE ยกเว้นกระบวนการ retention ที่ได้รับอนุมัติ';
-- ▼ migration 20261203000200_security_rls.sql
create or replace function app.server_now() returns timestamptz
language sql volatile set search_path = '' as $$ select clock_timestamp() $$;
create or replace function app.current_profile() returns public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p where p.id = auth.uid()
$$;
create or replace function app.current_org_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.organization_id from public.profiles p
  where p.id = auth.uid() and p.status = 'ACTIVE'
$$;
create or replace function app.has_role(p_role public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.user_roles r
    join public.profiles p on p.id = r.user_id and p.status = 'ACTIVE' and p.organization_id = r.organization_id
    left join public.system_settings s on s.organization_id = p.organization_id
    where r.user_id = auth.uid() and r.role = p_role
      and (
        p_role in ('EMPLOYEE', 'HR_OFFICER')
        or coalesce(s.require_mfa_for_privileged, false) = false
        or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      )
  )
$$;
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
create or replace function app.audit(p_org uuid, p_action text, p_entity_type text, p_entity_id text, p_details jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_logs(organization_id, actor_id, action, entity_type, entity_id, details)
  values (p_org, auth.uid(), p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb))
$$;
create or replace function app.block_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_setting('pk.retention_purge', true) = 'on' and tg_table_name = 'attendance_events' and tg_op = 'UPDATE' then
    return new;  -- อนุญาตเฉพาะกระบวนการ retention (app.run_retention_purge)
  end if;
  raise exception 'IMMUTABLE_RECORD: % on % is not allowed', tg_op, tg_table_name using errcode = '42501';
end $$;
create trigger attendance_events_immutable before update or delete on public.attendance_events
  for each row execute function app.block_mutation();
create trigger audit_logs_immutable before update or delete on public.audit_logs
  for each row execute function app.block_mutation();
create trigger approval_records_immutable before update or delete on public.approval_records
  for each row execute function app.block_mutation();
create or replace function app.audit_row_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
begin
  v_row := v_row - 'location' - 'boundary' - 'geom' - 'boundary_line';
  v_old := v_old - 'location' - 'boundary' - 'geom' - 'boundary_line';
  insert into public.audit_logs(organization_id, actor_id, action, entity_type, entity_id, details)
  values ((v_row ->> 'organization_id')::uuid, auth.uid(), tg_op, tg_table_name,
          coalesce(v_row ->> 'id', v_row ->> 'organization_id'),
          jsonb_build_object('new', case when tg_op = 'DELETE' then null else v_row end, 'old', coalesce(v_old, case when tg_op = 'DELETE' then v_row end)));
  return coalesce(new, old);
end $$;
create trigger audit_user_roles after insert or update or delete on public.user_roles for each row execute function app.audit_row_change();
create trigger audit_profiles after insert or update or delete on public.profiles for each row execute function app.audit_row_change();
create trigger audit_office_locations after insert or update or delete on public.office_locations for each row execute function app.audit_row_change();
create trigger audit_system_settings after insert or update or delete on public.system_settings for each row execute function app.audit_row_change();
create trigger audit_holidays after insert or update or delete on public.holidays for each row execute function app.audit_row_change();
create trigger audit_leave_records after insert or update or delete on public.leave_records for each row execute function app.audit_row_change();
create trigger audit_work_assignments after insert or update or delete on public.work_assignments for each row execute function app.audit_row_change();
create trigger audit_work_groups after insert or update or delete on public.work_groups for each row execute function app.audit_row_change();
create or replace function app.guard_self_privilege() returns trigger
language plpgsql set search_path = '' as $$
declare v_target uuid := coalesce(new.user_id, old.user_id);
begin
  if auth.uid() is not null and auth.uid() = v_target then
    raise exception 'SELF_ROLE_CHANGE_FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger user_roles_guard_self before insert or update or delete on public.user_roles
  for each row execute function app.guard_self_privilege();
create or replace function app.guard_profile_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and auth.uid() = new.id
     and (new.status is distinct from old.status or new.organization_id is distinct from old.organization_id) then
    raise exception 'SELF_STATUS_CHANGE_FORBIDDEN' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger profiles_guard_update before update on public.profiles
  for each row execute function app.guard_profile_update();
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;
grant select on all tables in schema public to authenticated;
revoke select on public.attendance_attempts from authenticated;
grant insert, update, delete on public.holidays, public.leave_records, public.work_assignments to authenticated;
grant insert, update on public.work_groups to authenticated;
revoke execute on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
alter table public.organizations enable row level security;
alter table public.work_groups enable row level security;
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.office_locations enable row level security;
alter table public.province_boundaries enable row level security;
alter table public.system_settings enable row level security;
alter table public.holidays enable row level security;
alter table public.leave_records enable row level security;
alter table public.work_assignments enable row level security;
alter table public.attendance_events enable row level security;
alter table public.attendance_attempts enable row level security;
alter table public.attendance_daily_summary enable row level security;
alter table public.correction_requests enable row level security;
alter table public.approval_records enable row level security;
alter table public.audit_logs enable row level security;
alter table public.privacy_notice_acknowledgements enable row level security;
create policy org_read on public.organizations for select to authenticated
  using (id = app.current_org_id());
create policy wg_read on public.work_groups for select to authenticated
  using (organization_id = app.current_org_id());
create policy wg_write on public.work_groups for insert to authenticated
  with check (organization_id = app.current_org_id() and (app.has_role('SYSTEM_ADMIN') or app.has_role('HR_OFFICER')));
create policy wg_update on public.work_groups for update to authenticated
  using (organization_id = app.current_org_id() and (app.has_role('SYSTEM_ADMIN') or app.has_role('HR_OFFICER')))
  with check (organization_id = app.current_org_id());
create policy profiles_self on public.profiles for select to authenticated
  using (id = auth.uid());
create policy profiles_org on public.profiles for select to authenticated
  using (organization_id = app.current_org_id()
         and (app.is_staff_viewer() or app.has_role('SYSTEM_ADMIN')));
create policy roles_self on public.user_roles for select to authenticated
  using (user_id = auth.uid());
create policy roles_org on public.user_roles for select to authenticated
  using (organization_id = app.current_org_id() and (app.is_staff_viewer() or app.has_role('SYSTEM_ADMIN')));
create policy office_read on public.office_locations for select to authenticated
  using (organization_id = app.current_org_id());
create policy boundary_read on public.province_boundaries for select to authenticated
  using (app.current_org_id() is not null);
create policy settings_read on public.system_settings for select to authenticated
  using (organization_id = app.current_org_id());
create policy holidays_read on public.holidays for select to authenticated
  using (organization_id = app.current_org_id());
create policy holidays_ins on public.holidays for insert to authenticated
  with check (organization_id = app.current_org_id() and (app.has_role('HR_OFFICER') or app.has_role('SYSTEM_ADMIN')));
create policy holidays_upd on public.holidays for update to authenticated
  using (organization_id = app.current_org_id() and (app.has_role('HR_OFFICER') or app.has_role('SYSTEM_ADMIN')))
  with check (organization_id = app.current_org_id());
create policy holidays_del on public.holidays for delete to authenticated
  using (organization_id = app.current_org_id() and (app.has_role('HR_OFFICER') or app.has_role('SYSTEM_ADMIN')));
create policy leave_read on public.leave_records for select to authenticated
  using (user_id = auth.uid() or (organization_id = app.current_org_id() and app.is_staff_viewer()));
create policy leave_ins on public.leave_records for insert to authenticated
  with check (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid());
create policy leave_upd on public.leave_records for update to authenticated
  using (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid())
  with check (organization_id = app.current_org_id() and user_id <> auth.uid());
create policy leave_del on public.leave_records for delete to authenticated
  using (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid());
create policy assign_read on public.work_assignments for select to authenticated
  using (user_id = auth.uid() or (organization_id = app.current_org_id() and app.is_staff_viewer()));
create policy assign_ins on public.work_assignments for insert to authenticated
  with check (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid()
              and (approved_by is null or approved_by = auth.uid()));
create policy assign_upd on public.work_assignments for update to authenticated
  using (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid())
  with check (organization_id = app.current_org_id() and user_id <> auth.uid() and (approved_by is null or approved_by = auth.uid()));
create policy assign_del on public.work_assignments for delete to authenticated
  using (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid());
create policy events_self on public.attendance_events for select to authenticated
  using (user_id = auth.uid() and app.current_org_id() is not null);
create policy events_org on public.attendance_events for select to authenticated
  using (organization_id = app.current_org_id() and app.is_staff_viewer());
create policy summary_self on public.attendance_daily_summary for select to authenticated
  using (user_id = auth.uid() and app.current_org_id() is not null);
create policy summary_org on public.attendance_daily_summary for select to authenticated
  using (organization_id = app.current_org_id() and app.is_staff_viewer());
create policy corr_self on public.correction_requests for select to authenticated
  using (user_id = auth.uid() and app.current_org_id() is not null);
create policy corr_org on public.correction_requests for select to authenticated
  using (organization_id = app.current_org_id() and (app.is_staff_viewer() or app.can_approve_for(user_id)));
create policy appr_self on public.approval_records for select to authenticated
  using (subject_user_id = auth.uid() and app.current_org_id() is not null);
create policy appr_org on public.approval_records for select to authenticated
  using (organization_id = app.current_org_id() and app.is_staff_viewer());
create policy audit_read on public.audit_logs for select to authenticated
  using (organization_id = app.current_org_id() and (app.has_role('SYSTEM_ADMIN') or app.has_role('DIRECTOR')));
create policy ack_self on public.privacy_notice_acknowledgements for select to authenticated
  using (user_id = auth.uid());
create policy ack_org on public.privacy_notice_acknowledgements for select to authenticated
  using (organization_id = app.current_org_id() and app.is_staff_viewer());
-- ▼ migration 20261203000300_attendance_rpc.sql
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
  select o.*, extensions.st_distance(o.location, v_pt) as dist,
         (case when o.boundary is not null
               then extensions.st_covers(o.boundary, extensions.st_buffer(v_pt, p_accuracy))
               else o.radius_m > p_accuracy and extensions.st_dwithin(o.location, v_pt, o.radius_m - p_accuracy) end) as certain_in,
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
create or replace function app.is_working_day(p_org uuid, p_date date) returns boolean
language sql stable security definer set search_path = '' as $$
  select extract(isodow from p_date)::smallint = any (s.workdays)
     and not exists (select 1 from public.holidays h where h.organization_id = p_org and h.holiday_date = p_date)
  from public.system_settings s where s.organization_id = p_org
$$;
create or replace function app.effective_approval(p_event public.attendance_events) returns public.approval_status
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select a.decision::text::public.approval_status from public.approval_records a
     where a.subject_type = 'ATTENDANCE_EVENT' and a.subject_id = p_event.id
     order by a.decided_at desc limit 1),
    p_event.approval_status)
$$;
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
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 'AUTH_REQUIRED', 'message', 'กรุณาเข้าสู่ระบบ');
  end if;
  select * into v_profile from public.profiles where id = v_uid;
  if v_profile.id is null or v_profile.status <> 'ACTIVE' then
    return app.fail(null, null, 'ACCOUNT_INACTIVE', 'บัญชีผู้ใช้ไม่อยู่ในสถานะใช้งาน กรุณาติดต่อผู้ดูแลระบบ');
  end if;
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
  perform pg_advisory_xact_lock(hashtextextended('pksa:' || v_uid::text, 0));
  select * into v_existing from public.attendance_events where user_id = v_uid and idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    return jsonb_build_object('ok', true, 'code', 'REPLAYED', 'message', 'รายการนี้บันทึกไว้แล้ว', 'event', app.event_json(v_existing));
  end if;
  select * into v_s from public.system_settings where organization_id = v_profile.organization_id;
  select timezone into v_tz from public.organizations where id = v_profile.organization_id;
  if (select count(*) from public.attendance_attempts a
      where a.user_id = v_uid and a.attempted_at > app.server_now() - interval '1 minute') >= v_s.rate_limit_per_minute then
    return app.fail(v_uid, v_type, 'RATE_LIMITED', 'ส่งคำขอถี่เกินไป กรุณารอ 1 นาทีแล้วลองใหม่');
  end if;
  if not exists (select 1 from public.privacy_notice_acknowledgements k
                 where k.user_id = v_uid and k.notice_version = v_s.privacy_notice_version) then
    return app.fail(v_uid, v_type, 'PRIVACY_NOTICE_REQUIRED', 'กรุณาอ่านและรับทราบประกาศความเป็นส่วนตัวก่อนลงเวลา');
  end if;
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
  v_age_s := extract(epoch from (coalesce(p_client_time, v_now) - p_position_timestamp));
  if v_age_s > v_s.max_position_age_s or v_age_s < -5 then
    return app.fail(v_uid, v_type, 'POSITION_STALE', 'พิกัดเก่าเกินไป กรุณาลองใหม่เพื่ออ่านพิกัดปัจจุบัน');
  end if;
  if p_client_time is not null then
    v_skew_s := round(extract(epoch from (p_client_time - v_now)));
    if abs(v_skew_s) > v_s.clock_skew_flag_s then v_flags := v_flags || 'DEVICE_CLOCK_SKEW'::text; end if;
  end if;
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
    return jsonb_build_object('ok', false, 'code', case when v_type = 'CHECK_IN' then 'ALREADY_CHECKED_IN' else 'ALREADY_CHECKED_OUT' end,
                              'message', 'มีการบันทึกรายการนี้แล้ว');
end $$;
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
-- ▼ migration 20261203000400_corrections_approvals.sql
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
-- ▼ migration 20261203000500_admin_reports_privacy.sql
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
create or replace function public.retire_office(p_id uuid, p_effective_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_role('SYSTEM_ADMIN') then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED'); end if;
  update public.office_locations set effective_to = p_effective_to
   where id = p_id and organization_id = app.current_org_id() and p_effective_to >= effective_from;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบรายการ หรือวันที่ไม่ถูกต้อง'); end if;
  return jsonb_build_object('ok', true);
end $$;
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
create or replace function public.get_report(p_kind text, p_from date, p_to date, p_work_group_id uuid default null, p_user_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_org uuid := app.current_org_id(); v_staff boolean := app.is_staff_viewer(); v_rows jsonb; v_org_name text;
begin
  if v_org is null then return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED'); end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_RANGE', 'message', 'ช่วงวันที่ไม่ถูกต้อง (ไม่เกิน 366 วัน)');
  end if;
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
-- ▼ migration 20261204000100_v1_0_1_enum.sql
alter type public.attendance_status add value if not exists 'NOT_APPROVED';
select 'OK: ไฟล์ 1 เสร็จ · โครงการทดสอบ ' || project_ref || ' — ตรวจว่าตรงกับ Project ID ในหน้า Dashboard แล้วจึงรันไฟล์ 2' as result from pksa_testproject.identity;
commit;

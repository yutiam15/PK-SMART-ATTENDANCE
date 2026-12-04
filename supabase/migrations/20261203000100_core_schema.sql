-- =====================================================================
-- PK Smart Attendance v1.0.0 — Migration 0100: Core schema
-- PostgreSQL 15+ / Supabase · PostGIS 3+
-- เวลาเก็บเป็น timestamptz (UTC) · แสดงผล Asia/Bangkok ที่ Frontend/รายงาน
-- =====================================================================
create extension if not exists postgis with schema extensions;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists app;          -- ฟังก์ชันภายใน (ไม่เปิดผ่าน API)
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Enumerations
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Organizations & people
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Geography
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Settings & calendar
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Attendance (append-only)
-- ---------------------------------------------------------------------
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
-- ลงเวลาเข้า/ออกจาก GPS ได้วันละ 1 ครั้งต่อประเภท (กันกดซ้ำ/ส่งพร้อมกัน)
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

-- ---------------------------------------------------------------------
-- Corrections & approvals
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Audit & privacy
-- ---------------------------------------------------------------------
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

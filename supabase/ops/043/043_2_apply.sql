-- =====================================================================
-- PK Smart Attendance — ระบบปฏิบัติงานนอกเวลาราชการ (OT) (043) — ชุด 043-2: ติดตั้ง (ระบบ OT ยังปิดอยู่)
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- ผลที่ต้องได้: 1 แถว "ติดตั้งสำเร็จ — รันชุด 043-3 ต่อ" · รันซ้ำได้ (ไม่สร้างซ้ำ) · ระบบอาจเตือน destructive ให้กด Run
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-043-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================
do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.organizations') is null or to_regclass('public.device_passes') is null then
    raise exception 'STOP: ไม่ใช่โปรเจกต์ PK Smart Attendance (หรือยังไม่ได้ติดตั้งระบบผูกอุปกรณ์)';
  end if;
  if to_regnamespace('field_audit') is null or to_regnamespace('gps_guard') is null or to_regnamespace('director_ops') is null then
    raise exception 'STOP: ยังไม่ได้ติดตั้งคำสั่ง 040/041/042 (ต้องติดตั้งก่อน)';
  end if;
end $$;

do $$
begin
  if to_regnamespace('backup_043') is null then
    raise exception 'STOP: ยังไม่ได้รันชุด 043-1 (ต้องมีจุดย้อนกลับ backup_043 ก่อน)';
  end if;
  if exists (select 1 from pg_constraint where conname in ('device_challenges_event_type_check', 'device_passes_event_type_check')
              and pg_get_constraintdef(oid) not in ($d$CHECK ((event_type = ANY (ARRAY['CHECK_IN'::text, 'CHECK_OUT'::text])))$d$, $d$CHECK ((event_type = ANY (ARRAY['CHECK_IN'::text, 'CHECK_OUT'::text, 'OT_START'::text, 'OT_END'::text])))$d$)) then
    raise exception 'STOP: ข้อจำกัดประเภทบัตรผ่านอุปกรณ์ไม่ตรงกับที่คาดไว้ — ส่งผลชุด 043-1 ให้ผู้ตรวจ';
  end if;
end $$;

begin;
-- คำสั่งพัฒนาเพิ่มเติมที่ 037/2569: บันทึกเวลาปฏิบัติงานนอกเวลาราชการ (OT) — แยกจากการลงเวลาราชการปกติ
-- หลักการ
--  * ผู้อำนวยการ/ผู้อนุมัติสำรอง กำหนด "คำสั่ง OT" (เลขที่คำสั่ง) + ช่วงเวลาที่อนุญาต (ข้ามเที่ยงคืนได้ ≤ 24 ชม.) + รายชื่อผู้ได้รับอนุมัติ
--  * บุคลากรลงเวลา เริ่ม/สิ้นสุด OT เฉพาะช่วงที่ได้รับอนุมัติ · เวลาเป็นเวลาเซิร์ฟเวอร์ · ตรวจพิกัดแบบเดียวกับการลงเวลาปกติ
--    และตรวจอุปกรณ์ (บัตรผ่าน OT_START/OT_END) ตามโหมด Device Binding ของหน่วยงาน
--  * ผู้มีอำนาจรับรอง/ไม่รับรองรายการ (ห้ามรับรองของตนเอง) · ทุกการเปลี่ยนแปลงบันทึก Audit Log
--  * แยก เวลาจริง / เวลาในช่วงอนุมัติ / เวลาที่อาจใช้ประกอบการเบิก — ไม่คำนวณเงิน · เพดานและการปัดเศษเป็นค่าตั้ง (ค่าเริ่มต้น = ไม่กำหนด)
--  * ปิดเป็นค่าเริ่มต้น (ไม่มีแถว ot_settings = ปิด) · กำหนดวันสิ้นสุดการเปิดใช้ได้ · ไม่มีการลบประวัติ (ไม่มีสิทธิ์ DELETE รายการลงเวลา/การรับรอง)
-- ไม่แก้ฟังก์ชัน/ข้อมูลเดิม · ฟังก์ชันใหม่อยู่ใน schema ot (ไม่เปิดผ่าน API) · รันซ้ำได้

create schema if not exists ot;
revoke all on schema ot from public;
grant usage on schema ot to authenticated, service_role;

-- ---------------------------------------------------------------------
-- ตัวช่วยสิทธิ์ (ห่อฟังก์ชันเดิมใน app ที่ผู้ใช้เรียกตรงไม่ได้)
-- ---------------------------------------------------------------------
create or replace function ot.can_manage() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.can_approve_any(), false)          -- ผู้อำนวยการ หรือผู้อนุมัติสำรองที่แต่งตั้ง (+ MFA ตามนโยบาย)
$$;
create or replace function ot.can_view_org() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.is_staff_viewer() or app.can_approve_any(), false)
$$;
create or replace function ot.can_certify(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.can_approve_for(p_user), false)    -- ห้ามของตนเอง · ต้องอยู่หน่วยงานเดียวกัน
$$;

-- ---------------------------------------------------------------------
-- ตาราง
-- ---------------------------------------------------------------------
create table if not exists public.ot_settings (
  organization_id     uuid primary key references public.organizations(id),
  enabled             boolean not null default false,
  active_until        date,                 -- หลังวันนี้ลงเวลา OT ไม่ได้ (ประวัติ/รายงานยังอยู่ครบ)
  start_early_minutes integer not null default 30 check (start_early_minutes between 0 and 180),
  cap_workday_minutes integer check (cap_workday_minutes between 0 and 1440),   -- เพดานต่อวัน (วันทำการ) — null = ไม่กำหนด
  cap_holiday_minutes integer check (cap_holiday_minutes between 0 and 1440),   -- เพดานต่อวัน (วันหยุด) — null = ไม่กำหนด
  round_down_hour     boolean not null default false,                           -- ตัดเศษที่ไม่เต็มชั่วโมง (ตามระเบียบที่ยืนยันแล้วเท่านั้น)
  rule_note           text check (length(rule_note) <= 500),                    -- อ้างอิงระเบียบที่ใช้กำหนดค่าข้างต้น
  updated_by          uuid references public.profiles(id),
  updated_at          timestamptz not null default now()
);

create table if not exists public.ot_orders (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  title           text not null check (length(btrim(title)) between 3 and 300),
  order_ref       text check (length(order_ref) <= 100),
  detail          text check (length(detail) <= 1000),
  status          text not null default 'ACTIVE' check (status in ('ACTIVE', 'CANCELLED')),
  approved_by     uuid not null references public.profiles(id),
  approved_at     timestamptz not null default now(),
  cancelled_by    uuid references public.profiles(id),
  cancelled_at    timestamptz,
  cancel_reason   text check (length(cancel_reason) <= 500),
  constraint ot_orders_cancel_check check ((status = 'CANCELLED') = (cancelled_at is not null and cancelled_by is not null))
);
create index if not exists ot_orders_org_idx on public.ot_orders(organization_id, approved_at desc);

create table if not exists public.ot_slots (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  order_id        uuid not null references public.ot_orders(id),
  start_at        timestamptz not null,
  end_at          timestamptz not null,
  work_date       date not null,            -- วันที่ (เวลาท้องถิ่นของหน่วยงาน) ที่เริ่มช่วง — ตั้งโดยเซิร์ฟเวอร์
  created_by      uuid references public.profiles(id),
  created_at      timestamptz not null default now(),
  constraint ot_slots_range_check check (end_at > start_at and end_at - start_at <= interval '24 hours')
);
create index if not exists ot_slots_order_idx on public.ot_slots(order_id, start_at);
create index if not exists ot_slots_org_time_idx on public.ot_slots(organization_id, start_at);

create table if not exists public.ot_members (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  order_id        uuid not null references public.ot_orders(id),
  user_id         uuid not null,
  added_by        uuid references public.profiles(id),
  added_at        timestamptz not null default now(),
  unique (order_id, user_id),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id)
);
create index if not exists ot_members_user_idx on public.ot_members(user_id);

-- รายการลงเวลา OT (append-only): เริ่ม 1 ครั้ง + สิ้นสุด 1 ครั้ง ต่อบุคลากรต่อช่วงเวลา
create table if not exists public.ot_events (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations(id),
  user_id              uuid not null default auth.uid(),
  order_id             uuid not null references public.ot_orders(id),
  slot_id              uuid not null references public.ot_slots(id),
  event_type           text not null check (event_type in ('START', 'END')),
  server_timestamp     timestamptz not null default now(),
  latitude             double precision not null check (latitude between -90 and 90),
  longitude            double precision not null check (longitude between -180 and 180),
  accuracy_meters      double precision not null check (accuracy_meters > 0 and accuracy_meters <= 100000),
  position_timestamp   timestamptz not null,
  client_reported_time timestamptz not null,
  clock_skew_s         integer,
  location_status      public.location_status not null,
  distance_from_office double precision check (distance_from_office >= 0),
  nearest_office_id    uuid references public.office_locations(id),
  flags                text[] not null default '{}',
  work_detail          text check (length(work_detail) <= 1000),
  idempotency_key      text not null check (idempotency_key ~ '^[A-Za-z0-9_-]{8,80}$'),
  created_at           timestamptz not null default now(),
  unique (user_id, slot_id, event_type),
  unique (user_id, idempotency_key),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id),
  constraint ot_events_detail_check check (event_type = 'START' or length(btrim(coalesce(work_detail, ''))) >= 5)
);
create index if not exists ot_events_org_time_idx on public.ot_events(organization_id, server_timestamp);

-- การรับรอง (append-only · ล่าสุดมีผล · เก็บประวัติการพิจารณาทุกครั้ง)
create table if not exists public.ot_reviews (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  slot_id         uuid not null references public.ot_slots(id),
  user_id         uuid not null,
  decision        text not null check (decision in ('CERTIFIED', 'REJECTED')),
  note            text check (length(note) <= 500),
  reviewed_by     uuid not null references public.profiles(id),
  reviewed_at     timestamptz not null default now(),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id),
  constraint ot_reviews_not_self check (reviewed_by <> user_id),
  constraint ot_reviews_reject_note check (decision = 'CERTIFIED' or length(btrim(coalesce(note, ''))) >= 3)
);
create index if not exists ot_reviews_subject_idx on public.ot_reviews(slot_id, user_id, reviewed_at desc);

-- ไฟล์ device binding: ขยายประเภทบัตรผ่าน/challenge ให้รองรับ OT (ค่าเดิมยังใช้ได้เหมือนเดิม)
alter table public.device_challenges drop constraint if exists device_challenges_event_type_check;
alter table public.device_challenges add constraint device_challenges_event_type_check
  check (event_type in ('CHECK_IN', 'CHECK_OUT', 'OT_START', 'OT_END'));
alter table public.device_passes drop constraint if exists device_passes_event_type_check;
alter table public.device_passes add constraint device_passes_event_type_check
  check (event_type in ('CHECK_IN', 'CHECK_OUT', 'OT_START', 'OT_END'));

-- ---------------------------------------------------------------------
-- Trigger: ประทับผู้ทำรายการ/เวลาเซิร์ฟเวอร์ และตรวจเงื่อนไข (ผู้ใช้ปลอมค่าไม่ได้)
-- ---------------------------------------------------------------------
create or replace function ot.stamp_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := app.server_now();
  if tg_op = 'UPDATE' and new.organization_id is distinct from old.organization_id then
    raise exception 'ORGANIZATION_CHANGE_FORBIDDEN' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function ot.stamp_order() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'ACTIVE';
    new.approved_by := auth.uid();
    new.approved_at := app.server_now();
    new.cancelled_by := null; new.cancelled_at := null; new.cancel_reason := null;
    new.title := btrim(new.title);
    return new;
  end if;
  -- แก้ได้อย่างเดียว: ยกเลิกคำสั่ง (ACTIVE → CANCELLED) พร้อมเหตุผล · รายการที่ลงเวลาไว้แล้วยังอยู่ครบ
  if old.status <> 'ACTIVE' or new.status <> 'CANCELLED' then
    raise exception 'OT_ORDER_IMMUTABLE: แก้ไขได้เฉพาะการยกเลิกคำสั่งที่ยังใช้อยู่' using errcode = '42501';
  end if;
  if length(btrim(coalesce(new.cancel_reason, ''))) < 3 then
    raise exception 'OT_CANCEL_REASON_REQUIRED: กรุณาระบุเหตุผลการยกเลิก' using errcode = '23514';
  end if;
  new.cancelled_by := auth.uid();
  new.cancelled_at := app.server_now();
  return new;
end $$;

create or replace function ot.stamp_slot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_tz text; v_status text; v_org uuid;
begin
  select o.status, o.organization_id into v_status, v_org from public.ot_orders o where o.id = new.order_id;
  if v_status is distinct from 'ACTIVE' or v_org is distinct from new.organization_id then
    raise exception 'OT_ORDER_NOT_ACTIVE: คำสั่งนี้ถูกยกเลิกหรือไม่ใช่ของหน่วยงาน' using errcode = '42501';
  end if;
  select timezone into v_tz from public.organizations where id = new.organization_id;
  new.work_date := (new.start_at at time zone v_tz)::date;
  new.created_by := auth.uid();
  new.created_at := app.server_now();
  return new;
end $$;

create or replace function ot.stamp_member() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_status text; v_org uuid; v_pstatus public.account_status;
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.ot_events e where e.order_id = old.order_id and e.user_id = old.user_id) then
      raise exception 'OT_MEMBER_HAS_RECORDS: บุคลากรนี้ลงเวลา OT ตามคำสั่งนี้แล้ว นำออกจากรายชื่อไม่ได้' using errcode = '42501';
    end if;
    return old;
  end if;
  select o.status, o.organization_id into v_status, v_org from public.ot_orders o where o.id = new.order_id;
  if v_status is distinct from 'ACTIVE' or v_org is distinct from new.organization_id then
    raise exception 'OT_ORDER_NOT_ACTIVE: คำสั่งนี้ถูกยกเลิกหรือไม่ใช่ของหน่วยงาน' using errcode = '42501';
  end if;
  select p.status into v_pstatus from public.profiles p where p.id = new.user_id and p.organization_id = new.organization_id;
  if v_pstatus is distinct from 'ACTIVE' then
    raise exception 'OT_MEMBER_INACTIVE: บุคลากรไม่อยู่ในสถานะใช้งาน' using errcode = '23514';
  end if;
  new.added_by := auth.uid();
  new.added_at := app.server_now();
  return new;
end $$;

-- ลงเวลา OT: ตรวจสิทธิ์ ช่วงเวลา และพิกัด (หลักเกณฑ์เดียวกับ record_attendance) · เวลาเซิร์ฟเวอร์เป็นหลัก
create or replace function ot.validate_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_profile public.profiles;
  v_s       public.system_settings;
  v_ot      public.ot_settings;
  v_slot    public.ot_slots;
  v_ostatus text;
  v_tz      text;
  v_now     timestamptz := app.server_now();
  v_start   public.ot_events;
  v_cls     jsonb;
  v_flags   text[] := '{}';
  v_age_s   double precision;
  v_skew_s  integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED: กรุณาเข้าสู่ระบบ' using errcode = '42501'; end if;
  select * into v_profile from public.profiles where id = v_uid;
  if v_profile.id is null or v_profile.status is distinct from 'ACTIVE' or v_profile.organization_id is distinct from new.organization_id then
    raise exception 'ACCOUNT_INACTIVE: บัญชีผู้ใช้ไม่อยู่ในสถานะใช้งาน' using errcode = '42501';
  end if;
  new.user_id := v_uid;
  select timezone into v_tz from public.organizations where id = new.organization_id;
  select * into v_s from public.system_settings where organization_id = new.organization_id;
  select * into v_ot from public.ot_settings where organization_id = new.organization_id;
  if v_ot.organization_id is null or not v_ot.enabled
     or (v_ot.active_until is not null and (v_now at time zone v_tz)::date > v_ot.active_until) then
    raise exception 'OT_DISABLED: ระบบลงเวลา OT ปิดอยู่หรือสิ้นสุดระยะเวลาเปิดใช้แล้ว' using errcode = '42501';
  end if;
  if v_s.organization_id is null then
    raise exception 'NOT_CONFIGURED: หน่วยงานยังไม่ได้ตั้งค่าระบบ' using errcode = '42501';
  end if;
  if not exists (select 1 from public.privacy_notice_acknowledgements k
                 where k.user_id = v_uid and k.notice_version = v_s.privacy_notice_version) then
    raise exception 'PRIVACY_NOTICE_REQUIRED: กรุณาอ่านและรับทราบประกาศความเป็นส่วนตัวก่อนลงเวลา' using errcode = '42501';
  end if;

  -- คำสั่งและช่วงเวลาที่ได้รับอนุมัติ
  select * into v_slot from public.ot_slots where id = new.slot_id and organization_id = new.organization_id;
  select o.status into v_ostatus from public.ot_orders o where o.id = v_slot.order_id;
  if v_slot.id is null or v_ostatus is distinct from 'ACTIVE' then
    raise exception 'OT_ORDER_NOT_ACTIVE: ไม่พบช่วงเวลา OT หรือคำสั่งถูกยกเลิกแล้ว' using errcode = '42501';
  end if;
  if not exists (select 1 from public.ot_members m where m.order_id = v_slot.order_id and m.user_id = v_uid) then
    raise exception 'OT_NOT_APPROVED: ท่านไม่อยู่ในรายชื่อผู้ได้รับอนุมัติตามคำสั่งนี้' using errcode = '42501';
  end if;
  new.order_id := v_slot.order_id;

  -- เวลา: เซิร์ฟเวอร์เป็นหลัก
  if new.event_type = 'START' then
    if v_now < v_slot.start_at - make_interval(mins => v_ot.start_early_minutes) or v_now >= v_slot.end_at then
      raise exception 'OT_OUTSIDE_WINDOW: ขณะนี้ไม่อยู่ในช่วงเวลาที่ได้รับอนุมัติให้เริ่มปฏิบัติงาน' using errcode = '23514';
    end if;
    if v_now < v_slot.start_at then v_flags := v_flags || 'EARLY_START'::text; end if;
  else
    select * into v_start from public.ot_events e where e.user_id = v_uid and e.slot_id = new.slot_id and e.event_type = 'START';
    if v_start.id is null then
      raise exception 'OT_START_REQUIRED: ยังไม่ได้ลงเวลาเริ่มปฏิบัติงานในช่วงนี้' using errcode = '23514';
    end if;
    if v_now <= v_start.server_timestamp or v_now > v_start.server_timestamp + interval '24 hours' then
      raise exception 'OT_INVALID_SEQUENCE: เวลาสิ้นสุดต้องอยู่หลังเวลาเริ่มและไม่เกิน 24 ชั่วโมง' using errcode = '23514';
    end if;
    if v_now > v_slot.end_at then v_flags := v_flags || 'END_AFTER_WINDOW'::text; end if;
  end if;

  -- พิกัด (หลักเกณฑ์เดียวกับการลงเวลาปกติ)
  if new.latitude = 'NaN'::float8 or new.longitude = 'NaN'::float8 or new.accuracy_meters = 'NaN'::float8
     or not isfinite(new.position_timestamp) or not isfinite(new.client_reported_time) then
    raise exception 'INVALID_INPUT: ค่าพิกัดหรือเวลาไม่ถูกต้อง' using errcode = '22023';
  end if;
  if new.accuracy_meters > v_s.accuracy_threshold_m then
    raise exception 'ACCURACY_TOO_LOW: ความแม่นยำของพิกัด ±% ม. เกินเกณฑ์ % ม. กรุณาลองใหม่ในที่โล่ง',
      round(new.accuracy_meters::numeric), v_s.accuracy_threshold_m using errcode = '23514';
  end if;
  v_age_s := extract(epoch from (new.client_reported_time - new.position_timestamp));
  if v_age_s > v_s.max_position_age_s or v_age_s < -5 then
    raise exception 'POSITION_STALE: พิกัดเก่าเกินไป กรุณาลองใหม่' using errcode = '23514';
  end if;
  v_skew_s := round(extract(epoch from (new.client_reported_time - v_now)));
  if abs(v_skew_s) > v_s.clock_skew_flag_s then
    v_flags := v_flags || 'DEVICE_CLOCK_SKEW'::text;
  elsif extract(epoch from (v_now - new.position_timestamp)) > v_s.max_position_age_s + v_s.clock_skew_flag_s then
    raise exception 'POSITION_STALE: พิกัดเก่าเกินไป กรุณาลองใหม่' using errcode = '23514';
  end if;
  if new.accuracy_meters < 1 then v_flags := v_flags || 'ACCURACY_IMPLAUSIBLE'::text; end if;

  v_cls := app.classify_location(new.organization_id, (v_now at time zone v_tz)::date, new.latitude, new.longitude, new.accuracy_meters);
  new.location_status := (v_cls ->> 'location_status')::public.location_status;
  new.distance_from_office := (v_cls ->> 'distance_from_office')::double precision;
  new.nearest_office_id := (v_cls ->> 'nearest_office_id')::uuid;
  v_flags := v_flags || array(select jsonb_array_elements_text(v_cls -> 'flags'));
  if new.location_status <> 'OFFICE' then v_flags := v_flags || 'OUTSIDE_OFFICE'::text; end if;

  new.server_timestamp := v_now;
  new.created_at := v_now;
  new.clock_skew_s := v_skew_s;
  new.flags := v_flags;
  new.work_detail := nullif(btrim(coalesce(new.work_detail, '')), '');
  return new;
end $$;

-- ตรวจอุปกรณ์ (คำสั่ง 029): ใช้บัตรผ่านของโทรศัพท์ประเภท OT_START/OT_END ตามโหมดของหน่วยงาน (OFF/MONITOR/ENFORCE)
create or replace function ot.require_device_pass() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_mode text;
  v_pass uuid;
begin
  select s.mode into v_mode from public.device_binding_settings s where s.organization_id = new.organization_id;
  if coalesce(v_mode, 'OFF') = 'OFF' then return new; end if;
  update public.device_passes p set used_at = now(), event_id = new.id
   where p.id = (select q.id from public.device_passes q
                  where q.user_id = new.user_id and q.event_type = 'OT_' || new.event_type
                    and q.used_at is null and q.expires_at > now() and q.kiosk_id is null
                  order by q.issued_at limit 1 for update skip locked)
  returning p.id into v_pass;
  if v_pass is not null then return new; end if;
  if v_mode = 'MONITOR' then
    insert into public.device_security_events(organization_id, user_id, event_type, result, reason)
    values (new.organization_id, new.user_id, 'NO_DEVICE_PASS', 'INFO', 'ลงเวลา OT โดยไม่ผ่านการตรวจอุปกรณ์ (โหมดเฝ้าระวัง ยังไม่ปฏิเสธ)');
    new.flags := new.flags || 'NO_DEVICE_PASS'::text;
    return new;
  end if;
  raise exception 'DEVICE_NOT_VERIFIED: ต้องยืนยันอุปกรณ์ที่ลงทะเบียนไว้ก่อนลงเวลา'
    using errcode = '42501', hint = 'ยืนยันตัวตนบนโทรศัพท์ที่ลงทะเบียน';
end $$;

create or replace function ot.stamp_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.ot_events e where e.slot_id = new.slot_id and e.user_id = new.user_id and e.event_type = 'END') then
    raise exception 'OT_NOT_FINISHED: รายการนี้ยังไม่ได้ลงเวลาสิ้นสุด' using errcode = '23514';
  end if;
  new.reviewed_by := auth.uid();
  new.reviewed_at := app.server_now();
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  return new;
end $$;

create or replace function ot.audit_event() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.audit(new.organization_id, 'OT_' || new.event_type, 'ot_events', new.id::text,
    jsonb_build_object('slot_id', new.slot_id, 'order_id', new.order_id, 'server_timestamp', new.server_timestamp,
                       'location_status', new.location_status, 'flags', new.flags));
  return null;
end $$;

-- แบ่งเวลาเป็นรายวัน (ตัดที่เที่ยงคืนตามเวลาท้องถิ่น) และจำแนก วันทำการ/วันหยุด ณ วันที่ประมวลผล
--  actual   = เวลาจริงในวันนั้น
--  within   = ส่วนที่อยู่ในช่วงที่ได้รับอนุมัติ
--  official = ส่วนของ within ที่ทับเวลาราชการ (เฉพาะวันทำการ ตาม system_settings.work_start–work_end)
--  candidate = within − official  (เวลาที่อาจใช้ประกอบการเบิก ก่อนเพดาน/การปัดเศษ)
create or replace function ot.day_pieces(p_org uuid, p_win_start timestamptz, p_win_end timestamptz, p_start timestamptz, p_end timestamptz)
returns table(day date, day_kind text, actual_minutes integer, within_minutes integer, official_minutes integer, candidate_minutes integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text; v_s public.system_settings; d date;
  d0 timestamptz; d1 timestamptz; a0 timestamptz; a1 timestamptz; w0 timestamptz; w1 timestamptz;
  v_work boolean; v_in double precision; v_off double precision;
begin
  if p_start is null or p_end is null or p_end <= p_start then return; end if;
  select timezone into v_tz from public.organizations where id = p_org;
  select * into v_s from public.system_settings where organization_id = p_org;
  for d in select g::date from generate_series((p_start at time zone v_tz)::date, ((p_end - interval '1 microsecond') at time zone v_tz)::date, interval '1 day') g loop
    d0 := d::timestamp at time zone v_tz; d1 := (d + 1)::timestamp at time zone v_tz;
    a0 := greatest(p_start, d0); a1 := least(p_end, d1);
    w0 := greatest(a0, p_win_start); w1 := least(a1, p_win_end);
    v_work := coalesce(app.is_working_day(p_org, d), true);
    v_in := greatest(extract(epoch from (w1 - w0)), 0) / 60;
    v_off := 0;
    if v_work and v_s.organization_id is not null and w1 > w0 then
      v_off := greatest(extract(epoch from (least(w1, (d + v_s.work_end) at time zone v_tz) - greatest(w0, (d + v_s.work_start) at time zone v_tz))), 0) / 60;
    end if;
    day := d;
    day_kind := case when v_work then 'WORKDAY' else 'HOLIDAY' end;
    actual_minutes := floor(extract(epoch from (a1 - a0)) / 60);
    within_minutes := floor(v_in);
    official_minutes := floor(v_off);
    candidate_minutes := floor(v_in - v_off);
    return next;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- สิทธิ์และ RLS (ไม่มี DELETE รายการลงเวลา/การรับรอง → เก็บประวัติทั้งหมด)
-- ---------------------------------------------------------------------
revoke all on function ot.can_manage(), ot.can_view_org(), ot.can_certify(uuid), ot.stamp_settings(), ot.stamp_order(), ot.stamp_slot(),
  ot.stamp_member(), ot.validate_event(), ot.require_device_pass(), ot.stamp_review(), ot.audit_event(),
  ot.day_pieces(uuid, timestamptz, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function ot.can_manage(), ot.can_view_org(), ot.can_certify(uuid),
  ot.day_pieces(uuid, timestamptz, timestamptz, timestamptz, timestamptz) to authenticated;

do $$
declare t text;
begin
  foreach t in array array['ot_settings', 'ot_orders', 'ot_slots', 'ot_members', 'ot_events', 'ot_reviews'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    if t <> 'ot_events' then   -- ot_events บันทึก Audit แบบย่อ (ไม่คัดลอกพิกัดลง audit_logs) ด้วย ot.audit_event
      execute format('drop trigger if exists audit_%s on public.%I', t, t);
      execute format('create trigger audit_%s after insert or update or delete on public.%I for each row execute function app.audit_row_change()', t, t);
    end if;
  end loop;
end $$;

grant insert (organization_id, enabled, active_until, start_early_minutes, cap_workday_minutes, cap_holiday_minutes, round_down_hour, rule_note) on public.ot_settings to authenticated;
grant update (enabled, active_until, start_early_minutes, cap_workday_minutes, cap_holiday_minutes, round_down_hour, rule_note) on public.ot_settings to authenticated;
grant insert (organization_id, title, order_ref, detail) on public.ot_orders to authenticated;
grant update (status, cancel_reason) on public.ot_orders to authenticated;
grant insert (organization_id, order_id, start_at, end_at) on public.ot_slots to authenticated;
grant delete on public.ot_slots to authenticated;
grant insert (organization_id, order_id, user_id) on public.ot_members to authenticated;
grant delete on public.ot_members to authenticated;
grant insert (organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp, client_reported_time, work_detail, idempotency_key)
  on public.ot_events to authenticated;
grant insert (organization_id, slot_id, user_id, decision, note) on public.ot_reviews to authenticated;

-- ค่าตั้ง: ทุกคนในหน่วยงานอ่านได้ · ผอ./ผู้อนุมัติสำรอง แก้ได้
drop policy if exists ot_settings_read on public.ot_settings;
create policy ot_settings_read on public.ot_settings for select to authenticated using (organization_id = app.current_org_id());
drop policy if exists ot_settings_ins on public.ot_settings;
create policy ot_settings_ins on public.ot_settings for insert to authenticated with check (organization_id = app.current_org_id() and ot.can_manage());
drop policy if exists ot_settings_upd on public.ot_settings;
create policy ot_settings_upd on public.ot_settings for update to authenticated
  using (organization_id = app.current_org_id() and ot.can_manage()) with check (organization_id = app.current_org_id() and ot.can_manage());

-- คำสั่ง/ช่วงเวลา: ทุกคนในหน่วยงานอ่านได้ (ไม่มีข้อมูลส่วนบุคคล) · ผอ./ผู้อนุมัติสำรอง สร้าง/ยกเลิก
drop policy if exists ot_orders_read on public.ot_orders;
create policy ot_orders_read on public.ot_orders for select to authenticated using (organization_id = app.current_org_id());
drop policy if exists ot_orders_ins on public.ot_orders;
create policy ot_orders_ins on public.ot_orders for insert to authenticated with check (organization_id = app.current_org_id() and ot.can_manage());
drop policy if exists ot_orders_cancel on public.ot_orders;
create policy ot_orders_cancel on public.ot_orders for update to authenticated
  using (organization_id = app.current_org_id() and ot.can_manage() and status = 'ACTIVE')
  with check (organization_id = app.current_org_id() and status = 'CANCELLED');

drop policy if exists ot_slots_read on public.ot_slots;
create policy ot_slots_read on public.ot_slots for select to authenticated using (organization_id = app.current_org_id());
drop policy if exists ot_slots_ins on public.ot_slots;
create policy ot_slots_ins on public.ot_slots for insert to authenticated with check (organization_id = app.current_org_id() and ot.can_manage());
drop policy if exists ot_slots_del on public.ot_slots;       -- ลบได้เฉพาะช่วงที่ยังไม่มีใครลงเวลา (FK ป้องกัน)
create policy ot_slots_del on public.ot_slots for delete to authenticated using (organization_id = app.current_org_id() and ot.can_manage());

-- รายชื่อ: เห็นของตนเอง หรือผู้มีหน้าที่ดูภาพรวม
drop policy if exists ot_members_read on public.ot_members;
create policy ot_members_read on public.ot_members for select to authenticated
  using ((user_id = auth.uid() and app.current_org_id() is not null) or (organization_id = app.current_org_id() and ot.can_view_org()));
drop policy if exists ot_members_ins on public.ot_members;
create policy ot_members_ins on public.ot_members for insert to authenticated with check (organization_id = app.current_org_id() and ot.can_manage());
drop policy if exists ot_members_del on public.ot_members;
create policy ot_members_del on public.ot_members for delete to authenticated using (organization_id = app.current_org_id() and ot.can_manage());

-- ลงเวลา: ของตนเองเท่านั้น · อ่านของตนเอง หรือผู้มีหน้าที่ดูภาพรวม
drop policy if exists ot_events_read on public.ot_events;
create policy ot_events_read on public.ot_events for select to authenticated
  using ((user_id = auth.uid() and app.current_org_id() is not null) or (organization_id = app.current_org_id() and ot.can_view_org()));
drop policy if exists ot_events_ins on public.ot_events;
create policy ot_events_ins on public.ot_events for insert to authenticated
  with check (organization_id = app.current_org_id() and user_id = auth.uid());

-- รับรอง: ผู้มีอำนาจ (ผอ./ผู้อนุมัติสำรอง) ของผู้อื่นในหน่วยงานเดียวกัน · ผู้รับรองต้องเป็นตนเอง
drop policy if exists ot_reviews_read on public.ot_reviews;
create policy ot_reviews_read on public.ot_reviews for select to authenticated
  using ((user_id = auth.uid() and app.current_org_id() is not null) or (organization_id = app.current_org_id() and ot.can_view_org()));
drop policy if exists ot_reviews_ins on public.ot_reviews;
create policy ot_reviews_ins on public.ot_reviews for insert to authenticated
  with check (organization_id = app.current_org_id() and ot.can_certify(user_id) and reviewed_by = auth.uid());

-- Triggers (ชื่อเรียงตามลำดับที่ต้องทำงาน: ตรวจเงื่อนไขก่อน แล้วจึงใช้บัตรผ่านอุปกรณ์)
drop trigger if exists ot_settings_stamp on public.ot_settings;
create trigger ot_settings_stamp before insert or update on public.ot_settings for each row execute function ot.stamp_settings();
drop trigger if exists ot_orders_stamp on public.ot_orders;
create trigger ot_orders_stamp before insert or update on public.ot_orders for each row execute function ot.stamp_order();
drop trigger if exists ot_slots_stamp on public.ot_slots;
create trigger ot_slots_stamp before insert on public.ot_slots for each row execute function ot.stamp_slot();
drop trigger if exists ot_members_stamp on public.ot_members;
create trigger ot_members_stamp before insert or delete on public.ot_members for each row execute function ot.stamp_member();
drop trigger if exists ot_events_a_validate on public.ot_events;
create trigger ot_events_a_validate before insert on public.ot_events for each row execute function ot.validate_event();
drop trigger if exists ot_events_b_device_pass on public.ot_events;
create trigger ot_events_b_device_pass before insert on public.ot_events for each row execute function ot.require_device_pass();
drop trigger if exists ot_events_audit on public.ot_events;
create trigger ot_events_audit after insert on public.ot_events for each row execute function ot.audit_event();
drop trigger if exists ot_reviews_stamp on public.ot_reviews;
create trigger ot_reviews_stamp before insert on public.ot_reviews for each row execute function ot.stamp_review();
-- กันการแก้/ลบรายการลงเวลาและการรับรอง แม้ผ่านช่องทางอื่น (ยกเว้นผู้ดูแลฐานข้อมูล)
drop trigger if exists ot_events_immutable on public.ot_events;
create trigger ot_events_immutable before update or delete on public.ot_events for each row execute function app.block_mutation();
drop trigger if exists ot_reviews_immutable on public.ot_reviews;
create trigger ot_reviews_immutable before update or delete on public.ot_reviews for each row execute function app.block_mutation();

-- ---------------------------------------------------------------------
-- มุมมองสำหรับหน้าจอ/รายงาน (security_invoker → RLS ของตารางต้นทางมีผล)
-- ---------------------------------------------------------------------
create or replace view public.ot_records with (security_invoker = on) as
select st.organization_id, s.order_id, o.title as order_title, o.order_ref, o.status as order_status,
       s.id as slot_id, s.work_date, s.start_at as slot_start, s.end_at as slot_end,
       st.user_id, p.employee_code, p.first_name, p.last_name,
       st.server_timestamp as start_at, en.server_timestamp as end_at,
       st.work_detail as start_note, en.work_detail,
       st.location_status as start_location_status, en.location_status as end_location_status,
       array(select distinct f from unnest(st.flags || coalesce(en.flags, '{}')) f order by f) as flags,
       case when en.id is null then 'OPEN' else coalesce(rv.decision, 'SUBMITTED') end as status,
       rv.decision, rv.note as review_note, rv.reviewed_by, rv.reviewed_at,
       floor(extract(epoch from (en.server_timestamp - st.server_timestamp)) / 60)::integer as actual_minutes,
       floor(greatest(extract(epoch from (least(en.server_timestamp, s.end_at) - greatest(st.server_timestamp, s.start_at))), 0) / 60)::integer as within_minutes
  from public.ot_events st
  join public.ot_slots s on s.id = st.slot_id
  join public.ot_orders o on o.id = s.order_id
  left join public.profiles p on p.id = st.user_id
  left join public.ot_events en on en.slot_id = st.slot_id and en.user_id = st.user_id and en.event_type = 'END'
  left join lateral (select r.decision, r.note, r.reviewed_by, r.reviewed_at from public.ot_reviews r
                      where r.slot_id = st.slot_id and r.user_id = st.user_id
                      order by r.reviewed_at desc, r.id desc limit 1) rv on true
 where st.event_type = 'START';

create or replace view public.ot_record_days with (security_invoker = on) as
select r.organization_id, r.order_id, r.slot_id, r.user_id, r.status, d.day, d.day_kind,
       d.actual_minutes, d.within_minutes, d.official_minutes, d.candidate_minutes
  from public.ot_records r
  cross join lateral ot.day_pieces(r.organization_id, r.slot_start, r.slot_end, r.start_at, r.end_at) d;

-- รวมรายวันต่อบุคลากร: เวลาที่อาจใช้ประกอบการเบิก = รวมเฉพาะรายการที่ "รับรองแล้ว" → เพดานต่อวัน (ถ้ากำหนด) → ตัดเศษชั่วโมง (ถ้ากำหนด)
create or replace view public.ot_daily_totals with (security_invoker = on) as
with t as (
  select d.organization_id, d.user_id, d.day, d.day_kind, count(*)::integer as sessions,
         sum(d.actual_minutes)::integer as actual_minutes, sum(d.within_minutes)::integer as within_minutes,
         sum(d.official_minutes)::integer as official_minutes,
         coalesce(sum(d.candidate_minutes) filter (where d.status = 'CERTIFIED'), 0)::integer as certified_candidate_minutes,
         count(*) filter (where d.status in ('OPEN', 'SUBMITTED'))::integer as pending_sessions
    from public.ot_record_days d
   group by d.organization_id, d.user_id, d.day, d.day_kind)
select t.*,
       case when t.day_kind = 'WORKDAY' then s.cap_workday_minutes else s.cap_holiday_minutes end as cap_minutes,
       (case when coalesce(s.round_down_hour, false) then 60 * floor(c.capped / 60.0) else c.capped end)::integer as claimable_minutes
  from t
  left join public.ot_settings s on s.organization_id = t.organization_id
  cross join lateral (select least(t.certified_candidate_minutes,
                                   coalesce(case when t.day_kind = 'WORKDAY' then s.cap_workday_minutes else s.cap_holiday_minutes end, 1440)) as capped) c;

revoke all on public.ot_records, public.ot_record_days, public.ot_daily_totals from anon, authenticated;
grant select on public.ot_records, public.ot_record_days, public.ot_daily_totals to authenticated;

comment on table public.ot_events is 'รายการลงเวลาปฏิบัติงานนอกเวลาราชการ (append-only) — ห้าม UPDATE/DELETE';
comment on view public.ot_daily_totals is
  'claimable_minutes = เวลาที่อาจใช้ประกอบการเบิก (รับรองแล้ว · ตัดเวลาราชการ · เพดาน/ตัดเศษตามค่าตั้ง) — ไม่ใช่การคำนวณสิทธิ์รับเงิน ผู้มีหน้าที่ต้องตรวจตามระเบียบที่ใช้บังคับ';

commit;

select 'ติดตั้งสำเร็จ — รันชุด 043-3 ต่อ' as "ผล",
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('ot_settings', 'ot_orders', 'ot_slots', 'ot_members', 'ot_events', 'ot_reviews') and c.relkind = 'r') as "ตาราง_ot",
  (select count(*) from public.ot_settings where enabled) as "เปิดใช้_ot";

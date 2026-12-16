-- =====================================================================
-- PK Smart Attendance — คำสั่ง 040/2569 — ชุด 040-2: ติดตั้ง (ทำหลังชุด 040-1 ผ่านทุกแถว)
-- วิธีใช้: SQL Editor → New query → วางทั้งไฟล์ → Run
-- ทำงานใน transaction เดียว: ถ้ามี Error ใด ๆ จะไม่มีการเปลี่ยนแปลงเลย
-- สิ่งที่ติดตั้ง: ตารางใหม่ 2 ตาราง (ไม่มีคอลัมน์พิกัด) + RLS + Trigger 8 ตัว + ฟังก์ชันใน schema gps_guard 7 ตัว
-- ไม่แก้/ไม่ลบข้อมูลการลงเวลาเดิม · ไม่แก้ฟังก์ชันเดิม · ไม่เพิ่มฟังก์ชันใน public/app
-- ผลที่ต้องได้: แถวเดียว "ติดตั้งสำเร็จ — รันชุด 040-3 ต่อ"
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-040-ops.py — ห้ามแก้ด้วยมือ
-- =====================================================================

begin;

do $$
begin
  if to_regclass('backup_040._meta') is null then
    raise exception 'STOP: ยังไม่มีสำเนา backup_040 — ต้องรันชุด 040-1 ให้ผ่านก่อน (ไม่มีการเปลี่ยนแปลงใด ๆ)';
  end if;
end $$;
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

-- ===== migration supabase/migrations/20261217000100_gps_fallback.sql (คัดลอกทั้งไฟล์ ไม่แก้ไข) =====
-- =====================================================================
-- คำสั่ง 040/2569 — ลงเวลาสำรองกรณีอ่านพิกัด GPS ไม่ได้
--
-- หลักการ
--  * ใช้กระบวนการคำขอแก้ไขเดิม (submit_correction_request / decide_correction_request) และ Audit Log เดิมเป็นแกน
--  * ไม่มีพิกัดใดในคำขอสำรองหรือบันทึกเหตุขัดข้อง (ไม่มีคอลัมน์พิกัด) — ห้ามสร้างพิกัดเทียม
--  * เวลาแยก 3 ค่า (Q1): เวลารับแจ้งเหตุ (failure_reported_at) · เวลารับคำขอ (submitted_at) · เวลาปฏิบัติราชการที่ได้รับการรับรอง (certified_time)
--    ทั้งหมดเป็นเวลา Server · เวลารับรองต้องให้ผู้อนุมัติ "เลือกเอง" ก่อนอนุมัติ ไม่มีค่าเริ่มต้น
--  * ห้ามอนุมัติอัตโนมัติ · ผู้ยื่นอนุมัติ/รับรองของตนเองไม่ได้ (app.can_approve_for เดิม)
--  * กันส่งซ้ำ (idempotency key) · จำกัดความถี่ · ธงให้ผู้อนุมัติพิจารณา (ไม่ปฏิเสธอัตโนมัติ)
--  * ไม่แก้ฟังก์ชันชุด v1.0.1 · ฟังก์ชันใหม่อยู่ใน schema gps_guard (ไม่เปิดผ่าน API) · ไม่ให้สิทธิ์ anon
-- =====================================================================

create schema if not exists gps_guard;
revoke all on schema gps_guard from public;

-- ---------------------------------------------------------------------
-- 1) บันทึกเหตุขัดข้องของ GPS (ข้อ 1 — สถิติสาเหตุ และหลักฐานเวลารับแจ้งเหตุ)
-- ---------------------------------------------------------------------
create table if not exists public.gps_failure_reports (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id),
  user_id          uuid not null default auth.uid(),
  work_date        date not null,
  event_type       text not null check (event_type in ('CHECK_IN', 'CHECK_OUT')),
  error_code       text not null check (error_code in ('PERMISSION_DENIED', 'TIMEOUT', 'POSITION_UNAVAILABLE', 'ACCURACY_TOO_LOW', 'STALE', 'UNSUPPORTED', 'INSECURE_CONTEXT')),
  attempts         integer check (attempts between 0 and 10),
  best_accuracy_m  numeric(10, 1) check (best_accuracy_m >= 0 and best_accuracy_m < 1000000),   -- ตัวเลขความแม่นยำเท่านั้น ไม่มีพิกัด
  platform         text check (platform in ('ANDROID_CHROME', 'SAMSUNG_INTERNET', 'IOS', 'DESKTOP', 'OTHER')),
  is_pwa           boolean,
  permission_state text check (permission_state in ('granted', 'denied', 'prompt', 'unknown')),
  reported_at      timestamptz not null default clock_timestamp(),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id)
);
create index if not exists gps_failure_reports_user_idx on public.gps_failure_reports(user_id, work_date, event_type, reported_at);
create index if not exists gps_failure_reports_org_idx on public.gps_failure_reports(organization_id, work_date);

-- ---------------------------------------------------------------------
-- 2) คำขอลงเวลาสำรอง (ผูก 1:1 กับ correction_requests ประเภท GPS_UNAVAILABLE)
-- ---------------------------------------------------------------------
create table if not exists public.gps_fallback_requests (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id),
  user_id               uuid not null default auth.uid(),
  work_date             date not null,
  event_type            text not null check (event_type in ('CHECK_IN', 'CHECK_OUT')),
  error_code            text not null check (error_code in ('PERMISSION_DENIED', 'TIMEOUT', 'POSITION_UNAVAILABLE', 'ACCURACY_TOO_LOW', 'STALE', 'UNSUPPORTED', 'INSECURE_CONTEXT')),
  attempts              integer check (attempts between 0 and 10),
  best_accuracy_m       numeric(10, 1) check (best_accuracy_m >= 0 and best_accuracy_m < 1000000),
  platform              text check (platform in ('ANDROID_CHROME', 'SAMSUNG_INTERNET', 'IOS', 'DESKTOP', 'OTHER')),
  is_pwa                boolean,
  permission_state      text check (permission_state in ('granted', 'denied', 'prompt', 'unknown')),
  work_type             public.work_type not null default 'OFFICE',
  work_detail           text check (length(work_detail) <= 500),
  reason                text not null check (length(reason) between 10 and 1000),
  evidence_note         text check (length(evidence_note) <= 500),
  idempotency_key       text not null check (length(idempotency_key) between 8 and 100),
  -- เวลา Server 3 ค่า (Q1)
  failure_reported_at   timestamptz,                 -- เวลารับแจ้งเหตุครั้งแรก (ภายใน 30 นาทีก่อนยื่น) · null = ไม่มีบันทึก
  submitted_at          timestamptz not null,        -- เวลารับคำขอ
  certified_basis       text check (certified_basis in ('REPORTED', 'SUBMITTED')),
  certified_time        timestamptz,                 -- เวลาปฏิบัติราชการที่ผู้อนุมัติรับรอง
  certified_by          uuid references public.profiles(id),
  certified_at          timestamptz,
  certified_reason      text check (length(btrim(certified_reason)) between 10 and 500),   -- เหตุผลของผู้รับรอง (บังคับ)
  certified_evidence    text check (length(btrim(certified_evidence)) between 5 and 500),  -- หลักฐานที่ผู้รับรองใช้ตรวจสอบ (บังคับ)
  review_flags          text[] not null default '{}',
  device_verified       boolean,                     -- null = ระบบผูกอุปกรณ์ปิดอยู่
  correction_request_id uuid not null unique references public.correction_requests(id),
  unique (user_id, idempotency_key),
  check ((certified_basis is null) = (certified_time is null) and (certified_time is null) = (certified_by is null)
         and (certified_time is null) = (certified_reason is null) and (certified_time is null) = (certified_evidence is null)),
  check (certified_by is null or certified_by <> user_id),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id)
);
create index if not exists gps_fallback_requests_org_idx on public.gps_fallback_requests(organization_id, work_date);
create index if not exists gps_fallback_requests_user_idx on public.gps_fallback_requests(user_id, submitted_at);

-- ---------------------------------------------------------------------
-- 3) สิทธิ์ขั้นต่ำ + RLS (anon ไม่มีสิทธิ์ใด · ไม่มี DELETE)
-- ---------------------------------------------------------------------
alter table public.gps_failure_reports enable row level security;
alter table public.gps_fallback_requests enable row level security;
revoke all on public.gps_failure_reports, public.gps_fallback_requests from public, anon, authenticated;
grant select on public.gps_failure_reports, public.gps_fallback_requests to authenticated;
grant insert (organization_id, event_type, error_code, attempts, best_accuracy_m, platform, is_pwa, permission_state)
  on public.gps_failure_reports to authenticated;
grant insert (organization_id, event_type, error_code, attempts, best_accuracy_m, platform, is_pwa, permission_state,
              work_type, work_detail, reason, evidence_note, idempotency_key)
  on public.gps_fallback_requests to authenticated;
grant update (certified_basis, certified_reason, certified_evidence) on public.gps_fallback_requests to authenticated;

drop policy if exists gps_fail_read on public.gps_failure_reports;
create policy gps_fail_read on public.gps_failure_reports for select to authenticated
  using ((user_id = auth.uid() and app.current_org_id() is not null)
         or (organization_id = app.current_org_id() and (app.is_staff_viewer() or app.can_approve_for(user_id))));
drop policy if exists gps_fail_ins on public.gps_failure_reports;
create policy gps_fail_ins on public.gps_failure_reports for insert to authenticated
  with check (organization_id = app.current_org_id() and user_id = auth.uid());

drop policy if exists gps_fb_read on public.gps_fallback_requests;
create policy gps_fb_read on public.gps_fallback_requests for select to authenticated
  using ((user_id = auth.uid() and app.current_org_id() is not null)
         or (organization_id = app.current_org_id() and (app.is_staff_viewer() or app.can_approve_for(user_id))));
drop policy if exists gps_fb_ins on public.gps_fallback_requests;
create policy gps_fb_ins on public.gps_fallback_requests for insert to authenticated
  with check (organization_id = app.current_org_id() and user_id = auth.uid());
-- รับรองเวลา: เฉพาะผู้มีสิทธิ์อนุมัติของผู้ยื่น (ไม่ใช่ตนเอง) — ตรวจซ้ำใน trigger
drop policy if exists gps_fb_certify on public.gps_fallback_requests;
create policy gps_fb_certify on public.gps_fallback_requests for update to authenticated
  using (organization_id = app.current_org_id() and user_id <> auth.uid() and app.can_approve_for(user_id))
  with check (organization_id = app.current_org_id() and user_id <> auth.uid());

-- ---------------------------------------------------------------------
-- 4) ตรวจ/เติมค่าฝั่ง Server — บันทึกเหตุขัดข้อง
-- ---------------------------------------------------------------------
create or replace function gps_guard.before_failure_report() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_tz text; v_now timestamptz := app.server_now();
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception 'GPS_NOT_AUTHORIZED: ต้องเข้าสู่ระบบ' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'ACTIVE') then
    raise exception 'GPS_ACCOUNT_INACTIVE: บัญชีไม่อยู่ในสถานะใช้งาน' using errcode = '42501';
  end if;
  if (select count(*) from public.gps_failure_reports r where r.user_id = new.user_id and r.reported_at > v_now - interval '1 hour') >= 20 then
    raise exception 'GPS_RATE_LIMITED: บันทึกเหตุขัดข้องถี่เกินไป กรุณารอสักครู่' using errcode = 'P0001';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = new.organization_id;
  new.reported_at := v_now;                                  -- เวลา Server เท่านั้น
  new.work_date := (v_now at time zone coalesce(v_tz, 'Asia/Bangkok'))::date;
  return new;
end $$;

drop trigger if exists gps_failure_reports_guard on public.gps_failure_reports;
create trigger gps_failure_reports_guard before insert on public.gps_failure_reports
  for each row execute function gps_guard.before_failure_report();

-- ---------------------------------------------------------------------
-- 5) ยื่นคำขอสำรอง → สร้างคำขอแก้ไขด้วยฟังก์ชันเดิม (ตรวจเหตุผล ลำดับเวลา คำขอซ้ำ + audit CORRECTION_SUBMITTED)
-- ---------------------------------------------------------------------
create or replace function gps_guard.before_fallback_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_now   timestamptz := app.server_now();
  v_tz    text;
  v_mode  text;
  v_res   jsonb;
  v_flags text[] := '{}';
  v_pass  uuid;
  v_eff   public.attendance_events;
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception 'GPS_NOT_AUTHORIZED: ต้องเข้าสู่ระบบ' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'ACTIVE') then
    raise exception 'GPS_ACCOUNT_INACTIVE: บัญชีไม่อยู่ในสถานะใช้งาน' using errcode = '42501';
  end if;
  -- ส่งซ้ำด้วยคีย์เดิม (เน็ตขาดระหว่างส่ง) → แจ้งให้ผู้ใช้ดึงคำขอเดิม ไม่สร้างใหม่
  if exists (select 1 from public.gps_fallback_requests r where r.user_id = new.user_id and r.idempotency_key = new.idempotency_key) then
    raise exception 'GPS_FALLBACK_REPLAY: คำขอนี้ส่งถึงระบบแล้ว' using errcode = 'P0001';
  end if;
  -- จำกัดความถี่ (ข้อ 4): ไม่เกิน 4 คำขอใน 24 ชั่วโมง
  if (select count(*) from public.gps_fallback_requests r where r.user_id = new.user_id and r.submitted_at > v_now - interval '24 hours') >= 4 then
    raise exception 'GPS_RATE_LIMITED: ยื่นคำขอลงเวลาสำรองถี่เกินไป กรุณาติดต่อผู้บังคับบัญชา' using errcode = 'P0001';
  end if;
  if new.work_type = 'LEAVE' then
    raise exception 'GPS_INVALID_WORK_TYPE: การลาไม่ใช้ช่องทางนี้' using errcode = 'P0001';
  end if;

  select o.timezone into v_tz from public.organizations o where o.id = new.organization_id;
  new.submitted_at := v_now;                                                   -- เวลารับคำขอ (Server)
  new.work_date := (v_now at time zone coalesce(v_tz, 'Asia/Bangkok'))::date;

  -- ห้ามใช้ทางสำรองแทนรายการที่บันทึกด้วย GPS สำเร็จแล้ว
  v_eff := app.effective_event(new.user_id, new.work_date, new.event_type::public.attendance_event_type);
  if v_eff.id is not null then
    raise exception 'GPS_ALREADY_RECORDED: มีการลงเวลารายการนี้แล้ว ไม่ต้องยื่นคำขอสำรอง' using errcode = 'P0001';
  end if;

  -- เวลารับแจ้งเหตุครั้งแรก (Server) ภายใน 30 นาทีก่อนยื่น ประเภทเดียวกัน
  select min(r.reported_at) into new.failure_reported_at from public.gps_failure_reports r
   where r.user_id = new.user_id and r.event_type = new.event_type and r.work_date = new.work_date
     and r.reported_at between v_now - interval '30 minutes' and v_now;
  if new.failure_reported_at is null then v_flags := v_flags || 'NO_PRIOR_GPS_FAILURE'::text; end if;
  if (select count(*) from public.gps_fallback_requests r where r.user_id = new.user_id and r.submitted_at > v_now - interval '30 days') >= 2 then
    v_flags := v_flags || 'GPS_FALLBACK_FREQUENT'::text;                       -- ครั้งที่ 3 ขึ้นไปใน 30 วัน (Q4)
  end if;

  -- ระบบผูกอุปกรณ์: ใช้บัตรผ่านที่ยังไม่หมดอายุถ้ามี (ไม่ปิดกั้นคำขอ เพราะต้องผ่านผู้อนุมัติอยู่แล้ว)
  select s.mode into v_mode from public.device_binding_settings s where s.organization_id = new.organization_id;
  if coalesce(v_mode, 'OFF') <> 'OFF' then
    update public.device_passes p set used_at = now()
     where p.id = (select q.id from public.device_passes q
                    where q.user_id = new.user_id and q.event_type = new.event_type and q.used_at is null and q.expires_at > now()
                    order by q.issued_at limit 1 for update skip locked)
    returning p.id into v_pass;
    new.device_verified := v_pass is not null;
    if v_pass is null then v_flags := v_flags || 'DEVICE_NOT_VERIFIED'::text; end if;
  else
    new.device_verified := null;
  end if;

  -- คำขอแก้ไขเดิม: requested_time = เวลารับคำขอไว้ชั่วคราว (ต้องรับรองก่อนอนุมัติ)
  v_res := public.submit_correction_request(new.work_date, 'GPS_UNAVAILABLE', new.event_type, v_now, new.work_type::text,
             new.work_detail, new.reason, new.evidence_note, null);
  if not coalesce((v_res ->> 'ok')::boolean, false) then
    raise exception 'GPS_%: %', coalesce(v_res ->> 'code', 'REJECTED'), coalesce(v_res ->> 'message', 'ยื่นคำขอไม่สำเร็จ') using errcode = 'P0001';
  end if;
  new.correction_request_id := (v_res ->> 'id')::uuid;
  new.review_flags := v_flags;
  new.certified_basis := null; new.certified_time := null; new.certified_by := null; new.certified_at := null;
  new.certified_reason := null; new.certified_evidence := null;
  -- ให้ผู้อนุมัติเห็นธงในหน้าคำขอเดิมด้วย
  update public.correction_requests c set review_flags = c.review_flags || v_flags || array['GPS_' || new.error_code]
   where c.id = new.correction_request_id;
  return new;
end $$;

create or replace function gps_guard.after_fallback_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.audit(new.organization_id, 'GPS_FALLBACK_SUBMITTED', 'gps_fallback_requests', new.id::text,
    jsonb_build_object('correction_request_id', new.correction_request_id, 'event_type', new.event_type, 'error_code', new.error_code,
                       'failure_reported_at', new.failure_reported_at, 'submitted_at', new.submitted_at, 'flags', new.review_flags,
                       'device_verified', new.device_verified));
  perform app.recompute_daily_summary(new.user_id, new.work_date);             -- สถานะรายวัน "รอพิจารณา"
  return null;
end $$;

drop trigger if exists gps_fallback_requests_guard on public.gps_fallback_requests;
create trigger gps_fallback_requests_guard before insert on public.gps_fallback_requests
  for each row execute function gps_guard.before_fallback_insert();
drop trigger if exists gps_fallback_requests_after on public.gps_fallback_requests;
create trigger gps_fallback_requests_after after insert on public.gps_fallback_requests
  for each row execute function gps_guard.after_fallback_insert();

-- ---------------------------------------------------------------------
-- 6) รับรองเวลาปฏิบัติราชการ (ผู้อนุมัติเลือกเอง: เวลารับแจ้งเหตุ หรือ เวลารับคำขอ)
-- ---------------------------------------------------------------------
create or replace function gps_guard.before_fallback_certify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_c public.correction_requests; v_time timestamptz;
begin
  -- ค่าที่ Server กำหนดเปลี่ยนไม่ได้ (นอกจาก certified_basis ซึ่งเป็นคอลัมน์เดียวที่ให้สิทธิ์ UPDATE)
  if not app.can_approve_for(old.user_id) or old.user_id = auth.uid() then
    raise exception 'GPS_NOT_AUTHORIZED: ไม่มีสิทธิ์รับรองคำขอนี้' using errcode = '42501';
  end if;
  select * into v_c from public.correction_requests where id = old.correction_request_id for update;
  if v_c.status is distinct from 'PENDING' then
    raise exception 'GPS_NOT_PENDING: คำขอนี้พิจารณาแล้ว' using errcode = 'P0001';
  end if;
  if new.certified_basis is null then
    raise exception 'GPS_CERTIFY_REQUIRED: กรุณาเลือกเวลาที่รับรอง' using errcode = 'P0001';
  end if;
  -- การรับรองต้องมีเหตุผลและหลักฐานประกอบเสมอ (ผลตรวจรับรอบ PR #31 ข้อ 2)
  new.certified_reason := nullif(btrim(new.certified_reason), '');
  new.certified_evidence := nullif(btrim(new.certified_evidence), '');
  if new.certified_reason is null or length(new.certified_reason) < 10 then
    raise exception 'GPS_CERTIFY_REASON_REQUIRED: กรุณาระบุเหตุผลการรับรองอย่างน้อย 10 ตัวอักษร' using errcode = 'P0001';
  end if;
  if new.certified_evidence is null or length(new.certified_evidence) < 5 then
    raise exception 'GPS_CERTIFY_EVIDENCE_REQUIRED: กรุณาระบุหลักฐานที่ใช้ตรวจสอบ (เช่น ผู้ยืนยัน/เอกสาร/สมุดลงเวลา)' using errcode = 'P0001';
  end if;
  v_time := case new.certified_basis when 'REPORTED' then old.failure_reported_at else old.submitted_at end;
  if v_time is null then
    raise exception 'GPS_NO_REPORTED_TIME: คำขอนี้ไม่มีบันทึกเวลารับแจ้งเหตุ เลือกได้เฉพาะเวลารับคำขอ' using errcode = 'P0001';
  end if;
  new.certified_time := v_time;
  new.certified_by := auth.uid();
  new.certified_at := app.server_now();
  update public.correction_requests set requested_time = v_time where id = old.correction_request_id;
  perform app.audit(old.organization_id, 'GPS_FALLBACK_CERTIFIED', 'gps_fallback_requests', old.id::text,
    jsonb_build_object('basis', new.certified_basis, 'certified_time', v_time, 'reason', new.certified_reason, 'evidence', new.certified_evidence,
                       'failure_reported_at', old.failure_reported_at, 'submitted_at', old.submitted_at));
  return new;
end $$;

drop trigger if exists gps_fallback_requests_certify on public.gps_fallback_requests;
create trigger gps_fallback_requests_certify before update on public.gps_fallback_requests
  for each row execute function gps_guard.before_fallback_certify();

-- ห้ามอนุมัติคำขอสำรองที่ยังไม่รับรองเวลา (ผ่าน decide_correction_request เดิม)
create or replace function gps_guard.correction_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'APPROVED' and old.status = 'PENDING'
     and exists (select 1 from public.gps_fallback_requests g where g.correction_request_id = new.id and g.certified_time is null) then
    raise exception 'GPS_NOT_CERTIFIED: ต้องเลือกเวลาปฏิบัติราชการที่รับรองก่อนอนุมัติคำขอลงเวลาสำรอง' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists correction_requests_gps_guard on public.correction_requests;
create trigger correction_requests_gps_guard before update on public.correction_requests
  for each row execute function gps_guard.correction_guard();

-- ยกเลิก/ไม่อนุมัติ → คำนวณสรุปรายวันใหม่ (ไม่ค้างสถานะรอพิจารณา)
create or replace function gps_guard.correction_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.request_type = 'GPS_UNAVAILABLE' then
    perform app.recompute_daily_summary(new.user_id, new.work_date);
  end if;
  return null;
end $$;

drop trigger if exists correction_requests_gps_after on public.correction_requests;
create trigger correction_requests_gps_after after update on public.correction_requests
  for each row execute function gps_guard.correction_after();

-- ---------------------------------------------------------------------
-- 7) สถานะรายวัน: ระหว่างคำขอสำรองรอพิจารณา → PENDING_REVIEW (แยกจากลงเวลาสำเร็จ)
-- ---------------------------------------------------------------------
create or replace function gps_guard.day_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- ทั้งวันที่ยังไม่มีรายการเลย และวันที่ลงเวลาเข้าแล้วแต่ขาออกรอพิจารณา (ไม่นับวันลา)
  -- ทำงานหลัง Trigger ของคำสั่ง 039 (ชื่อเรียงตามตัวอักษร) จึงแสดง "รอพิจารณา" แทน "รอตรวจสอบประเภทการปฏิบัติงาน"
  -- เพราะเหตุที่ค้างคือคำขอลงเวลาสำรอง · เทียบเป็นข้อความ ใช้ได้ทั้งก่อน/หลังติดตั้งคำสั่ง 039
  if new.attendance_status::text not in ('ON_LEAVE', 'PENDING_REVIEW')
     and exists (select 1 from public.correction_requests c
                  where c.user_id = new.user_id and c.work_date = new.work_date
                    and c.request_type = 'GPS_UNAVAILABLE' and c.status = 'PENDING') then
    new.attendance_status := 'PENDING_REVIEW';
    new.approval_status := 'PENDING';
  end if;
  return new;
end $$;

drop trigger if exists attendance_daily_summary_gps_fallback on public.attendance_daily_summary;
create trigger attendance_daily_summary_gps_fallback before insert or update on public.attendance_daily_summary
  for each row execute function gps_guard.day_status();

revoke all on all functions in schema gps_guard from public, anon, authenticated;

drop trigger if exists audit_gps_fallback_requests on public.gps_fallback_requests;
create trigger audit_gps_fallback_requests after update on public.gps_fallback_requests
  for each row execute function app.audit_row_change();

-- วิธีถอน (ต้องได้รับอนุมัติ): drop trigger ทั้ง 6 ตัวในไฟล์นี้ · ตารางเก็บไว้เป็นหลักฐาน (ไม่ลบข้อมูล)
-- ===== จบ migration =====

commit;

select 'ติดตั้งสำเร็จ — รันชุด 040-3 ต่อ' as "ผล",
       (select count(*) from pg_trigger where tgname in ('attendance_daily_summary_gps_fallback', 'audit_gps_fallback_requests', 'correction_requests_gps_after', 'correction_requests_gps_guard', 'gps_failure_reports_guard', 'gps_fallback_requests_after', 'gps_fallback_requests_certify', 'gps_fallback_requests_guard')) as "trigger_040",
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')) as "ฟังก์ชัน_public_app";

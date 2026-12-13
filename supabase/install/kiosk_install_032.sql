-- PK Smart Attendance · ติดตั้งจุดลงเวลาเครื่องกลาง (migration 20261214000100) · คำสั่ง 032/2569
-- สร้างโดย scripts/build-kiosk-install.py · รันใน Supabase SQL Editor ครั้งเดียว (รันซ้ำได้ ไม่เสียหาย)
-- ธุรกรรมเดียว (REPEATABLE READ): ตรวจก่อน → ติดตั้ง → ยืนยันว่าการติดตั้ง "ไม่ได้แก้" ข้อมูลเดิม 11 ตารางแม้แต่แถวเดียว → ตรวจสิทธิ์ · ไม่ผ่าน = ย้อนกลับทั้งหมดอัตโนมัติ
--   * REPEATABLE READ: ค่าแฮชก่อน/หลังอ่านจาก snapshot เดียวกัน → วัดเฉพาะผลของสคริปต์นี้ · ผู้ใช้ที่ลงเวลา/แก้ข้อมูลพร้อมกันไม่ทำให้ยกเลิกผิด และข้อมูลของเขาไม่หาย (สคริปต์ไม่เขียนตารางเหล่านั้น)
--   * lock_timeout 5 วินาที: ถ้ามีธุรกรรมอื่นถือล็อกตารางอุปกรณ์นาน สคริปต์ยกเลิกเอง (ไม่ทำให้ผู้ใช้รอคิวยาว) → รันใหม่ภายหลัง
-- หาก Supabase ถาม "Potential issues" ให้เลือก Run and enable RLS
begin;
set transaction isolation level repeatable read;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
do $$ begin
  if to_regclass('public.device_passes') is null or to_regnamespace('device_guard') is null then
    raise exception 'PRECHECK: ยังไม่ได้ติดตั้งระบบผูกเครื่อง (คำสั่ง 029) — หยุด';
  end if;
end $$;
create temp table _kiosk_cols on commit drop as select * from (values
  ('attendance_events', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'attendance_events')),
  ('attendance_daily_summary', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'attendance_daily_summary')),
  ('attendance_attempts', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'attendance_attempts')),
  ('correction_requests', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'correction_requests')),
  ('approval_records', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'approval_records')),
  ('leave_records', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'leave_records')),
  ('leave_requests', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'leave_requests')),
  ('user_devices', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'user_devices')),
  ('device_passes', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'device_passes')),
  ('device_binding_settings', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'device_binding_settings')),
  ('profiles', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = 'profiles'))
) v(t, cols);
create temp table _kiosk_before (t text, cols text[], n bigint, h text) on commit drop;
do $$
declare r record; n bigint; h text;
begin
  for r in select * from _kiosk_cols loop
    execute format('select count(*), coalesce(md5(string_agg(j::text, ''|'' order by j::text)), '''') from (select (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(x)) e where e.key = any(%L)) j from public.%I x) r', r.cols, r.t) into n, h;
    insert into _kiosk_before values (r.t, r.cols, n, h);
  end loop;
end $$;
create table if not exists public.kiosk_devices (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations(id),
  device_key_id     text not null unique,            -- base64url(SHA-256(SPKI)) · ห้ามซ้ำกับโทรศัพท์บุคลากร (ตรวจที่ Edge Function)
  device_public_key text not null,
  label             text not null check (length(label) between 1 and 80),
  status            text not null default 'ACTIVE' check (status in ('ACTIVE', 'REVOKED')),
  registered_by     uuid not null references public.profiles(id),
  registered_at     timestamptz not null default now(),
  revoked_by        uuid references public.profiles(id),
  revoked_at        timestamptz,
  last_used_at      timestamptz,
  constraint kiosk_devices_revoked_check check ((status = 'REVOKED') = (revoked_at is not null))
);
create index if not exists kiosk_devices_org_idx on public.kiosk_devices(organization_id, status);
create table if not exists public.kiosk_pins (
  user_id         uuid primary key references public.profiles(id),
  organization_id uuid not null references public.organizations(id),
  pin_hash        text not null check (pin_hash ~ '^pbkdf2-sha256\$[0-9]+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$'),
  failed_count    integer not null default 0 check (failed_count >= 0),
  lock_count      integer not null default 0 check (lock_count >= 0),   -- จำนวนครั้งที่ถูกล็อกติดกัน · ครบ 3 → ล็อกจนกว่าผู้อนุมัติปลด
  locked_until    timestamptz,
  updated_at      timestamptz not null default now(),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id)
);
alter table public.kiosk_pins add column if not exists lock_count integer not null default 0 check (lock_count >= 0);
create table if not exists public.kiosk_settings (
  organization_id uuid primary key references public.organizations(id),
  mode            text not null default 'OFF' check (mode in ('OFF', 'PILOT', 'ALL')),
  pilot_user_ids  uuid[] not null default '{}' check (cardinality(pilot_user_ids) <= 20),
  updated_by      uuid references public.profiles(id),
  updated_at      timestamptz not null default now()
);
alter table public.device_challenges alter column user_id drop not null;
alter table public.device_challenges add column if not exists kiosk_id uuid references public.kiosk_devices(id);
alter table public.device_challenges drop constraint if exists device_challenges_purpose_check;
alter table public.device_challenges add constraint device_challenges_purpose_check check (purpose in ('REGISTER', 'CHECK', 'KIOSK_REGISTER', 'KIOSK'));
alter table public.device_challenges drop constraint if exists device_challenges_owner_check;
alter table public.device_challenges add constraint device_challenges_owner_check check ((purpose = 'KIOSK') = (kiosk_id is not null and user_id is null) and (purpose = 'KIOSK' or user_id is not null));
alter table public.device_passes alter column device_id drop not null;
alter table public.device_passes add column if not exists kiosk_id uuid references public.kiosk_devices(id);
alter table public.device_passes drop constraint if exists device_passes_source_check;
alter table public.device_passes add constraint device_passes_source_check check (num_nonnulls(device_id, kiosk_id) = 1);
alter table public.device_passes add column if not exists kiosk_challenge_id uuid unique references public.device_challenges(id);
alter table public.device_passes drop constraint if exists device_passes_kiosk_challenge_check;
alter table public.device_passes add constraint device_passes_kiosk_challenge_check check ((kiosk_id is null) = (kiosk_challenge_id is null));
alter table public.device_security_events add column if not exists kiosk_id uuid references public.kiosk_devices(id);
do $$
declare t text;
begin
  foreach t in array array['kiosk_devices', 'kiosk_pins', 'kiosk_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to service_role', t);
  end loop;
end $$;
grant delete on public.kiosk_pins to service_role;  -- บุคลากรลบ PIN ของตนเองได้ (ผ่าน Edge Function)
drop trigger if exists audit_kiosk_devices on public.kiosk_devices;
create trigger audit_kiosk_devices after insert or update or delete on public.kiosk_devices
  for each row execute function app.audit_row_change();
drop trigger if exists audit_kiosk_settings on public.kiosk_settings;
create trigger audit_kiosk_settings after insert or update or delete on public.kiosk_settings
  for each row execute function app.audit_row_change();
create or replace function device_guard.require_device_pass() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_mode text;
  v_pass uuid;
  v_kiosk_pass uuid := nullif(current_setting('pk.kiosk_pass', true), '')::uuid;
begin
  if new.source is distinct from 'DEVICE_GPS' then return new; end if;   -- คำขอแก้ไขที่อนุมัติแล้ว (CORRECTION) ไม่ต้องใช้บัตรผ่าน
  select s.mode into v_mode from public.device_binding_settings s where s.organization_id = new.organization_id;
  if coalesce(v_mode, 'OFF') = 'OFF' then return new; end if;
  update public.device_passes p set used_at = now(), event_id = new.id
   where p.id = (select q.id from public.device_passes q
                  where q.user_id = new.user_id and q.event_type = new.event_type::text
                    and q.used_at is null and q.expires_at > now()
                    and case when v_kiosk_pass is null then q.kiosk_id is null else q.id = v_kiosk_pass end
                  order by q.issued_at limit 1 for update skip locked)
  returning p.id into v_pass;
  if v_pass is not null then return new; end if;
  if v_mode = 'MONITOR' then
    insert into public.device_security_events(organization_id, user_id, event_type, result, reason)
    values (new.organization_id, new.user_id, 'NO_DEVICE_PASS', 'INFO', 'ลงเวลาโดยไม่ผ่านการตรวจอุปกรณ์ (โหมดเฝ้าระวัง ยังไม่ปฏิเสธ)');
    return new;
  end if;
  raise exception 'DEVICE_NOT_VERIFIED: ต้องยืนยันอุปกรณ์ที่ลงทะเบียนไว้ก่อนลงเวลา'
    using errcode = '42501', hint = 'ยืนยันตัวตนบนโทรศัพท์ที่ลงทะเบียน หรือยื่นคำขอลงเวลาด้วยเหตุจำเป็น';
end $$;
revoke all on function device_guard.require_device_pass() from public, anon, authenticated;
drop function if exists device_guard.kiosk_record(uuid, uuid, text, double precision, double precision, double precision, timestamptz, timestamptz, text);
create or replace function device_guard.kiosk_record(
  p_kiosk uuid, p_challenge uuid, p_user uuid, p_event_type text,
  p_latitude double precision, p_longitude double precision, p_accuracy double precision,
  p_position_timestamp timestamptz, p_client_time timestamptz, p_idempotency_key text
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  k public.kiosk_devices;
  u public.profiles;
  ks public.kiosk_settings;
  c public.device_challenges;
  v_pass uuid;
  v_event uuid;
  r jsonb;
begin
  select * into k from public.kiosk_devices where id = p_kiosk for no key update;
  if k.id is null or k.status <> 'ACTIVE' then
    return jsonb_build_object('ok', false, 'code', 'KIOSK_REVOKED', 'message', 'จุดลงเวลานี้ถูกระงับหรือไม่ได้ลงทะเบียน');
  end if;
  select * into u from public.profiles where id = p_user;
  if u.id is null or u.organization_id <> k.organization_id then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบบุคลากร');
  end if;
  if u.status is distinct from 'ACTIVE' then
    return jsonb_build_object('ok', false, 'code', 'ACCOUNT_INACTIVE', 'message', 'บัญชีไม่อยู่ในสถานะใช้งาน');
  end if;
  select * into ks from public.kiosk_settings where organization_id = k.organization_id;
  if coalesce(ks.mode, 'OFF') = 'OFF' then
    return jsonb_build_object('ok', false, 'code', 'KIOSK_DISABLED', 'message', 'ยังไม่เปิดใช้จุดลงเวลาเครื่องกลาง');
  end if;
  if ks.mode = 'PILOT' and not (p_user = any(ks.pilot_user_ids)) then
    return jsonb_build_object('ok', false, 'code', 'KIOSK_NOT_IN_PILOT', 'message', 'อยู่ระหว่างทดลองนำร่อง เฉพาะบุคลากรที่ได้รับเลือก');
  end if;
  if p_event_type is null or p_event_type not in ('CHECK_IN', 'CHECK_OUT') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ประเภทการลงเวลาไม่ถูกต้อง');
  end if;
  select * into c from public.device_challenges where id = p_challenge;
  if c.id is null or c.purpose <> 'KIOSK' or c.kiosk_id is distinct from p_kiosk or c.used_at is null or c.used_at < now() - interval '2 minutes' then
    return jsonb_build_object('ok', false, 'code', 'CHALLENGE_INVALID', 'message', 'คำขอไม่ผ่านการตรวจเครื่องกลาง หรือหมดอายุ');
  end if;
  begin
    insert into public.device_passes(user_id, kiosk_id, kiosk_challenge_id, event_type) values (p_user, p_kiosk, p_challenge, p_event_type) returning id into v_pass;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'code', 'CHALLENGE_REUSED', 'message', 'คำขอนี้ถูกใช้ไปแล้ว');
  end;
  perform set_config('pk.kiosk_pass', v_pass::text, true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  r := public.record_attendance(p_event_type, p_latitude, p_longitude, p_accuracy, p_position_timestamp, p_client_time,
                                'OFFICE', null, null, null, p_idempotency_key);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('pk.kiosk_pass', '', true);
  v_event := nullif(r -> 'event' ->> 'id', '')::uuid;
  if coalesce((r ->> 'ok')::boolean, false) and v_event is not null
     and not exists (select 1 from public.device_passes where event_id = v_event and id <> v_pass) then
    update public.device_passes set used_at = coalesce(used_at, now()), event_id = coalesce(event_id, v_event) where id = v_pass;
  else
    update public.device_passes set used_at = coalesce(used_at, now()) where id = v_pass;
  end if;
  update public.kiosk_devices set last_used_at = now() where id = p_kiosk;
  return r;
end $$;
revoke all on function device_guard.kiosk_record(uuid, uuid, uuid, text, double precision, double precision, double precision, timestamptz, timestamptz, text) from public, anon, authenticated;
grant usage on schema device_guard to service_role;
grant execute on function device_guard.kiosk_record(uuid, uuid, uuid, text, double precision, double precision, double precision, timestamptz, timestamptz, text) to service_role;
do $$
declare r record; n bigint; h text;
begin
  for r in select * from _kiosk_before loop
    execute format('select count(*), coalesce(md5(string_agg(j::text, ''|'' order by j::text)), '''') from (select (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(x)) e where e.key = any(%L)) j from public.%I x) r', r.cols, r.t) into n, h;
    if n <> r.n or h <> r.h then raise exception 'DATA_GUARD: ข้อมูลเดิมในตาราง % เปลี่ยน — ยกเลิกทั้งหมด', r.t; end if;
  end loop;
  if exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relname in ('kiosk_devices', 'kiosk_pins', 'kiosk_settings') and not c.relrowsecurity) then
    raise exception 'POSTCHECK: RLS ไม่ได้เปิด — ยกเลิกทั้งหมด';
  end if;
  if exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name in ('kiosk_devices', 'kiosk_pins', 'kiosk_settings') and grantee in ('anon', 'authenticated')) then
    raise exception 'POSTCHECK: anon/authenticated มีสิทธิ์ในตารางเครื่องกลาง — ยกเลิกทั้งหมด';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'device_guard'
             and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) then
    raise exception 'POSTCHECK: anon/authenticated เรียกฟังก์ชันใน device_guard ได้ — ยกเลิกทั้งหมด';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'device_guard'
             and has_function_privilege('service_role', p.oid, 'execute') and p.proname <> 'kiosk_record') then
    raise exception 'POSTCHECK: service_role เรียกฟังก์ชันอื่นใน device_guard ได้ — ยกเลิกทั้งหมด';
  end if;
  -- Edge Function "kiosk" ต่อฐานข้อมูลด้วยผู้ใช้ postgres แล้วลดสิทธิ์เป็น service_role (set local role) → postgres ต้องเป็นสมาชิก service_role
  if not pg_has_role('postgres', 'service_role', 'MEMBER') then
    raise exception 'POSTCHECK: ผู้ใช้ postgres ลดสิทธิ์เป็น service_role ไม่ได้ — ยกเลิกทั้งหมด';
  end if;
  if current_setting('transaction_isolation') <> 'repeatable read' then
    raise exception 'POSTCHECK: ระดับ isolation ไม่ถูกต้อง — ยกเลิกทั้งหมด';
  end if;
end $$;
commit;
select 'KIOSK_INSTALL_OK' as result,
  (select count(*) from public.kiosk_settings where mode <> 'OFF') as orgs_enabled_should_be_0,
  (select count(*) from public.kiosk_devices) as kiosks,
  (select count(*) from public.attendance_events) as attendance_events_unchanged;

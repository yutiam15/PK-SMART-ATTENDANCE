-- PK Smart Attendance · ติดตั้งจุดลงเวลาเครื่องกลาง (migration 20261214000100) · คำสั่ง 032/2569
-- สร้างโดย scripts/build-kiosk-install.py · รันใน Supabase SQL Editor ครั้งเดียว (รันซ้ำได้ ไม่เสียหาย)
-- ธุรกรรมเดียว: ตรวจก่อน → ติดตั้ง → ยืนยันข้อมูลเดิม 11 ตารางไม่เปลี่ยนแม้แต่แถวเดียว → ตรวจสิทธิ์ · ไม่ผ่าน = ย้อนกลับทั้งหมดอัตโนมัติ
-- หาก Supabase ถาม "Potential issues" ให้เลือก Run and enable RLS
begin;
do $$ begin
  if to_regclass('public.device_passes') is null or to_regnamespace('device_guard') is null then
    raise exception 'PRECHECK: ยังไม่ได้ติดตั้งระบบผูกเครื่อง (คำสั่ง 029) — หยุด';
  end if;
end $$;
create temp table _kiosk_before on commit drop as select * from (values
  ('attendance_events', (select count(*) from public.attendance_events), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.attendance_events x)),
  ('attendance_daily_summary', (select count(*) from public.attendance_daily_summary), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.attendance_daily_summary x)),
  ('attendance_attempts', (select count(*) from public.attendance_attempts), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.attendance_attempts x)),
  ('correction_requests', (select count(*) from public.correction_requests), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.correction_requests x)),
  ('approval_records', (select count(*) from public.approval_records), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.approval_records x)),
  ('leave_records', (select count(*) from public.leave_records), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.leave_records x)),
  ('leave_requests', (select count(*) from public.leave_requests), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.leave_requests x)),
  ('user_devices', (select count(*) from public.user_devices), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.user_devices x)),
  ('device_passes', (select count(*) from public.device_passes), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.device_passes x)),
  ('device_binding_settings', (select count(*) from public.device_binding_settings), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.device_binding_settings x)),
  ('profiles', (select count(*) from public.profiles), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.profiles x))
) v(t, n, h);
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
create or replace function device_guard.kiosk_record(
  p_kiosk uuid, p_user uuid, p_event_type text,
  p_latitude double precision, p_longitude double precision, p_accuracy double precision,
  p_position_timestamp timestamptz, p_client_time timestamptz, p_idempotency_key text
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  k public.kiosk_devices;
  u public.profiles;
  ks public.kiosk_settings;
  v_pass uuid;
  r jsonb;
begin
  select * into k from public.kiosk_devices where id = p_kiosk;
  if k.id is null or k.status <> 'ACTIVE' then
    return jsonb_build_object('ok', false, 'code', 'KIOSK_REVOKED', 'message', 'จุดลงเวลานี้ถูกระงับหรือไม่ได้ลงทะเบียน');
  end if;
  select * into u from public.profiles where id = p_user;
  if u.id is null or u.organization_id <> k.organization_id then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบบุคลากร');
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
  insert into public.device_passes(user_id, kiosk_id, event_type) values (p_user, p_kiosk, p_event_type) returning id into v_pass;
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  r := public.record_attendance(p_event_type, p_latitude, p_longitude, p_accuracy, p_position_timestamp, p_client_time,
                                'OFFICE', null, null, null, p_idempotency_key);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  if coalesce((r ->> 'ok')::boolean, false) and (r -> 'event' ->> 'id') is not null then
    update public.device_passes set used_at = coalesce(used_at, now()), event_id = coalesce(event_id, (r -> 'event' ->> 'id')::uuid) where id = v_pass;
  else
    update public.device_passes set used_at = now() where id = v_pass and used_at is null;  -- บันทึกไม่สำเร็จ → ยกเลิกบัตร
  end if;
  update public.kiosk_devices set last_used_at = now() where id = p_kiosk;
  return r;
end $$;
revoke all on function device_guard.kiosk_record(uuid, uuid, text, double precision, double precision, double precision, timestamptz, timestamptz, text) from public, anon, authenticated;
grant usage on schema device_guard to service_role;
grant execute on function device_guard.kiosk_record(uuid, uuid, text, double precision, double precision, double precision, timestamptz, timestamptz, text) to service_role;
do $$
declare r record; n bigint; h text;
begin
  for r in select * from _kiosk_before loop
    execute format('select count(*), coalesce(md5(string_agg(x::text, %L order by x::text)), %L) from public.%I x', '|', '', r.t) into n, h;
    if n <> r.n or h <> r.h then raise exception 'DATA_GUARD: ข้อมูลเดิมในตาราง % เปลี่ยน — ยกเลิกทั้งหมด', r.t; end if;
  end loop;
  if exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relname in ('kiosk_devices', 'kiosk_pins', 'kiosk_settings') and not c.relrowsecurity) then
    raise exception 'POSTCHECK: RLS ไม่ได้เปิด — ยกเลิกทั้งหมด';
  end if;
  if exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name in ('kiosk_devices', 'kiosk_pins', 'kiosk_settings') and grantee in ('anon', 'authenticated')) then
    raise exception 'POSTCHECK: anon/authenticated มีสิทธิ์ในตารางเครื่องกลาง — ยกเลิกทั้งหมด';
  end if;
  if has_function_privilege('anon', 'device_guard.kiosk_record(uuid,uuid,text,double precision,double precision,double precision,timestamptz,timestamptz,text)', 'execute')
     or has_function_privilege('authenticated', 'device_guard.kiosk_record(uuid,uuid,text,double precision,double precision,double precision,timestamptz,timestamptz,text)', 'execute') then
    raise exception 'POSTCHECK: ผู้ใช้เรียก kiosk_record ได้ — ยกเลิกทั้งหมด';
  end if;
end $$;
commit;
select 'KIOSK_INSTALL_OK' as result,
  (select count(*) from public.kiosk_settings where mode <> 'OFF') as orgs_enabled_should_be_0,
  (select count(*) from public.kiosk_devices) as kiosks,
  (select count(*) from public.attendance_events) as attendance_events_unchanged;

-- คำสั่งเพิ่มเติมที่ 029/2569: ป้องกันการลงเวลาแทนกันด้วยโทรศัพท์เครื่องเดียวกัน (Device Binding)
-- หลักการ: ตารางทั้งหมดเข้าถึงได้เฉพาะ service_role (Edge Function device-auth) — ผู้ใช้/anon ไม่มีสิทธิ์ใด ๆ (RLS เปิด ไม่มี Policy)
--          การลงเวลาจากโทรศัพท์ (source = DEVICE_GPS) ต้องมี "บัตรผ่าน" ที่ Edge Function ออกให้หลังตรวจลายมือชื่ออุปกรณ์ + Passkey แล้วเท่านั้น
--          (ตรวจใน Trigger ฝั่งฐานข้อมูล — เรียก RPC record_attendance ตรงก็เลี่ยงไม่ได้เมื่อโหมด ENFORCE)
-- ไม่แก้ฟังก์ชันเดิม · ฟังก์ชันใหม่อยู่ใน schema device_guard (ไม่เปิดผ่าน API) · ไม่เก็บข้อมูลชีวมิติ · ไม่เก็บ IP/User-Agent
-- รันซ้ำได้ · ค่าเริ่มต้นโหมด OFF (ไม่กระทบการลงเวลาจนกว่าผู้มีอำนาจจะเปิด)

-- โหมดต่อหน่วยงาน: OFF = ปิด · MONITOR = ตรวจและบันทึกความผิดปกติแต่ไม่ปฏิเสธ · ENFORCE = ปฏิเสธการลงเวลาที่ไม่ผ่านการตรวจอุปกรณ์
create table if not exists public.device_binding_settings (
  organization_id uuid primary key references public.organizations(id),
  mode            text not null default 'OFF' check (mode in ('OFF', 'MONITOR', 'ENFORCE')),
  updated_by      uuid references public.profiles(id),
  updated_at      timestamptz not null default now()
);

-- อุปกรณ์ที่ผูกกับบุคลากร: กุญแจประจำเครื่อง (ECDSA P-256 สร้างบนเครื่อง คัดลอกกุญแจลับออกไม่ได้) + Passkey (WebAuthn)
create table if not exists public.user_devices (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations(id),
  user_id            uuid not null,
  device_key_id      text not null,            -- base64url(SHA-256(SPKI ของกุญแจสาธารณะประจำเครื่อง))
  device_public_key  text not null,            -- SPKI base64url
  credential_id      text not null,            -- WebAuthn credential id (base64url)
  credential_jwk     jsonb not null,           -- กุญแจสาธารณะของ Passkey (แปลงจาก COSE โดย Server)
  credential_alg     integer not null check (credential_alg in (-7, -257)),
  sign_count         bigint not null default 0 check (sign_count >= 0),
  backup_eligible    boolean not null default false,   -- Passkey ซิงก์ข้ามอุปกรณ์ได้ (ข้อมูลประกอบความเสี่ยง)
  aaguid             text,
  label              text check (length(label) <= 80),
  platform           text check (length(platform) <= 40),
  status             text not null default 'PENDING' check (status in ('PENDING', 'ACTIVE', 'REJECTED', 'REVOKED')),
  replaces_device_id uuid references public.user_devices(id),
  requested_at       timestamptz not null default now(),
  decided_by         uuid references public.profiles(id),
  decided_at         timestamptz,
  decision_note      text check (length(decision_note) <= 300),
  revoked_by         uuid references public.profiles(id),
  revoked_at         timestamptz,
  revoke_reason      text check (revoke_reason in ('REPLACED', 'LOST', 'ADMIN', 'OTHER')),
  last_used_at       timestamptz,
  foreign key (organization_id, user_id) references public.profiles(organization_id, id),
  constraint user_devices_key_unique unique (device_key_id),        -- กุญแจหนึ่งดอกผูกได้กับบุคลากรคนเดียวตลอดไป
  constraint user_devices_credential_unique unique (credential_id),
  constraint user_devices_not_self_decided check (decided_by is null or decided_by <> user_id),
  constraint user_devices_revoked_check check ((status = 'REVOKED') = (revoked_at is not null))
);
create unique index if not exists user_devices_one_active on public.user_devices(user_id) where status = 'ACTIVE';
create unique index if not exists user_devices_one_pending on public.user_devices(user_id) where status = 'PENDING';
create index if not exists user_devices_org_status_idx on public.user_devices(organization_id, status);

-- Challenge ใช้ครั้งเดียว อายุสั้น (กันการนำคำตอบเดิมมาใช้ซ้ำ)
create table if not exists public.device_challenges (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id),
  purpose     text not null check (purpose in ('REGISTER', 'CHECK')),
  challenge   text not null,
  event_type  text check (event_type in ('CHECK_IN', 'CHECK_OUT')),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '3 minutes',
  used_at     timestamptz
);
create index if not exists device_challenges_user_idx on public.device_challenges(user_id, created_at);

-- บัตรผ่านลงเวลา: ออกโดย Edge Function หลังตรวจผ่าน · ใช้ได้ครั้งเดียว · อายุ 3 นาที · ผูกประเภทการลงเวลา
create table if not exists public.device_passes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id),
  device_id   uuid not null references public.user_devices(id),
  event_type  text not null check (event_type in ('CHECK_IN', 'CHECK_OUT')),
  issued_at   timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '3 minutes',
  used_at     timestamptz,
  event_id    uuid
);
create index if not exists device_passes_user_idx on public.device_passes(user_id, event_type, expires_at) where used_at is null;

-- บันทึกหลักฐานความปลอดภัย (Audit Trail): ไม่มีข้อมูลลับ/ชีวมิติ/IP — อ้างอุปกรณ์ด้วยรหัสย่อของกุญแจ
create table if not exists public.device_security_events (
  id              bigint generated always as identity primary key,
  organization_id uuid references public.organizations(id),
  user_id         uuid references public.profiles(id),
  device_id       uuid references public.user_devices(id),
  device_ref      text check (length(device_ref) <= 16),
  related_user_id uuid references public.profiles(id),   -- เจ้าของเดิมของอุปกรณ์ (กรณีสลับบัญชี)
  event_type      text not null check (length(event_type) <= 40),
  result          text not null check (result in ('ALLOW', 'DENY', 'INFO')),
  reason          text check (length(reason) <= 200),
  created_at      timestamptz not null default now()
);
create index if not exists device_security_events_org_idx on public.device_security_events(organization_id, created_at desc);

-- สิทธิ์: ผู้ใช้/anon ไม่มีสิทธิ์ใด ๆ · service_role (Edge Function) เท่านั้น · RLS เปิด (ไม่มี Policy = ปฏิเสธทุกบทบาทที่ไม่ข้าม RLS)
do $$
declare t text;
begin
  foreach t in array array['device_binding_settings', 'user_devices', 'device_challenges', 'device_passes', 'device_security_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to service_role', t);
  end loop;
end $$;
grant select on public.profiles, public.user_roles to service_role;

drop trigger if exists audit_user_devices on public.user_devices;
create trigger audit_user_devices after insert or update or delete on public.user_devices
  for each row execute function app.audit_row_change();
drop trigger if exists audit_device_binding_settings on public.device_binding_settings;
create trigger audit_device_binding_settings after insert or update or delete on public.device_binding_settings
  for each row execute function app.audit_row_change();

-- ด่านตรวจฝั่งฐานข้อมูล (schema แยก ไม่เปิดผ่าน API · ไม่มีใครเรียกตรงได้)
create schema if not exists device_guard;
revoke all on schema device_guard from public;

create or replace function device_guard.require_device_pass() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_mode text;
  v_pass uuid;
begin
  if new.source is distinct from 'DEVICE_GPS' then return new; end if;   -- คำขอแก้ไขที่อนุมัติแล้ว (CORRECTION) ไม่ต้องใช้บัตรผ่าน
  select s.mode into v_mode from public.device_binding_settings s where s.organization_id = new.organization_id;
  if coalesce(v_mode, 'OFF') = 'OFF' then return new; end if;

  update public.device_passes p set used_at = now(), event_id = new.id
   where p.id = (select q.id from public.device_passes q
                  where q.user_id = new.user_id and q.event_type = new.event_type::text
                    and q.used_at is null and q.expires_at > now()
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

drop trigger if exists attendance_events_device_pass on public.attendance_events;
create trigger attendance_events_device_pass before insert on public.attendance_events
  for each row execute function device_guard.require_device_pass();

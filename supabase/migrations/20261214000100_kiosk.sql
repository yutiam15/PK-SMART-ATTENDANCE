-- จุดลงเวลาด้วยเครื่องกลางของสำนักงาน (Kiosk) — สำหรับบุคลากรที่ไม่ประสงค์ใช้โทรศัพท์ส่วนตัว
-- หลักการ:
--  * เครื่องกลาง = แท็บเล็ต/คอมพิวเตอร์ของสำนักงาน ผูกด้วยกุญแจประจำเครื่อง (non-extractable) ลงทะเบียนโดยผู้อำนวยการ/ผู้ดูแลระบบ
--  * บุคลากรยืนยันตัวที่เครื่องกลางด้วย "รหัสบุคลากร + PIN 6 หลัก" ที่ตั้งเอง (เก็บเฉพาะค่าแฮช PBKDF2) · ผิด 5 ครั้งล็อก 15 นาที
--  * การบันทึกเวลาใช้ public.record_attendance เดิมทั้งหมด (พิกัดของเครื่องกลาง ตรวจพื้นที่ กันกดซ้ำ ประกาศความเป็นส่วนตัว)
--  * ไม่แก้ตารางหลักของ v1.0.1 · ไม่เพิ่มฟังก์ชันใน schema public/app (ชุด SQL ปฏิบัติการ P01 ไม่เปลี่ยน)
--  * ไม่เปิดใช้อัตโนมัติ: kiosk_settings ค่าเริ่มต้น = OFF · ผู้อนุมัติเลือก PILOT (เฉพาะบุคลากรที่เลือก ≤ 20 คน) หรือ ALL เอง
--  * ตารางใหม่: RLS เปิด ไม่มี Policy · anon/authenticated ไม่มีสิทธิ์ · ใช้ผ่าน Edge Function (service_role) เท่านั้น
-- รันซ้ำได้ (idempotent) · ไม่ลบข้อมูล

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

-- PIN ของบุคลากรสำหรับเครื่องกลาง: เก็บเฉพาะค่าแฮช (pbkdf2-sha256$รอบ$salt$hash) · ไม่บันทึกลง audit_logs (กันค่าแฮชกระจาย)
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

-- การเปิดใช้เครื่องกลางรายหน่วยงาน: OFF (ค่าเริ่มต้น/ไม่มีแถว) · PILOT เฉพาะผู้ที่เลือก · ALL ทุกคน
create table if not exists public.kiosk_settings (
  organization_id uuid primary key references public.organizations(id),
  mode            text not null default 'OFF' check (mode in ('OFF', 'PILOT', 'ALL')),
  pilot_user_ids  uuid[] not null default '{}' check (cardinality(pilot_user_ids) <= 20),
  updated_by      uuid references public.profiles(id),
  updated_at      timestamptz not null default now()
);

-- ขยายตารางของคำสั่ง 029 ให้รองรับเครื่องกลาง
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

-- บันทึกเวลาจากเครื่องกลาง: เรียกโดย Edge Function "kiosk" (ต่อฐานข้อมูลโดยตรงฝั่ง Server) หลังตรวจกุญแจเครื่องกลาง + PIN แล้วเท่านั้น
-- ออกบัตรผ่าน (ผูกเครื่องกลาง) แล้วเรียก record_attendance ในนามบุคลากรภายในธุรกรรมเดียวกัน — ผู้ใช้/anon เรียกฟังก์ชันนี้ไม่ได้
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
  -- ตรวจซ้ำในฐานข้อมูล (นอกเหนือจาก Edge Function): ต้องเปิดใช้ และถ้านำร่อง ต้องเป็นผู้ที่ได้รับเลือก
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
    -- โหมด OFF ไม่ใช้บัตรผ่าน → ผูกบัตรกับรายการเพื่อให้รายงานระบุว่าลงเวลาที่เครื่องกลาง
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

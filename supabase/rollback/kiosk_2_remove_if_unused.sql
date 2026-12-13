-- =====================================================================
-- จุดลงเวลาเครื่องกลาง — ถอด migration 20261214000100 ออก (ขั้นที่ 2: ใช้เฉพาะเมื่อยังไม่เคยใช้จริง)
-- เงื่อนไข: ต้องไม่มีบัตรผ่าน/เหตุการณ์/คำท้าทายที่มาจากเครื่องกลางเลย — ถ้ามี สคริปต์จะหยุดเองและไม่เปลี่ยนแปลงอะไร
--           (ห้ามลบหลักฐานการลงเวลา: กรณีเคยใช้แล้ว ให้ใช้ kiosk_1_disable.sql อย่างเดียว)
-- ต้อง deploy device-auth รุ่นก่อนเครื่องกลาง และยกเลิก/ไม่ deploy ฟังก์ชัน kiosk ก่อนรัน
-- =====================================================================
begin;
do $$
begin
  if exists (select 1 from public.device_passes where kiosk_id is not null)
     or exists (select 1 from public.device_security_events where kiosk_id is not null)
     or exists (select 1 from public.device_challenges where kiosk_id is not null or purpose in ('KIOSK', 'KIOSK_REGISTER')) then
    raise exception 'KIOSK_IN_USE: มีข้อมูลจากเครื่องกลางแล้ว — หยุด ไม่ถอด (ใช้ kiosk_1_disable.sql แทน)';
  end if;
end $$;
drop function if exists device_guard.kiosk_record(uuid, uuid, uuid, text, double precision, double precision, double precision, timestamptz, timestamptz, text);
drop function if exists device_guard.kiosk_record(uuid, uuid, text, double precision, double precision, double precision, timestamptz, timestamptz, text);
-- คืนตัวตรวจบัตรผ่านเป็นรุ่นคำสั่ง 029 (ไม่มีเงื่อนไขแยกเครื่องกลาง)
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
alter table public.device_security_events drop column if exists kiosk_id;
alter table public.device_passes drop constraint if exists device_passes_kiosk_challenge_check;
alter table public.device_passes drop column if exists kiosk_challenge_id;
alter table public.device_passes drop constraint if exists device_passes_source_check;
alter table public.device_passes drop column if exists kiosk_id;
alter table public.device_passes alter column device_id set not null;
alter table public.device_challenges drop constraint if exists device_challenges_owner_check;
alter table public.device_challenges drop constraint if exists device_challenges_purpose_check;
alter table public.device_challenges add constraint device_challenges_purpose_check check (purpose in ('REGISTER', 'CHECK'));
alter table public.device_challenges drop column if exists kiosk_id;
alter table public.device_challenges alter column user_id set not null;
drop table if exists public.kiosk_settings;
drop table if exists public.kiosk_pins;
drop table if exists public.kiosk_devices;
commit;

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
drop function if exists device_guard.kiosk_record(uuid, uuid, text, double precision, double precision, double precision, timestamptz, timestamptz, text);
alter table public.device_security_events drop column if exists kiosk_id;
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

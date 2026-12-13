-- =====================================================================
-- จุดลงเวลาเครื่องกลาง — ย้อนกลับแบบปลอดภัย (ขั้นที่ 1: ปิดใช้งาน ไม่ลบข้อมูล)
-- ใช้เมื่อ: พบปัญหาระหว่างนำร่อง/หลังเปิดใช้ และเจ้าของโครงการสั่งหยุด
-- ผล: ทุกหน่วยงาน = OFF · ระงับเครื่องกลางทุกเครื่อง · ไม่แตะรายการลงเวลา บัตรผ่าน PIN หรือบันทึกเหตุการณ์
-- การลงเวลาด้วยโทรศัพท์ (คำสั่ง 029) ทำงานตามเดิม · รันซ้ำได้
-- =====================================================================
begin;
insert into public.kiosk_settings(organization_id, mode, pilot_user_ids, updated_at)
  select id, 'OFF', '{}', now() from public.organizations
  on conflict (organization_id) do update set mode = 'OFF', updated_at = now();
update public.kiosk_devices set status = 'REVOKED', revoked_at = now() where status = 'ACTIVE';
commit;
-- ตรวจ (ต้องได้ 0 ทั้งสองค่า)
select (select count(*) from public.kiosk_settings where mode <> 'OFF') as kiosk_enabled_orgs,
       (select count(*) from public.kiosk_devices where status = 'ACTIVE') as active_kiosks;

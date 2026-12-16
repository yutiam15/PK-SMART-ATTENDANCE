-- =====================================================================
-- PK Smart Attendance — คำสั่ง 040/2569 — ชุด 040-9: ย้อนกลับฝั่งฐานข้อมูล (ใช้เมื่อผู้ตรวจสั่งเท่านั้น)
-- ก่อนรัน: ย้อนหน้าเว็บก่อน (docs/WEB_DEPLOY_ROLLBACK.md) เพื่อไม่ให้หน้าเว็บเรียกตารางที่ถูกถอด
-- ถอด Trigger/ฟังก์ชันของ 040 ทั้งหมด → ระบบอนุมัติกลับเป็นแบบเดิม · ไม่ลบข้อมูลการลงเวลาใด ๆ
-- ถ้ายังไม่มีคำขอในตารางใหม่ → ลบตารางใหม่ · ถ้ามีแล้ว → เก็บไว้เป็นหลักฐาน แบบอ่านอย่างเดียว
-- คำขอแก้ไขประเภท GPS_UNAVAILABLE ที่ค้างอยู่ ยังพิจารณาได้ด้วยหน้าคำขอแก้ไขเดิม · คำนวณสรุปรายวันใหม่ให้
-- ไม่ลบ backup_040 (ลบเองภายหลังเมื่อผู้ตรวจอนุญาต)
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-040-ops.py — ห้ามแก้ด้วยมือ
-- =====================================================================

begin;

do $$
declare v_fb bigint; v_fr bigint; r record;
begin
  if to_regnamespace('gps_guard') is null and to_regclass('public.gps_fallback_requests') is null then
    raise exception 'STOP: ไม่พบการติดตั้ง 040 — ไม่มีอะไรต้องย้อนกลับ';
  end if;
  drop schema if exists gps_guard cascade;                      -- ถอด Trigger 7 ตัวที่ใช้ฟังก์ชัน gps_guard
  drop trigger if exists audit_gps_fallback_requests on public.gps_fallback_requests;
  select count(*) into v_fb from public.gps_fallback_requests;
  select count(*) into v_fr from public.gps_failure_reports;
  if v_fb = 0 and v_fr = 0 then
    drop table public.gps_fallback_requests, public.gps_failure_reports;
    raise notice 'ลบตารางใหม่ (ไม่มีข้อมูล)';
  else
    revoke insert, update, delete on public.gps_fallback_requests, public.gps_failure_reports from authenticated;
    raise notice 'เก็บตารางใหม่ไว้เป็นหลักฐาน (คำขอ % · บันทึกเหตุ %) แบบอ่านอย่างเดียว', v_fb, v_fr;
  end if;
  for r in select distinct user_id, work_date from public.correction_requests where request_type = 'GPS_UNAVAILABLE' and status = 'PENDING' loop
    perform app.recompute_daily_summary(r.user_id, r.work_date);
  end loop;
end $$;

commit;

select 'ย้อนกลับฝั่งฐานข้อมูลแล้ว' as "ผล",
       (select count(*) from pg_trigger where tgname in ('attendance_daily_summary_gps_fallback', 'audit_gps_fallback_requests', 'correction_requests_gps_after', 'correction_requests_gps_guard', 'gps_failure_reports_guard', 'gps_fallback_requests_after', 'gps_fallback_requests_certify', 'gps_fallback_requests_guard')) as "trigger_040_เหลือ (ต้อง 0)",
       to_regnamespace('gps_guard') is null as "ถอด_gps_guard",
       (select count(*) from public.attendance_events) as "attendance_events";

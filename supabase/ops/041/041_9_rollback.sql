-- =====================================================================
-- PK Smart Attendance — คำสั่ง 039/2569 + 041/2569 (ออกตรวจ ณ หน่วยรับตรวจ) — ชุด 041-9: ย้อนกลับฝั่งฐานข้อมูล (ใช้เมื่อได้รับอนุมัติเท่านั้น · ย้อนหน้าเว็บก่อน)
-- วิธีใช้: วางทั้งไฟล์ → Run
-- ผลที่ต้องได้: ตาราง 1 แถว "ย้อนกลับฝั่งฐานข้อมูลแล้ว" · ค่า enum FIELD_AUDIT คงอยู่โดยไม่มีการใช้งาน (ลบค่า enum ไม่ได้ ไม่มีผลต่อระบบ) · เก็บ backup_041 ไว้
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-041-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================

begin;
drop trigger if exists attendance_daily_summary_field_audit on public.attendance_daily_summary;
drop trigger if exists attendance_events_field_audit on public.attendance_events;
drop schema if exists field_audit cascade;
create temp table _fa_days on commit drop as
  select distinct e.user_id, e.work_date from public.attendance_events e where e.work_type = 'AUDIT_FIELD'
  union select s.user_id, s.work_date from public.attendance_daily_summary s where s.attendance_status::text in ('FIELD_AUDIT', 'FIELD_AUDIT_REVIEW');
select count(app.recompute_daily_summary(user_id, work_date)) from _fa_days;
commit;
select 'ย้อนกลับฝั่งฐานข้อมูลแล้ว' as "ผล",
  (select count(*) from pg_trigger where tgname in ('attendance_events_field_audit', 'attendance_daily_summary_field_audit')) as "trigger_041_ที่เหลือ",
  (select count(*) from public.attendance_daily_summary where attendance_status::text in ('FIELD_AUDIT', 'FIELD_AUDIT_REVIEW')) as "สถานะออกตรวจที่เหลือ",
  to_regnamespace('backup_041') is not null as "backup_041_คงอยู่";

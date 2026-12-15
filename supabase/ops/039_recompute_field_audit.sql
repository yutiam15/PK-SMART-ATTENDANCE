-- คำสั่ง 039/2569 — คำนวณสรุปรายวันใหม่สำหรับวันที่มีรายการ "ออกตรวจ ณ หน่วยรับตรวจ" (AUDIT_FIELD)
-- ใช้หลังติดตั้ง migration 20261216000000 / 20261216000100 เท่านั้น และต้องได้รับอนุมัติก่อนรันบน Production
-- แก้เฉพาะตารางสรุป attendance_daily_summary (ข้อมูลคำนวณ) · ไม่แก้ attendance_events (ข้อมูลดิบ) · ไม่ลบข้อมูลใด
-- ธงเดิม (LATE/EARLY_LEAVE/NON_WORKING_DAY) ในรายการเดิมคงไว้เป็นข้อมูลดิบ หน้าจอ/รายงานซ่อนธงประเมินเวลาของรายการ AUDIT_FIELD
begin;
create temp table _fa_before on commit drop as
  select s.user_id, s.work_date, s.attendance_status::text as before_status
  from public.attendance_daily_summary s
  where exists (select 1 from public.attendance_events e where e.user_id = s.user_id and e.work_date = s.work_date and e.work_type = 'AUDIT_FIELD');
select app.recompute_daily_summary(user_id, work_date) from _fa_before;
-- รายงานผล: จำนวนวันที่เปลี่ยนสถานะ แยกตามสถานะเดิม → สถานะใหม่ (ไม่มีชื่อบุคคล)
select b.before_status, s.attendance_status::text as after_status, count(*) as days
  from _fa_before b join public.attendance_daily_summary s using (user_id, work_date)
 group by 1, 2 order by 1, 2;
commit;

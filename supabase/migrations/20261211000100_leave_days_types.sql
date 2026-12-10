-- PK Smart Attendance — การลาราชการ: จำนวนวันลา (รองรับครึ่งวัน) · ประเภทการลาครบตามรายงานการลารายบุคคล · กันบันทึกซ้ำ
-- เพิ่มอย่างเดียว ไม่ลบข้อมูล ไม่เพิ่มฟังก์ชัน ไม่แตะ RLS/สิทธิ์ (ใช้นโยบาย leave_* เดิม: HR_OFFICER บันทึก · ห้ามบันทึกของตนเอง)
-- รันซ้ำได้

-- 1) ประเภทการลา (เดิม 6 ประเภท → 14 ประเภท · คงรหัสเดิมทั้งหมด)
alter table public.leave_records drop constraint if exists leave_records_leave_type_check;
alter table public.leave_records add constraint leave_records_leave_type_check check (leave_type in (
  'SICK', 'PERSONAL', 'VACATION', 'MATERNITY', 'ORDINATION', 'OTHER',
  'PATERNITY', 'CHILDCARE', 'MILITARY', 'STUDY', 'INTERNATIONAL', 'FOLLOW_SPOUSE', 'REHABILITATION', 'SICK_NECESSARY'));

-- 2) จำนวนวันลา (ทีละครึ่งวัน · ไม่เกินจำนวนวันในช่วง) — รายการเก่าที่ไม่มีค่า ระบบนับวันทำการให้
alter table public.leave_records add column if not exists days numeric(5,1);
alter table public.leave_records drop constraint if exists leave_records_days_check;
alter table public.leave_records add constraint leave_records_days_check
  check (days is null or (days > 0 and days * 2 = trunc(days * 2) and days <= (end_date - start_date + 1)));

-- 3) ที่มาของรายการ (บันทึกเอง / นำเข้าจากรายงาน)
alter table public.leave_records add column if not exists source text not null default 'MANUAL';
alter table public.leave_records drop constraint if exists leave_records_source_check;
alter table public.leave_records add constraint leave_records_source_check check (source in ('MANUAL', 'IMPORT'));

-- 4) กันบันทึกรายการเดียวกันซ้ำ (คน + ประเภท + ช่วงวันที่เดียวกัน)
create unique index if not exists leave_records_unique_period
  on public.leave_records (organization_id, user_id, leave_type, start_date, end_date);

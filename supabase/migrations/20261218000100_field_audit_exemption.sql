-- =====================================================================
-- คำสั่งพัฒนาเพิ่มเติม 039/2569 — การลงเวลาประเภท "ออกตรวจ ณ หน่วยรับตรวจ" (work_type = AUDIT_FIELD)
--
--  1) ไม่ประเมินมาสาย / ออกก่อนเวลา / ลงเวลานอกวันทำการ สำหรับรายการประเภทนี้
--  2) เวลาเข้า–ออกบันทึกตามเวลา Server จริง พิกัด ประเภทงาน และรายละเอียด (หน่วยรับตรวจ) ครบตามเดิม — ไม่ปรับแต่งเวลา
--  3) สถานะรายวัน: FIELD_AUDIT (บันทึกตามข้อเท็จจริง) / FIELD_AUDIT_REVIEW (รอตรวจสอบประเภทการปฏิบัติงาน)
--     การเลือกประเภทงานไม่ใช่การอนุมัติ: ไม่มีคำสั่งมอบหมายที่อนุมัติแล้ว → รายการยังรอพิจารณาตามสิทธิ์เดิม
--
-- ออกแบบให้ไม่แก้ฟังก์ชันชุด v1.0.1 (record_attendance / recompute_daily_summary / รายงาน) ที่ Production ตรวจลายนิ้วมือ (P01)
-- ใช้ trigger 2 ตัวแทน · ถอนได้ด้วย drop trigger (ดูท้ายไฟล์) · ไม่เปลี่ยน GRANT / RLS · ไม่แก้ข้อมูลเดิม
-- ข้อมูลดิบ: audit_logs ของการลงเวลา (ATTENDANCE_CHECK_IN/OUT) ยังเก็บธงที่ระบบคำนวณครั้งแรกไว้ครบ
-- ต้องรันหลัง 20261218000000_field_audit_enum.sql (ค่า enum ใหม่ต้อง commit ก่อนนำไปใช้)
-- =====================================================================

-- ฟังก์ชัน trigger อยู่ใน schema แยก (ไม่เปิดผ่าน API · ไม่มีใครเรียกตรงได้) ตามแนวทาง device_guard
create schema if not exists field_audit;
revoke all on schema field_audit from public;

-- (ก) รายการลงเวลา: ไม่ติดธงประเมินเวลาให้รายการออกตรวจ
create or replace function field_audit.event_flags() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.work_type = 'AUDIT_FIELD' then
    new.attendance_flags := array(select f from unnest(new.attendance_flags) f
                                  where f not in ('LATE', 'EARLY_LEAVE', 'NON_WORKING_DAY'));
  end if;
  return new;
end $$;

drop trigger if exists attendance_events_field_audit on public.attendance_events;
create trigger attendance_events_field_audit before insert on public.attendance_events
  for each row execute function field_audit.event_flags();

-- (ข) สรุปรายวัน: ประเมินเวลาเฉพาะรายการที่ไม่ใช่ออกตรวจ
create or replace function field_audit.day_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_in_wt  public.work_type;
  v_out_wt public.work_type;
  v_s      public.system_settings;
  v_tz     text;
  v_late   boolean := false;
  v_early  boolean := false;
begin
  -- สถานะที่ไม่เกี่ยวกับการประเมินเวลา (ลา ไปราชการ ไม่ได้รับอนุมัติ ยังไม่ลงเวลา ฯลฯ) คงเดิม
  if new.attendance_status not in ('ON_TIME', 'LATE', 'EARLY_LEAVE', 'LATE_AND_EARLY_LEAVE', 'NON_WORKING_DAY', 'PENDING_REVIEW') then
    return new;
  end if;
  select e.work_type into v_in_wt from public.attendance_events e where e.id = new.check_in_event_id;
  select e.work_type into v_out_wt from public.attendance_events e where e.id = new.check_out_event_id;
  if not coalesce('AUDIT_FIELD' in (v_in_wt, v_out_wt), false) then
    return new;
  end if;
  if new.attendance_status = 'PENDING_REVIEW' then
    new.attendance_status := 'FIELD_AUDIT_REVIEW';   -- สถานะกลาง ไม่ใช่มาสาย/ออกก่อน
    return new;
  end if;
  if new.attendance_status <> 'NON_WORKING_DAY' then
    select * into v_s from public.system_settings where organization_id = new.organization_id;
    select o.timezone into v_tz from public.organizations o where o.id = new.organization_id;
    -- ประเมินเฉพาะรายการ "ไม่ใช่ออกตรวจ" ตามหลักเกณฑ์เดิม (เช่น เข้าที่สำนักงานแล้วออกไปตรวจ)
    v_late := new.check_in_at is not null and v_in_wt is distinct from 'AUDIT_FIELD'
              and (new.check_in_at at time zone v_tz)::time > v_s.work_start + make_interval(mins => v_s.grace_minutes);
    v_early := new.check_out_at is not null and v_out_wt is distinct from 'AUDIT_FIELD'
               and (new.check_out_at at time zone v_tz)::time < v_s.work_end;
  end if;
  new.attendance_status := case
    when v_late and v_early then 'LATE_AND_EARLY_LEAVE'
    when v_late then 'LATE'
    when v_early then 'EARLY_LEAVE'
    else 'FIELD_AUDIT' end;
  return new;
end $$;
revoke execute on function field_audit.day_status(), field_audit.event_flags() from public, anon, authenticated;

drop trigger if exists attendance_daily_summary_field_audit on public.attendance_daily_summary;
create trigger attendance_daily_summary_field_audit before insert or update on public.attendance_daily_summary
  for each row execute function field_audit.day_status();

-- วิธีถอน (ต้องได้รับอนุมัติ):
--   drop trigger attendance_daily_summary_field_audit on public.attendance_daily_summary;
--   drop trigger attendance_events_field_audit on public.attendance_events;
--   แล้วคำนวณสรุปวันที่เกี่ยวข้องใหม่ด้วย supabase/ops/039_recompute_field_audit.sql

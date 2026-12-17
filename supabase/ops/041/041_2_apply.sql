-- =====================================================================
-- PK Smart Attendance — คำสั่ง 039/2569 + 041/2569 (ออกตรวจ ณ หน่วยรับตรวจ) — ชุด 041-2: ติดตั้ง (enum → trigger → คำนวณสรุปวันออกตรวจใหม่)
-- วิธีใช้: รันหลังชุด 041-1 ผ่าน · วางทั้งไฟล์ → Run → Supabase อาจเตือน "destructive operations" ให้กด Run query (ดู README)
-- ผลที่ต้องได้: ตาราง 1 แถว "ติดตั้งสำเร็จ — รันชุด 041-3 ต่อ"
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-041-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================

do $$
begin
  if to_regclass('public.attendance_daily_summary') is null or to_regclass('public.organizations') is null then
    raise exception 'STOP: ไม่ใช่โปรเจกต์ PK Smart Attendance';
  end if;
  if to_regnamespace('gps_guard') is null then
    raise exception 'STOP: ยังไม่ได้ติดตั้งคำสั่ง 040 (ต้องติดตั้ง 040 ก่อน)';
  end if;
  if to_regclass('backup_041._meta') is null then
    raise exception 'STOP: ยังไม่มีจุดย้อนกลับ backup_041 — รันชุด 041-1 ก่อน';
  end if;
end $$;
-- รันซ้ำได้อย่างปลอดภัย (ทุกคำสั่งเป็น if not exists / create or replace / drop if exists · คำนวณสรุปซ้ำได้ผลเดิม)
-- ไม่ใช้ตารางชั่วคราว: SQL Editor ของ Supabase อาจ commit ทีละคำสั่ง (ตาราง on commit drop หายทันที)

-- ขั้น ก: ค่า enum ใหม่ (ต้อง commit ก่อนนำไปใช้)
begin;
alter type public.attendance_status add value if not exists 'FIELD_AUDIT';
alter type public.attendance_status add value if not exists 'FIELD_AUDIT_REVIEW';
commit;

-- ขั้น ข: trigger (migration 20261218000100) + คำสั่ง 041: คำนวณสรุปรายวันใหม่เฉพาะวันที่มีรายการออกตรวจ (แก้เฉพาะตารางสรุป ไม่แตะข้อมูลดิบ)
begin;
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

select count(app.recompute_daily_summary(d.user_id, d.work_date))
  from (select distinct e.user_id, e.work_date from public.attendance_events e where e.work_type = 'AUDIT_FIELD') d;
commit;

select 'ติดตั้งสำเร็จ — รันชุด 041-3 ต่อ' as "ผล",
  (select count(*) from pg_trigger where tgname in ('attendance_events_field_audit', 'attendance_daily_summary_field_audit') and not tgisinternal) as "trigger_041",
  (select count(*) from (select distinct user_id, work_date from public.attendance_events where work_type = 'AUDIT_FIELD') d) as "วันออกตรวจที่คำนวณใหม่";

-- =====================================================================
-- PK Smart Attendance — คำสั่ง 039/2569 + 041/2569 (ออกตรวจ ณ หน่วยรับตรวจ) — ชุด 041-1: ตรวจความพร้อม + สำเนาจุดย้อนกลับ backup_041
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- ผลที่ต้องได้: ตาราง 7 แถว B00–B06 "ผ่าน" ทุกแถว · ถ้าขึ้น Error "STOP: ..." ให้หยุด (ไม่มีการเปลี่ยนแปลงใด)
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-041-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================

do $$
declare v_bad text;
begin
  if to_regclass('public.attendance_daily_summary') is null or to_regclass('public.organizations') is null then
    raise exception 'STOP: ไม่ใช่โปรเจกต์ PK Smart Attendance';
  end if;
  if to_regnamespace('gps_guard') is null then
    raise exception 'STOP: ยังไม่ได้ติดตั้งคำสั่ง 040 (ต้องติดตั้ง 040 ก่อน)';
  end if;
  if to_regnamespace('field_audit') is not null then
    raise exception 'STOP: ติดตั้งคำสั่ง 039/041 แล้ว — ไม่ต้องรันซ้ำ';
  end if;
  if not exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'work_type' and e.enumlabel = 'AUDIT_FIELD') then
    raise exception 'STOP: ไม่มีประเภทงาน AUDIT_FIELD';
  end if;
  with exp_dep(fn, md5) as (values
  ('app.effective_event', '1287a680438185a1176a742aad346200'),
  ('app.recompute_daily_summary', '70bd7fbf0f2ab4c1bafabf8941bbe7b7'),
  ('public.get_dashboard', 'a2ec3d8db03c3640b3b9f30f37e62ec1'),
  ('public.get_report', 'cfd82737e414bfdc286b7c82758a4de6')) select string_agg(e.fn, ', ') from exp_dep e where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname || '.' || p.proname = e.fn and md5(regexp_replace(p.prosrc, E'\r\n?', E'\n', 'g')) = e.md5) into v_bad;
  if v_bad is not null then
    raise exception 'STOP: ฟังก์ชันไม่ตรงกับ Repository: %', v_bad;
  end if;
end $$;

-- สำเนาจุดย้อนกลับ (ไม่แตะข้อมูลเดิม · ไม่เปิดผ่าน API) · มีอยู่แล้วจะข้าม
do $$
begin
  if to_regnamespace('backup_041') is null then
    create schema backup_041;
    revoke all on schema backup_041 from public;
    create table backup_041.attendance_events as table public.attendance_events;
    create table backup_041.attendance_daily_summary as table public.attendance_daily_summary;
    create table backup_041._meta as select now() as created_at,
      (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')) as functions_public_app,
      (select count(*) from pg_policies where schemaname = 'public') as policies_public;
    revoke all on all tables in schema backup_041 from public, anon, authenticated;
  end if;
end $$;

with chk(no, item, ok, detail) as (
  select 'B00', 'โปรเจกต์ PK Smart Attendance และติดตั้ง 040 แล้ว', true, ''
  union all select 'B01', 'ยังไม่ได้ติดตั้ง 039/041', to_regnamespace('field_audit') is null, ''
  union all select 'B02', 'ฟังก์ชันที่ 041 ใช้ตรงกับ Repository (4)', true, 'ครบ'
  union all select 'B03', 'สำเนาจุดย้อนกลับ backup_041', to_regclass('backup_041.attendance_daily_summary') is not null,
    (select 'สร้างเมื่อ ' || to_char(created_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') from backup_041._meta)
    || ' · attendance_events=' || (select count(*) from backup_041.attendance_events)
    || '; attendance_daily_summary=' || (select count(*) from backup_041.attendance_daily_summary)
  union all select 'B04', 'วันที่มีรายการออกตรวจ (จะคำนวณสรุปใหม่) — ข้อมูลประกอบ', true,
    (select count(*) || ' วัน' from (select distinct user_id, work_date from public.attendance_events where work_type = 'AUDIT_FIELD') d)
  union all select 'B05', 'ในจำนวนนี้ สถานะเดิมเป็นมาสาย/ออกก่อน — ข้อมูลประกอบ', true,
    (select count(*) || ' วัน' from public.attendance_daily_summary s where s.attendance_status::text in ('LATE', 'EARLY_LEAVE', 'LATE_AND_EARLY_LEAVE')
       and exists (select 1 from public.attendance_events e where e.user_id = s.user_id and e.work_date = s.work_date and e.work_type = 'AUDIT_FIELD'))
  union all select 'B06', 'ฟังก์ชัน public/app · Policy — ตัวเลขอ้างอิง', true,
    (select functions_public_app || ' · ' || policies_public from backup_041._meta)
)
select no as "ข้อ", item as "รายการ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;

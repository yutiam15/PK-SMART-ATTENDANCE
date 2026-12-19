-- =====================================================================
-- PK Smart Attendance — ระบบปฏิบัติงานนอกเวลาราชการ (OT) (043) — ชุด 043-9: ย้อนกลับ (ใช้เมื่อพบปัญหาเท่านั้น)
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- ผลที่ต้องได้: 1 แถว "ย้อนกลับแล้ว" · ถอดเฉพาะวัตถุของ OT · หยุดเองถ้ามีข้อมูล OT แล้ว (ให้ปิดระบบแทน — ห้ามลบประวัติ)
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-043-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================
do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.organizations') is null or to_regclass('public.device_passes') is null then
    raise exception 'STOP: ไม่ใช่โปรเจกต์ PK Smart Attendance (หรือยังไม่ได้ติดตั้งระบบผูกอุปกรณ์)';
  end if;
  if to_regnamespace('field_audit') is null or to_regnamespace('gps_guard') is null or to_regnamespace('director_ops') is null then
    raise exception 'STOP: ยังไม่ได้ติดตั้งคำสั่ง 040/041/042 (ต้องติดตั้งก่อน)';
  end if;
end $$;

-- ตรวจและถอดในคำสั่งเดียว (do-block เดียว = ธุรกรรมเดียว) — แม้ SQL Editor แยกรันทีละคำสั่ง ถ้าพบข้อมูล OT จะไม่ถอดสิ่งใดเลย
do $$
declare f record;
begin
  if to_regclass('public.ot_orders') is not null and (
       exists (select 1 from public.ot_orders) or exists (select 1 from public.ot_events) or exists (select 1 from public.ot_reviews)) then
    raise exception 'STOP: มีข้อมูล OT แล้ว — ห้ามย้อนกลับด้วยการลบ ให้ผู้อำนวยการปิดระบบ OT (enabled = false) แทน';
  end if;
  if exists (select 1 from public.device_passes where event_type in ('OT_START', 'OT_END'))
     or exists (select 1 from public.device_challenges where event_type in ('OT_START', 'OT_END')) then
    raise exception 'STOP: มีบัตรผ่านอุปกรณ์ของ OT แล้ว — ห้ามย้อนกลับด้วยการลบ ให้ปิดระบบ OT แทน';
  end if;
  drop view if exists public.ot_daily_totals;
  drop view if exists public.ot_record_days;
  drop view if exists public.ot_records;
  drop table if exists public.ot_reviews;
  drop table if exists public.ot_events;
  drop table if exists public.ot_members;
  drop table if exists public.ot_slots;
  drop table if exists public.ot_orders;
  drop table if exists public.ot_settings;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ot' loop
    execute format('drop function %s', f.sig);
  end loop;
  drop schema if exists ot;
  alter table public.device_challenges drop constraint if exists device_challenges_event_type_check;
  alter table public.device_challenges add constraint device_challenges_event_type_check check (event_type in ('CHECK_IN', 'CHECK_OUT'));
  alter table public.device_passes drop constraint if exists device_passes_event_type_check;
  alter table public.device_passes add constraint device_passes_event_type_check check (event_type in ('CHECK_IN', 'CHECK_OUT'));
end $$;

select case when to_regnamespace('ot') is null then 'ย้อนกลับแล้ว' else 'ไม่ได้ย้อนกลับ — ยังมีระบบ OT (ดูข้อความ STOP)' end as "ผล",
  to_regnamespace('ot') is null and to_regclass('public.ot_orders') is null as "ถอด_ot",
  (select bool_and(pg_get_constraintdef(c.oid) = b.definition) from pg_constraint c join backup_043.constraints b on b.conname = c.conname) as "ข้อจำกัดอุปกรณ์กลับเป็นค่าเดิม",
  to_regnamespace('backup_043') is not null as "จุดย้อนกลับ_backup_043_ยังอยู่";

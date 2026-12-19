-- =====================================================================
-- PK Smart Attendance — ระบบปฏิบัติงานนอกเวลาราชการ (OT) (043) — ชุด 043-1: ตรวจความพร้อม + จุดย้อนกลับ backup_043
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- ผลที่ต้องได้: ตาราง 6 แถว B00–B05 "ผ่าน" ทุกแถว · ถ้าขึ้น Error "STOP: ..." ให้หยุด (ไม่มีการเปลี่ยนแปลงใด)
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

-- จุดย้อนกลับ: ค่าก่อนติดตั้ง (จำนวนฟังก์ชัน/Policy/การลงเวลา + นิยามข้อจำกัดประเภทบัตรผ่านอุปกรณ์) · ไม่แตะข้อมูลเดิม · ไม่เปิดผ่าน API
do $$
begin
  if to_regnamespace('ot') is not null then
    raise exception 'STOP: ติดตั้ง 043 แล้ว — รันชุด 043-3 ตรวจได้เลย';
  end if;
  if to_regnamespace('backup_043') is null then
    create schema backup_043;
    revoke all on schema backup_043 from public;
    create table backup_043._meta as select now() as created_at,
      (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')) as functions_public_app,
      (select count(*) from pg_policies where schemaname = 'public') as policies_public,
      (select count(*) from public.attendance_events) as attendance_events,
      (select count(*) from public.device_passes) as device_passes,
      (select count(*) from public.device_challenges) as device_challenges;
    create table backup_043.constraints as
      select conrelid::regclass::text as table_name, conname, pg_get_constraintdef(oid) as definition
        from pg_constraint where conname in ('device_challenges_event_type_check', 'device_passes_event_type_check');
  end if;
end $$;

with chk(no, item, ok, detail) as (
  select 'B00', 'โปรเจกต์ PK Smart Attendance · ติดตั้ง 040/041/042 แล้ว · ยังไม่ติดตั้ง 043', true, ''
  union all select 'B01', 'จุดย้อนกลับ backup_043 ครบ (ค่าก่อนติดตั้ง + นิยามข้อจำกัด 2 รายการ)',
    (select count(*) = 1 from backup_043._meta) and (select count(*) = 2 from backup_043.constraints),
    (select functions_public_app || ' ฟังก์ชัน · ' || policies_public || ' Policy · ' || attendance_events || ' การลงเวลา' from backup_043._meta)
  union all select 'B02', 'จุดย้อนกลับไม่เปิดผ่าน API (anon/authenticated ใช้ schema backup_043 ไม่ได้)',
    not has_schema_privilege('anon', 'backup_043', 'usage') and not has_schema_privilege('authenticated', 'backup_043', 'usage'), ''
  union all select 'B03', 'ยังไม่มีตาราง/วิว OT (ไม่เคยติดตั้งบางส่วน)',
    not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'
                 and c.relname in ('ot_settings', 'ot_orders', 'ot_slots', 'ot_members', 'ot_events', 'ot_reviews', 'ot_records', 'ot_record_days', 'ot_daily_totals')), ''
  union all select 'B04', 'ข้อจำกัดประเภทบัตรผ่านอุปกรณ์เป็นค่าเดิม (CHECK_IN/CHECK_OUT) ตามที่ 043 คาดไว้',
    (select count(*) = 2 and bool_and(definition = $d$CHECK ((event_type = ANY (ARRAY['CHECK_IN'::text, 'CHECK_OUT'::text])))$d$) from backup_043.constraints), ''
  union all select 'B05', 'บัตรผ่าน/คำท้าอุปกรณ์ที่มีอยู่ (จำนวน — ใช้เทียบหลังติดตั้ง)', true,
    (select device_passes || ' · ' || device_challenges from backup_043._meta)
)
select no as "ข้อ", item as "รายการตรวจ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;

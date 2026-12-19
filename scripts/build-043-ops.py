# สร้างชุด SQL 043 (ระบบ OT — คำสั่ง 037/2569) สำหรับเจ้าของโครงการรันใน Supabase SQL Editor
# ใช้: python3 scripts/build-043-ops.py  → supabase/ops/043/*.sql และ supabase/ops/043/mobile/*.sql (บรรทัดเดียว)
# ติดตั้งแล้วระบบ OT ยัง "ปิด" (ไม่มีแถว ot_settings) จนผู้อำนวยการเปิดเอง
import os, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIG = os.path.join(ROOT, 'supabase/migrations/20261220000100_overtime.sql')
OUT = os.path.join(ROOT, 'supabase/ops/043')
HEAD = '''-- =====================================================================
-- PK Smart Attendance — ระบบปฏิบัติงานนอกเวลาราชการ (OT) (043) — {title}
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- {expect}
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-043-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================
'''

DEV_OLD = "CHECK ((event_type = ANY (ARRAY['CHECK_IN'::text, 'CHECK_OUT'::text])))"
DEV_NEW = "CHECK ((event_type = ANY (ARRAY['CHECK_IN'::text, 'CHECK_OUT'::text, 'OT_START'::text, 'OT_END'::text])))"
DEV_CONS = "('device_challenges_event_type_check', 'device_passes_event_type_check')"
OT_TABLES = "('ot_settings', 'ot_orders', 'ot_slots', 'ot_members', 'ot_events', 'ot_reviews')"
OT_VIEWS = "('ot_records', 'ot_record_days', 'ot_daily_totals')"

GUARD = '''do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.organizations') is null or to_regclass('public.device_passes') is null then
    raise exception 'STOP: ไม่ใช่โปรเจกต์ PK Smart Attendance (หรือยังไม่ได้ติดตั้งระบบผูกอุปกรณ์)';
  end if;
  if to_regnamespace('field_audit') is null or to_regnamespace('gps_guard') is null or to_regnamespace('director_ops') is null then
    raise exception 'STOP: ยังไม่ได้ติดตั้งคำสั่ง 040/041/042 (ต้องติดตั้งก่อน)';
  end if;
end $$;
'''

PRE = HEAD.format(title='ชุด 043-1: ตรวจความพร้อม + จุดย้อนกลับ backup_043',
                  expect='ผลที่ต้องได้: ตาราง 6 แถว B00–B05 "ผ่าน" ทุกแถว · ถ้าขึ้น Error "STOP: ..." ให้หยุด (ไม่มีการเปลี่ยนแปลงใด)') + GUARD + '''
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
        from pg_constraint where conname in ''' + DEV_CONS + ''';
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
                 and c.relname in ''' + OT_TABLES[:-1] + ''', 'ot_records', 'ot_record_days', 'ot_daily_totals')), ''
  union all select 'B04', 'ข้อจำกัดประเภทบัตรผ่านอุปกรณ์เป็นค่าเดิม (CHECK_IN/CHECK_OUT) ตามที่ 043 คาดไว้',
    (select count(*) = 2 and bool_and(definition = $d$''' + DEV_OLD + '''$d$) from backup_043.constraints), ''
  union all select 'B05', 'บัตรผ่าน/คำท้าอุปกรณ์ที่มีอยู่ (จำนวน — ใช้เทียบหลังติดตั้ง)', true,
    (select device_passes || ' · ' || device_challenges from backup_043._meta)
)
select no as "ข้อ", item as "รายการตรวจ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;
'''

APPLY = HEAD.format(title='ชุด 043-2: ติดตั้ง (ระบบ OT ยังปิดอยู่)',
                    expect='ผลที่ต้องได้: 1 แถว "ติดตั้งสำเร็จ — รันชุด 043-3 ต่อ" · รันซ้ำได้ (ไม่สร้างซ้ำ) · ระบบอาจเตือน destructive ให้กด Run') + GUARD + '''
do $$
begin
  if to_regnamespace('backup_043') is null then
    raise exception 'STOP: ยังไม่ได้รันชุด 043-1 (ต้องมีจุดย้อนกลับ backup_043 ก่อน)';
  end if;
  if exists (select 1 from pg_constraint where conname in ''' + DEV_CONS + '''
              and pg_get_constraintdef(oid) not in ($d$''' + DEV_OLD + '''$d$, $d$''' + DEV_NEW + '''$d$)) then
    raise exception 'STOP: ข้อจำกัดประเภทบัตรผ่านอุปกรณ์ไม่ตรงกับที่คาดไว้ — ส่งผลชุด 043-1 ให้ผู้ตรวจ';
  end if;
end $$;

begin;
''' + open(MIG, encoding='utf-8').read() + '''
commit;

select 'ติดตั้งสำเร็จ — รันชุด 043-3 ต่อ' as "ผล",
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ''' + OT_TABLES + ''' and c.relkind = 'r') as "ตาราง_ot",
  (select count(*) from public.ot_settings where enabled) as "เปิดใช้_ot";
'''

POST = HEAD.format(title='ชุด 043-3: ตรวจหลังติดตั้ง (อ่านอย่างเดียว)',
                   expect='ผลที่ต้องได้: ตาราง 10 แถว G01–G10 "ผ่าน" ทุกแถว') + '''
with chk(no, item, ok, detail) as (
  select 'G01', 'schema ot: ฟังก์ชัน 12 ตัว SECURITY DEFINER · search_path ว่าง · anon เรียกไม่ได้ · ผู้ใช้เรียกได้เฉพาะตัวช่วยสิทธิ์/คำนวณ 4 ตัว',
    (select count(*) = 12 and bool_and(p.prosecdef) and bool_and(p.proconfig @> array['search_path=""'])
       and bool_and(not has_function_privilege('anon', p.oid, 'execute'))
       and count(*) filter (where has_function_privilege('authenticated', p.oid, 'execute')) = 4
       and bool_and(p.proname in ('can_manage', 'can_view_org', 'can_certify', 'day_pieces') or not has_function_privilege('authenticated', p.oid, 'execute'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ot')
    and not has_schema_privilege('anon', 'ot', 'usage'), ''
  union all select 'G02', 'ตาราง OT 6 ตาราง: RLS เปิด · anon ไม่มีสิทธิ์ · ผู้ใช้แก้/ลบรายการลงเวลาและการรับรองไม่ได้',
    (select count(*) = 6 and bool_and(c.relrowsecurity) and bool_and(not has_table_privilege('anon', c.oid, 'select'))
     from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ''' + OT_TABLES + ''' and c.relkind = 'r')
    and not has_table_privilege('authenticated', 'public.ot_events', 'update') and not has_table_privilege('authenticated', 'public.ot_events', 'delete')
    and not has_table_privilege('authenticated', 'public.ot_reviews', 'update') and not has_table_privilege('authenticated', 'public.ot_reviews', 'delete'), ''
  union all select 'G03', 'Policy ของตาราง OT ครบ 16',
    (select count(*) = 16 from pg_policies where schemaname = 'public' and tablename in ''' + OT_TABLES + '''),
    (select count(*) from pg_policies where schemaname = 'public' and tablename in ''' + OT_TABLES + ''')::text
  union all select 'G04', 'Trigger OT 15 ตัวเปิดใช้งาน (ตรวจเงื่อนไข · บัตรผ่าน · ห้ามแก้ย้อนหลัง · Audit)',
    (select count(*) = 15 and bool_and(t.tgenabled = 'O') from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where not t.tgisinternal and c.relname in ''' + OT_TABLES + '''),
    (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and c.relname in ''' + OT_TABLES + ''')::text
  union all select 'G05', 'วิว OT 3 วิวใช้สิทธิ์ของผู้เรียก (security_invoker) · anon ไม่มีสิทธิ์',
    (select count(*) = 3 and bool_and(c.reloptions @> array['security_invoker=on']) and bool_and(not has_table_privilege('anon', c.oid, 'select'))
     from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ''' + OT_VIEWS + ''' and c.relkind = 'v'), ''
  union all select 'G06', 'ไม่เพิ่ม/ลดฟังก์ชันใน public/app',
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')) = (select functions_public_app from backup_043._meta),
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app'))::text
      || ' (ก่อนติดตั้ง ' || (select functions_public_app from backup_043._meta) || ')'
  union all select 'G07', 'Policy เดิมครบ (+16 ของ OT) · RLS ตารางหลักยังเปิด',
    (select count(*) from pg_policies where schemaname = 'public') = (select policies_public from backup_043._meta) + 16
    and (select bool_and(relrowsecurity) from pg_class where oid in ('public.profiles'::regclass, 'public.attendance_events'::regclass, 'public.device_passes'::regclass)),
    (select count(*) from pg_policies where schemaname = 'public')::text || ' (ก่อนติดตั้ง ' || (select policies_public from backup_043._meta) || ')'
  union all select 'G08', 'ข้อมูลเดิมไม่หาย: การลงเวลา · บัตรผ่าน · คำท้าอุปกรณ์ ไม่ลดลง · ข้อจำกัดอุปกรณ์รับ OT_START/OT_END เพิ่ม (ค่าเดิมใช้ได้)',
    (select count(*) from public.attendance_events) >= (select attendance_events from backup_043._meta)
    and (select count(*) from public.device_passes) >= (select device_passes from backup_043._meta)
    and (select count(*) from public.device_challenges) >= (select device_challenges from backup_043._meta)
    and (select count(*) = 2 and bool_and(pg_get_constraintdef(oid) = $d$''' + DEV_NEW + '''$d$) from pg_constraint where conname in ''' + DEV_CONS + '''),
    (select count(*) from public.attendance_events)::text || ' · ' || (select count(*) from public.device_passes) || ' · ' || (select count(*) from public.device_challenges)
  union all select 'G09', 'ระบบ 040 (GPS) · 041 (ออกตรวจ) · 042 (ผอ.ลบรายชื่อ) ยังครบ',
    (select count(*) = 7 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gps_guard')
    and (select count(*) = 2 from pg_trigger where tgname in ('attendance_events_field_audit', 'attendance_daily_summary_field_audit') and tgenabled = 'O')
    and (select count(*) = 2 from pg_trigger where tgname in ('director_removals_guard', 'director_removals_immutable') and tgenabled = 'O'), ''
  union all select 'G10', 'ระบบ OT ยังปิดอยู่ (ไม่มีหน่วยงานใดเปิด) — ผอ.เปิดเองหลังยืนยันระเบียบ',
    not exists (select 1 from public.ot_settings where enabled),
    (select count(*) from public.ot_settings where enabled)::text || ' หน่วยงานที่เปิด'
)
select no as "ข้อ", item as "รายการตรวจ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;
'''

ROLLBACK = HEAD.format(title='ชุด 043-9: ย้อนกลับ (ใช้เมื่อพบปัญหาเท่านั้น)',
                       expect='ผลที่ต้องได้: 1 แถว "ย้อนกลับแล้ว" · ถอดเฉพาะวัตถุของ OT · หยุดเองถ้ามีข้อมูล OT แล้ว (ให้ปิดระบบแทน — ห้ามลบประวัติ)') + GUARD + '''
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
'''

os.makedirs(os.path.join(OUT, 'mobile'), exist_ok=True)
for name, body in [('043_1_precheck_backup.sql', PRE), ('043_2_apply.sql', APPLY), ('043_3_postcheck.sql', POST), ('043_9_rollback.sql', ROLLBACK)]:
    p = os.path.join(OUT, name)
    open(p, 'w', encoding='utf-8').write(body)
    subprocess.run([sys.executable, os.path.join(ROOT, 'scripts/sql-oneline.py'), p, os.path.join(OUT, 'mobile', name)], check=True)
    print('wrote', name)

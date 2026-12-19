# สร้างชุด SQL 042 (ผู้อำนวยการลบรายชื่อ/พิกัดสำนักงาน) สำหรับเจ้าของโครงการรันใน Supabase SQL Editor
# ใช้: python3 scripts/build-042-ops.py  → supabase/ops/042/*.sql และ supabase/ops/042/mobile/*.sql (บรรทัดเดียว)
import os, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIG = os.path.join(ROOT, 'supabase/migrations/20261219000100_director_remove.sql')
OUT = os.path.join(ROOT, 'supabase/ops/042')
HEAD = '''-- =====================================================================
-- PK Smart Attendance — ผู้อำนวยการลบรายชื่อบุคลากร / ลบพิกัดสำนักงาน (042) — {title}
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- {expect}
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-042-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================
'''

GUARD = '''do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.office_locations') is null or to_regclass('public.organizations') is null then
    raise exception 'STOP: ไม่ใช่โปรเจกต์ PK Smart Attendance';
  end if;
  if to_regnamespace('field_audit') is null or to_regnamespace('gps_guard') is null then
    raise exception 'STOP: ยังไม่ได้ติดตั้งคำสั่ง 040/041 (ต้องติดตั้งก่อน)';
  end if;
end $$;
'''

PRE = HEAD.format(title='ชุด 042-1: ตรวจความพร้อม + สำเนาจุดย้อนกลับ backup_042',
                  expect='ผลที่ต้องได้: ตาราง 5 แถว B00–B04 "ผ่าน" ทุกแถว · ถ้าขึ้น Error "STOP: ..." ให้หยุด (ไม่มีการเปลี่ยนแปลงใด)') + GUARD + '''
-- สำเนาจุดย้อนกลับ (ไม่แตะข้อมูลเดิม · ไม่เปิดผ่าน API) · มีอยู่แล้วจะข้าม · ติดตั้งแล้วจะหยุด (ตรวจและสำเนาในคำสั่งเดียวกัน)
do $$
begin
  if to_regnamespace('director_ops') is not null then
    raise exception 'STOP: ติดตั้ง 042 แล้ว — รันชุด 042-3 ตรวจได้เลย';
  end if;
  if to_regnamespace('backup_042') is null then
    create schema backup_042;
    revoke all on schema backup_042 from public;
    create table backup_042.profiles as table public.profiles;
    create table backup_042.user_roles as table public.user_roles;
    create table backup_042.office_locations as table public.office_locations;
    create table backup_042._meta as select now() as created_at,
      (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')) as functions_public_app,
      (select count(*) from pg_policies where schemaname = 'public') as policies_public,
      (select count(*) from public.attendance_events) as attendance_events;
  end if;
end $$;

with chk(no, item, ok, detail) as (
  select 'B00', 'โปรเจกต์ PK Smart Attendance · ติดตั้ง 040/041 แล้ว · ยังไม่ติดตั้ง 042', true, ''
  union all select 'B01', 'สำเนา backup_042 ครบ (บุคลากร · สิทธิ์ · พิกัดสำนักงาน)',
    (select count(*) from backup_042.profiles) = (select count(*) from public.profiles)
    and (select count(*) from backup_042.user_roles) = (select count(*) from public.user_roles)
    and (select count(*) from backup_042.office_locations) = (select count(*) from public.office_locations),
    (select count(*) from backup_042.profiles)::text || ' · ' || (select count(*) from backup_042.user_roles) || ' · ' || (select count(*) from backup_042.office_locations)
  union all select 'B02', 'สำเนาไม่เปิดผ่าน API (anon/authenticated ใช้ schema backup_042 ไม่ได้)',
    not has_schema_privilege('anon', 'backup_042', 'usage') and not has_schema_privilege('authenticated', 'backup_042', 'usage'), ''
  union all select 'B03', 'ยังไม่มีคอลัมน์ removed_at (ไม่เคยติดตั้งบางส่วน)',
    not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name in ('profiles', 'office_locations') and column_name = 'removed_at'), ''
  union all select 'B04', 'พิกัดสำนักงาน: จำนวนรายการ (ยืนยันแล้ว · รอยืนยัน)', true,
    (select count(*) filter (where is_confirmed) from public.office_locations)::text || ' · ' || (select count(*) filter (where not is_confirmed) from public.office_locations)
)
select no as "ข้อ", item as "รายการตรวจ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;
'''

APPLY = HEAD.format(title='ชุด 042-2: ติดตั้ง',
                    expect='ผลที่ต้องได้: 1 แถว "ติดตั้งสำเร็จ — รันชุด 042-3 ต่อ" · รันซ้ำได้ (ไม่สร้างซ้ำ) · ระบบอาจเตือน destructive ให้กด Run') + GUARD + '''
do $$
begin
  if to_regnamespace('backup_042') is null then
    raise exception 'STOP: ยังไม่ได้รันชุด 042-1 (ต้องมีสำเนา backup_042 ก่อน)';
  end if;
end $$;

begin;
''' + open(MIG, encoding='utf-8').read() + '''
commit;

select 'ติดตั้งสำเร็จ — รันชุด 042-3 ต่อ' as "ผล",
  (select count(*) from pg_trigger where tgname in ('director_removals_guard', 'director_removals_immutable') and not tgisinternal) as "trigger_042";
'''

POST = HEAD.format(title='ชุด 042-3: ตรวจหลังติดตั้ง (อ่านอย่างเดียว)',
                   expect='ผลที่ต้องได้: ตาราง 9 แถว G01–G09 "ผ่าน" ทุกแถว') + '''
with chk(no, item, ok, detail) as (
  select 'G01', 'schema director_ops + ฟังก์ชัน 1 ตัว: SECURITY DEFINER · search_path ว่าง · เรียกผ่าน API ไม่ได้',
    (select count(*) = 1 and bool_and(p.prosecdef) and bool_and(p.proconfig @> array['search_path=""'])
       and bool_and(not has_function_privilege('anon', p.oid, 'execute')) and bool_and(not has_function_privilege('authenticated', p.oid, 'execute'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'director_ops')
    and not has_schema_privilege('authenticated', 'director_ops', 'usage') and not has_schema_privilege('anon', 'director_ops', 'usage'), ''
  union all select 'G02', 'Trigger ครบ 2 ตัว (ตรวจสิทธิ์/ดำเนินการ · ห้ามแก้/ลบบันทึก) และเปิดใช้งาน',
    (select count(*) = 2 from pg_trigger where tgname in ('director_removals_guard', 'director_removals_immutable') and tgenabled = 'O' and not tgisinternal), ''
  union all select 'G03', 'ตาราง director_removals: RLS เปิด · Policy 2 · anon ไม่มีสิทธิ์ · ผู้ใช้เพิ่มได้เฉพาะ 4 ช่อง แก้/ลบไม่ได้',
    (select relrowsecurity from pg_class where oid = 'public.director_removals'::regclass)
    and (select count(*) = 2 from pg_policies where schemaname = 'public' and tablename = 'director_removals')
    and not has_table_privilege('anon', 'public.director_removals', 'select') and not has_table_privilege('anon', 'public.director_removals', 'insert')
    and not has_table_privilege('authenticated', 'public.director_removals', 'update') and not has_table_privilege('authenticated', 'public.director_removals', 'delete')
    and has_column_privilege('authenticated', 'public.director_removals', 'reason', 'insert')
    and not has_column_privilege('authenticated', 'public.director_removals', 'result_mode', 'insert')
    and not has_column_privilege('authenticated', 'public.director_removals', 'created_by', 'insert'), ''
  union all select 'G04', 'คอลัมน์ removed_at/removed_by/removed_reason ครบในบุคลากรและพิกัดสำนักงาน',
    (select count(*) = 6 from information_schema.columns where table_schema = 'public' and table_name in ('profiles', 'office_locations')
       and column_name in ('removed_at', 'removed_by', 'removed_reason')), ''
  union all select 'G05', 'ไม่เพิ่ม/ลดฟังก์ชันใน public/app',
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')) = (select functions_public_app from backup_042._meta),
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app'))::text
      || ' (ก่อนติดตั้ง ' || (select functions_public_app from backup_042._meta) || ')'
  union all select 'G06', 'Policy เดิมครบ (+2 ของตารางใหม่) · RLS ตารางหลักยังเปิด',
    (select count(*) from pg_policies where schemaname = 'public') = (select policies_public from backup_042._meta) + 2
    and (select bool_and(relrowsecurity) from pg_class where oid in ('public.profiles'::regclass, 'public.office_locations'::regclass, 'public.attendance_events'::regclass)),
    (select count(*) from pg_policies where schemaname = 'public')::text || ' (ก่อนติดตั้ง ' || (select policies_public from backup_042._meta) || ')'
  union all select 'G07', 'ข้อมูลเดิมไม่หาย: บุคลากรและพิกัดในสำเนาทุกรายการยังอยู่ หรือถูกผอ.ลบโดยมีบันทึก · การลงเวลาไม่ลดลง',
    not exists (select 1 from backup_042.profiles b where not exists (select 1 from public.profiles x where x.id = b.id)
                  and not exists (select 1 from public.director_removals r where r.target_kind = 'PERSON' and r.target_id = b.id and r.result_mode = 'DELETED'))
    and not exists (select 1 from backup_042.office_locations b where not exists (select 1 from public.office_locations x where x.id = b.id)
                  and not exists (select 1 from public.director_removals r where r.target_kind = 'OFFICE' and r.target_id = b.id and r.result_mode = 'DELETED'))
    and (select count(*) from public.attendance_events) >= (select attendance_events from backup_042._meta),
    (select count(*) from public.profiles)::text || ' · ' || (select count(*) from public.office_locations) || ' · ' || (select count(*) from public.attendance_events)
  union all select 'G08', 'ระบบ 040 (GPS) และ 041 (ออกตรวจ) ยังครบ',
    (select count(*) = 7 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gps_guard')
    and (select count(*) = 2 from pg_trigger where tgname in ('attendance_events_field_audit', 'attendance_daily_summary_field_audit') and tgenabled = 'O'), ''
  union all select 'G09', 'สิทธิ์ลบบัญชีเข้าระบบ (auth.users) ของเจ้าของฟังก์ชัน — ถ้าไม่มี ระบบจะ "นำออก" แทนการลบถาวร', true,
    case when has_table_privilege((select pg_get_userbyid(p.proowner) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                    where n.nspname = 'director_ops' limit 1), 'auth.users', 'delete')
         then 'ลบได้' else 'ลบไม่ได้ (ใช้วิธีนำออก)' end
)
select no as "ข้อ", item as "รายการตรวจ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;
'''

ROLLBACK = HEAD.format(title='ชุด 042-9: ย้อนกลับ (ใช้เมื่อพบปัญหาเท่านั้น)',
                       expect='ผลที่ต้องได้: 1 แถว "ย้อนกลับแล้ว" · ปิดการลบ (ถอด Trigger/ฟังก์ชัน) · เก็บตาราง director_removals และ backup_042 ไว้ · ข้อมูลที่ลบถาวรไปแล้วกู้จาก backup_042') + GUARD + '''
begin;
drop trigger if exists director_removals_guard on public.director_removals;
drop function if exists director_ops.before_removal();
drop schema if exists director_ops;
revoke insert on public.director_removals from authenticated;
commit;

select 'ย้อนกลับแล้ว' as "ผล",
  to_regnamespace('director_ops') is null as "ถอด_director_ops",
  to_regnamespace('backup_042') is not null as "สำเนา_backup_042_ยังอยู่";
'''

os.makedirs(os.path.join(OUT, 'mobile'), exist_ok=True)
for name, body in [('042_1_precheck_backup.sql', PRE), ('042_2_apply.sql', APPLY), ('042_3_postcheck.sql', POST), ('042_9_rollback.sql', ROLLBACK)]:
    p = os.path.join(OUT, name)
    open(p, 'w', encoding='utf-8').write(body)
    subprocess.run([sys.executable, os.path.join(ROOT, 'scripts/sql-oneline.py'), p, os.path.join(OUT, 'mobile', name)], check=True)
    print('wrote', name)

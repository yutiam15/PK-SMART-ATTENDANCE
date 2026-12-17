#!/usr/bin/env python3
"""สร้างชุด SQL ติดตั้ง Production ของคำสั่ง 039/041 (ออกตรวจ ณ หน่วยรับตรวจ) — supabase/ops/041/

ใช้: PGHOST=/tmp PGPORT=54329 PGUSER=postgres python3 scripts/build-041-ops.py <ฐานจำลอง Production ที่ติดตั้ง 040 แล้ว>
ค่า md5 ของฟังก์ชันที่ 041 พึ่งพา อ่านจากฐานจำลองนั้น (ตรงกับ Repository main) · ไฟล์รุ่นมือถือ (บรรทัดเดียว) สร้างด้วย scripts/sql-oneline.py
"""
import pathlib, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'supabase/ops/041'
MIG_ENUM = (ROOT / 'supabase/migrations/20261218000000_field_audit_enum.sql').read_text()
MIG_BODY = (ROOT / 'supabase/migrations/20261218000100_field_audit_exemption.sql').read_text()
DEPS = [('app', 'recompute_daily_summary'), ('app', 'effective_event'), ('public', 'get_dashboard'), ('public', 'get_report')]


def psql(db, sql):
    return subprocess.run(['psql', '-X', '-At', '-F', '|', '-d', db, '-c', sql], check=True, capture_output=True, text=True).stdout.strip()


def body_only(sql):
    """ตัดคอมเมนต์หัวไฟล์/ท้ายไฟล์ เหลือคำสั่งจริง (คอมเมนต์ภายในคงไว้ · รุ่นมือถือจะตัดทั้งหมด)"""
    lines = sql.splitlines()
    start = next(i for i, l in enumerate(lines) if l.strip() and not l.lstrip().startswith('--'))
    end = max(i for i, l in enumerate(lines) if l.strip() and not l.lstrip().startswith('--'))
    return '\n'.join(lines[start:end + 1])


def main(db):
    rows = psql(db, "select n.nspname || '.' || p.proname, md5(regexp_replace(p.prosrc, E'\\r\\n?', E'\\n', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where "
                + ' or '.join(f"(n.nspname = '{s}' and p.proname = '{f}')" for s, f in DEPS) + ' order by 1')
    dep = [tuple(r.split('|')) for r in rows.splitlines()]
    assert len(dep) == len(DEPS), dep
    dep_values = ',\n  '.join(f"('{k}', '{v}')" for k, v in dep)
    dep_cte = f"exp_dep(fn, md5) as (values\n  {dep_values})"
    dep_bad = (f"with {dep_cte} select string_agg(e.fn, ', ') from exp_dep e where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
               "where n.nspname || '.' || p.proname = e.fn and md5(regexp_replace(p.prosrc, E'\\r\\n?', E'\\n', 'g')) = e.md5)")
    head = lambda title, use, expect: f"""-- =====================================================================
-- PK Smart Attendance — คำสั่ง 039/2569 + 041/2569 (ออกตรวจ ณ หน่วยรับตรวจ) — {title}
-- วิธีใช้: {use}
-- ผลที่ต้องได้: {expect}
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-041-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================
"""
    guard_project = """  if to_regclass('public.attendance_daily_summary') is null or to_regclass('public.organizations') is null then
    raise exception 'STOP: ไม่ใช่โปรเจกต์ PK Smart Attendance';
  end if;
  if to_regnamespace('gps_guard') is null then
    raise exception 'STOP: ยังไม่ได้ติดตั้งคำสั่ง 040 (ต้องติดตั้ง 040 ก่อน)';
  end if;"""

    f1 = head('ชุด 041-1: ตรวจความพร้อม + สำเนาจุดย้อนกลับ backup_041',
              'Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)',
              'ตาราง 7 แถว B00–B06 "ผ่าน" ทุกแถว · ถ้าขึ้น Error "STOP: ..." ให้หยุด (ไม่มีการเปลี่ยนแปลงใด)') + f"""
do $$
declare v_bad text;
begin
{guard_project}
  if to_regnamespace('field_audit') is not null then
    raise exception 'STOP: ติดตั้งคำสั่ง 039/041 แล้ว — ไม่ต้องรันซ้ำ';
  end if;
  if not exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'work_type' and e.enumlabel = 'AUDIT_FIELD') then
    raise exception 'STOP: ไม่มีประเภทงาน AUDIT_FIELD';
  end if;
  {dep_bad} into v_bad;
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
  union all select 'B02', 'ฟังก์ชันที่ 041 ใช้ตรงกับ Repository ({len(dep)})', true, 'ครบ'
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
"""

    f2 = head('ชุด 041-2: ติดตั้ง (enum → trigger → คำนวณสรุปวันออกตรวจใหม่)',
              'รันหลังชุด 041-1 ผ่าน · วางทั้งไฟล์ → Run → Supabase อาจเตือน "destructive operations" ให้กด Run query (ดู README)',
              'ตาราง 1 แถว "ติดตั้งสำเร็จ — รันชุด 041-3 ต่อ"') + f"""
do $$
begin
{guard_project}
  if to_regclass('backup_041._meta') is null then
    raise exception 'STOP: ยังไม่มีจุดย้อนกลับ backup_041 — รันชุด 041-1 ก่อน';
  end if;
  if to_regnamespace('field_audit') is not null then
    raise exception 'STOP: ติดตั้งแล้ว — ไม่ต้องรันซ้ำ (รันชุด 041-3 เพื่อตรวจ)';
  end if;
end $$;

-- ขั้น ก: ค่า enum ใหม่ (ต้อง commit ก่อนนำไปใช้)
begin;
{body_only(MIG_ENUM)}
commit;

-- ขั้น ข: trigger (migration 20261218000100) + คำสั่ง 041: คำนวณสรุปรายวันใหม่เฉพาะวันที่มีรายการออกตรวจ (แก้เฉพาะตารางสรุป ไม่แตะข้อมูลดิบ)
begin;
{body_only(MIG_BODY)}

create temp table _fa_days on commit drop as
  select distinct e.user_id, e.work_date from public.attendance_events e where e.work_type = 'AUDIT_FIELD';
select count(app.recompute_daily_summary(user_id, work_date)) from _fa_days;
commit;

select 'ติดตั้งสำเร็จ — รันชุด 041-3 ต่อ' as "ผล",
  (select count(*) from pg_trigger where tgname in ('attendance_events_field_audit', 'attendance_daily_summary_field_audit') and not tgisinternal) as "trigger_041",
  (select count(*) from (select distinct user_id, work_date from public.attendance_events where work_type = 'AUDIT_FIELD') d) as "วันออกตรวจที่คำนวณใหม่";
"""

    f3 = head('ชุด 041-3: ตรวจหลังติดตั้ง (อ่านอย่างเดียว)',
              'รันหลังชุด 041-2 · วางทั้งไฟล์ → Run → ส่งตารางผล',
              'ตาราง 12 แถว G01–G12 "ผ่าน" ทุกแถว') + f"""
with {dep_cte},
chk(no, item, ok, detail) as (
  select 'G01', 'schema field_audit + ฟังก์ชัน 2 ตัว: search_path ว่าง · ไม่มีใครเรียกผ่าน API ได้',
    (select count(*) = 2 and bool_and(p.proconfig @> array['search_path=""']) and bool_and(not has_function_privilege('anon', p.oid, 'execute'))
       and bool_and(not has_function_privilege('authenticated', p.oid, 'execute'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'field_audit')
    and not has_schema_privilege('authenticated', 'field_audit', 'usage') and not has_schema_privilege('anon', 'field_audit', 'usage'), ''
  union all select 'G02', 'Trigger 039/041 ครบ 2 ตัว และเปิดใช้งาน',
    (select count(*) = 2 from pg_trigger where tgname in ('attendance_events_field_audit', 'attendance_daily_summary_field_audit') and tgenabled = 'O' and not tgisinternal), ''
  union all select 'G03', 'สถานะรายวันใหม่ FIELD_AUDIT / FIELD_AUDIT_REVIEW',
    (select count(*) = 2 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'attendance_status' and e.enumlabel in ('FIELD_AUDIT', 'FIELD_AUDIT_REVIEW')), ''
  union all select 'G04', 'ระบบ GPS ขัดข้อง (040) ยังครบ: ฟังก์ชัน 7 · Trigger 8 เปิดใช้งาน',
    (select count(*) = 7 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gps_guard')
    and (select count(*) = 8 from pg_trigger t join pg_proc p on p.oid = t.tgfoid join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname = 'gps_guard' or t.tgname = 'audit_gps_fallback_requests') and t.tgenabled = 'O' and not t.tgisinternal), ''
  union all select 'G05', 'ไม่เพิ่ม/ลดฟังก์ชันใน public/app',
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app')) = (select functions_public_app from backup_041._meta),
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app'))::text
      || ' (ก่อนติดตั้ง ' || (select functions_public_app from backup_041._meta) || ')'
  union all select 'G06', 'Policy เดิมเท่าก่อนติดตั้ง · RLS ตารางลงเวลา/สรุปยังเปิด',
    (select count(*) from pg_policies where schemaname = 'public') = (select policies_public from backup_041._meta)
    and (select bool_and(relrowsecurity) from pg_class where oid in ('public.attendance_events'::regclass, 'public.attendance_daily_summary'::regclass)),
    (select count(*) from pg_policies where schemaname = 'public')::text
  union all select 'G07', 'ฟังก์ชันเดิมที่ 041 ใช้ไม่ถูกแก้ ({len(dep)})',
    not exists (select 1 from exp_dep e where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname || '.' || p.proname = e.fn and md5(regexp_replace(p.prosrc, E'\\r\\n?', E'\\n', 'g')) = e.md5)), 'ตรง'
  union all select 'G08', 'ข้อมูลลงเวลาเดิมไม่หายและไม่ถูกแก้ (เทียบ backup_041)',
    not exists (select * from backup_041.attendance_events except select * from public.attendance_events),
    'attendance_events ต่าง ' || (select count(*) from (select * from backup_041.attendance_events except select * from public.attendance_events) x)
  union all select 'G09', 'สรุปรายวันวันก่อนหน้าที่ไม่มีรายการออกตรวจ ไม่เปลี่ยน',
    not exists (select * from (select user_id, work_date, attendance_status::text, check_in_at, check_out_at from backup_041.attendance_daily_summary
                  except select user_id, work_date, attendance_status::text, check_in_at, check_out_at from public.attendance_daily_summary) d
                where d.work_date < (now() at time zone 'Asia/Bangkok')::date
                  and not exists (select 1 from public.attendance_events e where e.user_id = d.user_id and e.work_date = d.work_date and e.work_type = 'AUDIT_FIELD')), ''
  union all select 'G10', 'วันที่ออกตรวจทั้งวัน ไม่เหลือสถานะมาสาย/ออกก่อน',
    not exists (select 1 from public.attendance_daily_summary s
                 where s.attendance_status::text in ('LATE', 'EARLY_LEAVE', 'LATE_AND_EARLY_LEAVE')
                   and exists (select 1 from public.attendance_events e where e.user_id = s.user_id and e.work_date = s.work_date and e.work_type = 'AUDIT_FIELD')
                   and not exists (select 1 from public.attendance_events e where e.user_id = s.user_id and e.work_date = s.work_date
                                     and e.work_type <> 'AUDIT_FIELD' and e.approval_status::text <> 'REJECTED')), ''
  union all select 'G11', 'วันออกตรวจ: สถานะก่อน → หลัง (ข้อมูลประกอบ ไม่มีชื่อบุคคล)', true,
    coalesce((select string_agg(b || '→' || a || ' ' || n, '; ' order by b, a) from (
       select coalesce(o.attendance_status::text, '-') b, s.attendance_status::text a, count(*) n
         from public.attendance_daily_summary s left join backup_041.attendance_daily_summary o using (user_id, work_date)
        where exists (select 1 from public.attendance_events e where e.user_id = s.user_id and e.work_date = s.work_date and e.work_type = 'AUDIT_FIELD')
        group by 1, 2) x), 'ไม่มี')
  union all select 'G12', 'คำขอ GPS ขัดข้องที่รอพิจารณา ยังเป็น "รอพิจารณา" (ไม่นับเป็นลงเวลาสำเร็จ)',
    not exists (select 1 from public.correction_requests c join public.attendance_daily_summary s on s.user_id = c.user_id and s.work_date = c.work_date
                 where c.request_type::text = 'GPS_UNAVAILABLE' and c.status::text = 'PENDING' and s.attendance_status::text not in ('PENDING_REVIEW', 'ON_LEAVE')),
    (select count(*) || ' รายการรอพิจารณา' from public.correction_requests where request_type::text = 'GPS_UNAVAILABLE' and status::text = 'PENDING')
)
select no as "ข้อ", item as "รายการ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;
"""

    f9 = head('ชุด 041-9: ย้อนกลับฝั่งฐานข้อมูล (ใช้เมื่อได้รับอนุมัติเท่านั้น · ย้อนหน้าเว็บก่อน)',
              'วางทั้งไฟล์ → Run',
              'ตาราง 1 แถว "ย้อนกลับฝั่งฐานข้อมูลแล้ว" · ค่า enum FIELD_AUDIT คงอยู่โดยไม่มีการใช้งาน (ลบค่า enum ไม่ได้ ไม่มีผลต่อระบบ) · เก็บ backup_041 ไว้') + """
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
"""
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'mobile').mkdir(exist_ok=True)
    for name, sql in [('041_1_precheck_backup', f1), ('041_2_apply', f2), ('041_3_postcheck', f3), ('041_9_rollback', f9)]:
        (OUT / f'{name}.sql').write_text(sql)
        subprocess.run([sys.executable, str(ROOT / 'scripts/sql-oneline.py'), str(OUT / f'{name}.sql'), str(OUT / 'mobile' / f'{name}.sql')], check=True)
    print('OK', [d[0] for d in dep])


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'pksa_041_prodsim')

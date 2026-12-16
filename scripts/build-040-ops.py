#!/usr/bin/env python3
"""สร้างชุด SQL ติดตั้งคำสั่ง 040/2569 (ลงเวลาสำรองกรณี GPS ขัดข้อง) บน Production — ให้เจ้าของโครงการรันใน Supabase SQL Editor

  040_1_precheck_backup.sql  ตรวจความพร้อม (STOP ถ้าไม่พร้อม) + สำเนาจุดย้อนกลับ backup_040 (ไม่แตะข้อมูลเดิม)
  040_2_apply.sql            ติดตั้ง migration 20261217000100_gps_fallback.sql ใน transaction เดียว (มีด่าน STOP)
  040_3_postcheck.sql        ตรวจหลังติดตั้ง (อ่านอย่างเดียว): RLS สิทธิ์ Trigger Audit ข้อมูลเดิมไม่เปลี่ยน
  040_9_rollback.sql         ย้อนกลับฝั่งฐานข้อมูล (ไม่ลบข้อมูลการลงเวลา · คำขอที่ยื่นแล้วเก็บไว้แบบอ่านอย่างเดียว)

ค่าที่คาดหวังทั้งหมดคำนวณจากฐานจำลองที่สร้างจาก Repository (ไม่พิมพ์ด้วยมือ)
ใช้: PGHOST=/tmp PGPORT=54329 PGUSER=postgres python3 scripts/build-040-ops.py <commit ของ main ที่ตรงกับ Production>
"""
import subprocess, sys, tempfile, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIG = 'supabase/migrations/20261217000100_gps_fallback.sql'
OUT = ROOT / 'supabase/ops/040'
DB = 'pksa_040_prodsim'          # ฐานจำลอง Production ก่อนติดตั้ง (คงไว้เป็นต้นแบบทดสอบ)
DB_AFTER = 'pksa_040_after'    # สำเนาที่ติดตั้ง 040 แล้ว ใช้คำนวณค่าที่คาดหวังหลังติดตั้ง

DEP_FUNCS = ['app.audit', 'app.audit_row_change', 'app.can_approve_for', 'app.current_org_id', 'app.effective_event',
             'app.is_staff_viewer', 'app.recompute_daily_summary', 'app.server_now',
             'public.submit_correction_request', 'public.decide_correction_request', 'public.cancel_correction_request']
DEP_TABLES = ['organizations', 'profiles', 'correction_requests', 'attendance_daily_summary', 'attendance_events',
              'audit_logs', 'approval_records', 'device_binding_settings', 'device_passes']
DEP_COLS = {'device_passes': ['id', 'user_id', 'event_type', 'used_at', 'expires_at', 'issued_at'],
            'device_binding_settings': ['organization_id', 'mode']}
BACKUP = ['attendance_events', 'audit_logs', 'approval_records', 'correction_requests', 'attendance_daily_summary']
STRICT = ['attendance_events', 'audit_logs', 'approval_records']   # ห้ามเปลี่ยน/หายเลย (บันทึกแบบเพิ่มอย่างเดียว)
POLICIES = ['gps_fail_ins', 'gps_fail_read', 'gps_fb_certify', 'gps_fb_ins', 'gps_fb_read']
TRIGGERS = ['attendance_daily_summary_gps_fallback', 'audit_gps_fallback_requests', 'correction_requests_gps_after',
            'correction_requests_gps_guard', 'gps_failure_reports_guard', 'gps_fallback_requests_after',
            'gps_fallback_requests_certify', 'gps_fallback_requests_guard']
GPS_TABLES = ['gps_failure_reports', 'gps_fallback_requests']

LIVE = """select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as sig,
       md5(regexp_replace(p.prosrc, E'\\r\\n?', E'\\n', 'g')) as md5
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public','app') and n.nspname||'.'||p.proname in ({names})"""
SEC = """select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
  concat_ws('; ', 'secdef=' || p.prosecdef, 'config=' || coalesce(array_to_string(p.proconfig, ','), ''),
    'execute=' || coalesce((select string_agg(g, ',' order by g) from (
       select case a.grantee when 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end g
       from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE') x
     where g in ('PUBLIC', 'anon', 'authenticated')), ''))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'gps_guard'"""
COLPRIV = """select table_name||'.'||privilege_type, string_agg(column_name, ',' order by column_name)
  from information_schema.column_privileges
 where grantee = 'authenticated' and table_schema = 'public' and table_name in ('gps_failure_reports','gps_fallback_requests')
   and privilege_type in ('INSERT','UPDATE') group by 1"""


def sh(*a, **k):
    return subprocess.run(a, check=True, text=True, capture_output=True, **k).stdout


def psql(sql, db=DB):
    return sh('psql', '-X', '-v', 'ON_ERROR_STOP=1', '-At', '-F', '\t', '-d', db, '-c', sql)


def rows(sql, db=DB):
    return [l.split('\t') for l in psql(sql, db).strip().splitlines() if l]


q = lambda s: "'" + s.replace("'", "''") + "'"
vals = lambda pairs: ',\n'.join(f'    ({q(a)}, {q(b)})' for a, b in sorted(pairs))
arr = lambda xs: 'array[' + ', '.join(q(x) for x in xs) + ']'


def header(title, lines):
    bar = '-- ' + '=' * 69
    return f'{bar}\n-- PK Smart Attendance — คำสั่ง 040/2569 — {title}\n' + '\n'.join('-- ' + l for l in lines) + \
        f'\n-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-040-ops.py — ห้ามแก้ด้วยมือ\n{bar}\n\n'


def main():
    base = sys.argv[1] if len(sys.argv) > 1 else 'origin/main'
    with tempfile.TemporaryDirectory() as d:          # ฐานจำลอง = Repository ณ commit ของ Production (ยังไม่มี 040)
        sh('bash', '-c', f'git -C "{ROOT}" archive {base} | tar -x -C "{d}"')
        assert not (pathlib.Path(d) / MIG).exists(), 'base มี migration 040 อยู่แล้ว'
        sh('bash', 'scripts/local-db.sh', DB, cwd=d)
    names = ', '.join(q(n) for n in DEP_FUNCS)
    dep = rows(LIVE.format(names=names))
    assert {s.split('(')[0] for s, _ in dep} == set(DEP_FUNCS), dep
    body = (ROOT / MIG).read_text(encoding='utf8')
    assert 'begin;' not in body.lower().split('\n') and 'commit;' not in body.lower()
    sh('psql', '-X', '-q', '-d', 'postgres', '-c', f'drop database if exists {DB_AFTER} with (force)', '-c', f'create database {DB_AFTER} template {DB}')
    sh('psql', '-X', '-v', 'ON_ERROR_STOP=1', '-q', '-d', DB_AFTER, '-f', str(ROOT / MIG))
    dep_after = rows(LIVE.format(names=names), DB_AFTER)
    assert sorted(dep) == sorted(dep_after), 'migration แก้ฟังก์ชันเดิม'
    sec = rows(SEC, DB_AFTER)
    colpriv = rows(COLPRIV, DB_AFTER)
    assert len(sec) == 7 and len(colpriv) == 3, (sec, colpriv)
    trig = [r[0] for r in rows("select tgname from pg_trigger where not tgisinternal and tgname in (" + ', '.join(q(t) for t in TRIGGERS) + ")", DB_AFTER)]
    assert sorted(trig) == TRIGGERS, trig
    pols = [r[0] for r in rows("select policyname from pg_policies where tablename like 'gps\\_%' order by 1", DB_AFTER)]
    assert pols == POLICIES, pols

    exp_dep = f'exp_dep(sig, md5) as (values\n{vals(dep)}\n)'
    live_dep = """live_dep as (
  select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as sig,
         md5(regexp_replace(p.prosrc, E'\\r\\n?', E'\\n', 'g')) as md5
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app'))"""
    dep_bad = "(select string_agg(e.sig, ', ' order by e.sig) from exp_dep e left join live_dep l on l.sig = e.sig where l.md5 is distinct from e.md5)"
    missing_tables = "(select string_agg(t, ', ') from unnest(" + arr(DEP_TABLES) + ") t where to_regclass('public.' || t) is null)"
    col_checks = ' + '.join(
        f"(select count(*) from information_schema.columns where table_schema = 'public' and table_name = {q(t)} and column_name = any({arr(c)}))"
        for t, c in DEP_COLS.items())
    ncols = sum(len(c) for c in DEP_COLS.values())
    enums_ok = ("exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'correction_type' and e.enumlabel = 'GPS_UNAVAILABLE') "
                "and (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'attendance_status' and e.enumlabel in ('PENDING_REVIEW','ON_LEAVE')) = 2")
    not_installed = "to_regnamespace('gps_guard') is null and to_regclass('public.gps_fallback_requests') is null and to_regclass('public.gps_failure_reports') is null"
    is_pksa = "to_regclass('public.attendance_events') is not null and to_regclass('public.profiles') is not null"
    counts = " || '; ' || ".join(f"'{t}=' || (select count(*) from public.{t})" for t in BACKUP)
    pol_base = "(select count(*) from pg_policies where schemaname = 'public' and tablename not like 'gps\\_%')"
    fn_count = "(select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app'))"

    ready_guard = f"""do $$
declare v_bad text; v_tab text;
begin
  if not ({is_pksa}) then raise exception 'STOP: ไม่พบตารางของ PK Smart Attendance — ตรวจว่าเลือกโปรเจกต์ถูกต้อง (ไม่มีการเปลี่ยนแปลงใด ๆ)'; end if;
  if not ({not_installed}) then raise exception 'STOP: ติดตั้งคำสั่ง 040 แล้ว (พบ gps_guard / ตาราง gps_*) — ห้ามติดตั้งซ้ำ ให้รันชุด 040-3 ตรวจผล'; end if;
  with {exp_dep}, {live_dep} select {dep_bad} into v_bad;
  if v_bad is not null then raise exception 'STOP: ฟังก์ชันที่ 040 ใช้ไม่ตรงกับ Repository: % (ไม่มีการเปลี่ยนแปลงใด ๆ)', v_bad; end if;
  select {missing_tables} into v_tab;
  if v_tab is not null then raise exception 'STOP: ไม่พบตาราง: % (ไม่มีการเปลี่ยนแปลงใด ๆ)', v_tab; end if;
  if ({col_checks}) <> {ncols} then raise exception 'STOP: คอลัมน์ของตาราง device_passes / device_binding_settings ไม่ครบ'; end if;
  if not ({enums_ok}) then raise exception 'STOP: ค่า enum ที่ต้องใช้ไม่ครบ (GPS_UNAVAILABLE / PENDING_REVIEW / ON_LEAVE)'; end if;
end $$;
"""

    # ---------------- 1: precheck + backup ----------------
    backup_tables = '\n'.join(f"  execute 'create table backup_040.{t} as table public.{t}';" for t in BACKUP)
    s1 = header('ชุด 040-1: ตรวจความพร้อม + สำเนาจุดย้อนกลับ', [
        'วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → คัดลอก "ตารางผล" ส่งให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัดบุคลากร)',
        'ส่วนที่ 1 ตรวจ: ถ้าไม่พร้อมจะขึ้น Error "STOP: ..." และไม่มีการเปลี่ยนแปลงใด ๆ',
        'ส่วนที่ 2 สำรอง: คัดลอก 5 ตารางที่เกี่ยวข้องไปไว้ใน schema backup_040 (ไม่แตะข้อมูลเดิม · ไม่เปิดผ่าน API) · มีอยู่แล้วจะข้าม',
        'ผลที่ต้องได้: ทุกแถว "ผ่าน" · หยุดถ้ามี Error สีแดง หรือแถวใด "ไม่ผ่าน"',
    ]) + ready_guard + f"""
do $$
begin
  if to_regnamespace('backup_040') is not null then
    raise notice 'มีสำเนา backup_040 อยู่แล้ว — ข้าม (ไม่เขียนทับ)';
    return;
  end if;
  execute 'create schema backup_040';
{backup_tables}
  create table backup_040._meta as
    select now() as created_at, {fn_count} as functions_public_app, {pol_base} as policies_non_gps, {counts} as counts;
  execute 'revoke all on schema backup_040 from public, anon, authenticated';
  execute 'revoke all on all tables in schema backup_040 from public, anon, authenticated';
end $$;

with {exp_dep}, {live_dep},
chk(no, item, ok, detail) as (
  select 'B00', 'โปรเจกต์ PK Smart Attendance', {is_pksa}, ''
  union all select 'B01', 'ยังไม่ได้ติดตั้ง 040', {not_installed}, ''
  union all select 'B02', 'ฟังก์ชันที่ 040 ใช้ตรงกับ Repository ({len(dep)} ตัว)', {dep_bad} is null, coalesce('ไม่ตรง: ' || {dep_bad}, 'ครบ')
  union all select 'B03', 'ตารางที่ 040 ใช้มีครบ ({len(DEP_TABLES)})', {missing_tables} is null, coalesce('ไม่พบ: ' || {missing_tables}, 'ครบ')
  union all select 'B04', 'คอลัมน์ Device Binding ที่ใช้มีครบ ({ncols})', ({col_checks}) = {ncols}, ''
  union all select 'B05', 'ค่า enum ที่ใช้มีครบ', {enums_ok}, ''
  union all select 'B06', 'สำเนาจุดย้อนกลับ backup_040', to_regclass('backup_040._meta') is not null,
         coalesce((select 'สร้างเมื่อ ' || to_char(created_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') || ' · ' || counts from backup_040._meta), 'ไม่พบ')
  union all select 'B07', 'ฟังก์ชัน public/app · Policy (ไม่นับ gps_*) — ตัวเลขอ้างอิง', true, {fn_count} || ' · ' || {pol_base}
)
select no as "ข้อ", item as "รายการ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;
"""

    # ---------------- 2: apply ----------------
    s2 = header('ชุด 040-2: ติดตั้ง (ทำหลังชุด 040-1 ผ่านทุกแถว)', [
        'วิธีใช้: SQL Editor → New query → วางทั้งไฟล์ → Run',
        'ทำงานใน transaction เดียว: ถ้ามี Error ใด ๆ จะไม่มีการเปลี่ยนแปลงเลย',
        'สิ่งที่ติดตั้ง: ตารางใหม่ 2 ตาราง (ไม่มีคอลัมน์พิกัด) + RLS + Trigger 8 ตัว + ฟังก์ชันใน schema gps_guard 7 ตัว',
        'ไม่แก้/ไม่ลบข้อมูลการลงเวลาเดิม · ไม่แก้ฟังก์ชันเดิม · ไม่เพิ่มฟังก์ชันใน public/app',
        'ผลที่ต้องได้: แถวเดียว "ติดตั้งสำเร็จ — รันชุด 040-3 ต่อ"',
    ]) + 'begin;\n\n' + f"""do $$
begin
  if to_regclass('backup_040._meta') is null then
    raise exception 'STOP: ยังไม่มีสำเนา backup_040 — ต้องรันชุด 040-1 ให้ผ่านก่อน (ไม่มีการเปลี่ยนแปลงใด ๆ)';
  end if;
end $$;
""" + ready_guard + '\n-- ===== migration ' + MIG + ' (คัดลอกทั้งไฟล์ ไม่แก้ไข) =====\n' + body.rstrip() + \
        f"""\n-- ===== จบ migration =====

commit;

select 'ติดตั้งสำเร็จ — รันชุด 040-3 ต่อ' as "ผล",
       (select count(*) from pg_trigger where tgname in ({', '.join(q(t) for t in TRIGGERS)})) as "trigger_040",
       {fn_count} as "ฟังก์ชัน_public_app";
"""

    # ---------------- 3: postcheck ----------------
    exp_sec = f'exp_sec(sig, sec) as (values\n{vals(sec)}\n)'
    live_sec = SEC.replace("select n.nspname", "select n.nspname", 1)
    exp_col = f'exp_col(k, cols) as (values\n{vals(colpriv)}\n)'
    lost_changed = []
    for t in BACKUP:
        cols = f"(select string_agg(quote_ident(a.attname), ',' order by a.attnum) from pg_attribute a where a.attrelid = 'backup_040.{t}'::regclass and a.attnum > 0 and not a.attisdropped)"
        lost_changed.append(
            f"  select {q(t)} as t, {('true' if t in STRICT else 'false')} as strict,\n"
            f"         (xpath('/row/n/text()', query_to_xml(format('select count(*) n from (select %1$s from backup_040.{t} except all select %1$s from public.{t}) z', {cols}), false, true, '')))[1]::text::bigint as n")
    diff_cte = 'diff as (\n' + '\n  union all\n'.join(lost_changed) + '\n)'
    s3 = header('ชุด 040-3: ตรวจหลังติดตั้ง (อ่านอย่างเดียว)', [
        'วิธีใช้: SQL Editor → New query → วางทั้งไฟล์ → Run → คัดลอกตารางผลส่งให้ผู้ตรวจ',
        'ผลที่ต้องได้: ทุกแถว "ผ่าน" (แถวที่เป็นข้อมูลประกอบจะ "ผ่าน" เสมอ)',
        'ถ้าแถวใด "ไม่ผ่าน": หยุด · ห้าม Merge/Deploy หน้าเว็บ · แจ้งผู้ตรวจ (พิจารณาชุด 040-9 ย้อนกลับ)',
    ]) + f"""with {exp_dep}, {live_dep}, {exp_sec},
live_sec(sig, sec) as ({live_sec}),
{exp_col},
live_col(k, cols) as ({COLPRIV}),
{diff_cte},
chk(no, item, ok, detail) as (
  select 'G01', 'ตารางใหม่ 2 ตาราง + เปิด RLS',
         (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relname in ('gps_failure_reports','gps_fallback_requests') and c.relrowsecurity) = 2, ''
  union all select 'G02', 'ไม่มีคอลัมน์พิกัดในตารางใหม่',
         not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name like 'gps\\_%'
                      and column_name ~* '(^|_)(lat|latitude|lng|lon|long|longitude|geom|geog|geometry|coords?|position)($|_)'),
         (select string_agg(table_name || '.' || column_name, ', ') from information_schema.columns where table_schema = 'public' and table_name like 'gps\\_%'
           and column_name ~* '(^|_)(lat|latitude|lng|lon|long|longitude|geom|geog|geometry|coords?|position)($|_)')
  union all select 'G03', 'Policy ครบ 5 ({', '.join(POLICIES)})',
         (select array_agg(policyname::text order by policyname) from pg_policies where schemaname = 'public' and tablename like 'gps\\_%') = {arr(POLICIES)},
         (select string_agg(policyname || ':' || cmd, ', ' order by policyname) from pg_policies where schemaname = 'public' and tablename like 'gps\\_%')
  union all select 'G04', 'anon ไม่มีสิทธิ์ใดกับตารางใหม่',
         not exists (select 1 from unnest({arr(GPS_TABLES)}) t where has_table_privilege('anon', 'public.' || t, 'select,insert,update,delete,truncate,references,trigger')
                      or has_any_column_privilege('anon', 'public.' || t, 'select,insert,update')), ''
  union all select 'G05', 'authenticated: ระดับตารางมีเฉพาะ SELECT (ไม่มี DELETE/UPDATE/INSERT ทั้งตาราง)',
         (select coalesce(array_agg(distinct privilege_type::text), '{{}}') from information_schema.table_privileges
           where grantee = 'authenticated' and table_schema = 'public' and table_name like 'gps\\_%') = array['SELECT'], ''
  union all select 'G06', 'authenticated: สิทธิ์รายคอลัมน์ INSERT/UPDATE ตรงกับที่ออกแบบ',
         not exists (select 1 from exp_col e full join live_col l on l.k = e.k where l.cols is distinct from e.cols),
         coalesce((select string_agg(coalesce(e.k, l.k), ', ') from exp_col e full join live_col l on l.k = e.k where l.cols is distinct from e.cols), 'ตรง')
  union all select 'G07', 'ฟังก์ชัน gps_guard 7 ตัว: SECURITY DEFINER + search_path · ไม่มีใครเรียกผ่าน API ได้',
         not exists (select 1 from exp_sec e full join live_sec l on l.sig = e.sig where l.sec is distinct from e.sec),
         coalesce((select string_agg(coalesce(e.sig, l.sig), ', ') from exp_sec e full join live_sec l on l.sig = e.sig where l.sec is distinct from e.sec), 'ตรง')
  union all select 'G08', 'Trigger ครบ 8 ตัว และเปิดใช้งาน',
         (select count(*) from pg_trigger where tgname in ({', '.join(q(t) for t in TRIGGERS)}) and tgenabled = 'O') = {len(TRIGGERS)}, ''
  union all select 'G09', 'Audit Log: Trigger บันทึกการเปลี่ยนแปลงคำขอสำรอง',
         exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid where t.tgname = 'audit_gps_fallback_requests' and p.proname = 'audit_row_change'), ''
  union all select 'G10', 'ฟังก์ชันเดิมที่ 040 ใช้ไม่ถูกแก้ ({len(dep)} ตัว)', {dep_bad} is null, coalesce('ไม่ตรง: ' || {dep_bad}, 'ตรง')
  union all select 'G11', 'ไม่เพิ่มฟังก์ชันใน public/app', {fn_count} = (select functions_public_app from backup_040._meta),
         {fn_count} || ' (ก่อนติดตั้ง ' || (select functions_public_app from backup_040._meta) || ')'
  union all select 'G12', 'Policy เดิม (ไม่นับ gps_*) เท่าก่อนติดตั้ง', {pol_base} = (select policies_non_gps from backup_040._meta),
         {pol_base} || ' (ก่อนติดตั้ง ' || (select policies_non_gps from backup_040._meta) || ')'
  union all select 'G13', 'ประวัติลงเวลา / อนุมัติ / Audit ไม่หายและไม่ถูกแก้ (เทียบ backup_040)',
         coalesce((select sum(n) = 0 from diff where strict), false),
         (select string_agg(t || ' ต่าง ' || n, ', ') from diff where strict)
  union all select 'G14', 'คำขอแก้ไข / สรุปรายวัน — แถวที่เปลี่ยนตั้งแต่สำรอง (ข้อมูลประกอบ: เปลี่ยนได้จากการใช้งานปกติ)', true,
         (select string_agg(t || ' ' || n, ', ') from diff where not strict)
  union all select 'G15', 'จำนวนรายการในตารางใหม่ (ข้อมูลประกอบ)', true,
         'gps_failure_reports=' || (select count(*) from public.gps_failure_reports) || '; gps_fallback_requests=' || (select count(*) from public.gps_fallback_requests)
)
select no as "ข้อ", item as "รายการ", case when ok then 'ผ่าน' else 'ไม่ผ่าน' end as "ผล", detail as "รายละเอียด" from chk order by no;
"""

    # ---------------- 9: rollback ----------------
    s9 = header('ชุด 040-9: ย้อนกลับฝั่งฐานข้อมูล (ใช้เมื่อผู้ตรวจสั่งเท่านั้น)', [
        'ก่อนรัน: ย้อนหน้าเว็บก่อน (docs/WEB_DEPLOY_ROLLBACK.md) เพื่อไม่ให้หน้าเว็บเรียกตารางที่ถูกถอด',
        'ถอด Trigger/ฟังก์ชันของ 040 ทั้งหมด → ระบบอนุมัติกลับเป็นแบบเดิม · ไม่ลบข้อมูลการลงเวลาใด ๆ',
        'ถ้ายังไม่มีคำขอในตารางใหม่ → ลบตารางใหม่ · ถ้ามีแล้ว → เก็บไว้เป็นหลักฐาน แบบอ่านอย่างเดียว',
        'คำขอแก้ไขประเภท GPS_UNAVAILABLE ที่ค้างอยู่ ยังพิจารณาได้ด้วยหน้าคำขอแก้ไขเดิม · คำนวณสรุปรายวันใหม่ให้',
        'ไม่ลบ backup_040 (ลบเองภายหลังเมื่อผู้ตรวจอนุญาต)',
    ]) + f"""begin;

do $$
declare v_fb bigint; v_fr bigint; r record;
begin
  if to_regnamespace('gps_guard') is null and to_regclass('public.gps_fallback_requests') is null then
    raise exception 'STOP: ไม่พบการติดตั้ง 040 — ไม่มีอะไรต้องย้อนกลับ';
  end if;
  drop schema if exists gps_guard cascade;                      -- ถอด Trigger 7 ตัวที่ใช้ฟังก์ชัน gps_guard
  drop trigger if exists audit_gps_fallback_requests on public.gps_fallback_requests;
  select count(*) into v_fb from public.gps_fallback_requests;
  select count(*) into v_fr from public.gps_failure_reports;
  if v_fb = 0 and v_fr = 0 then
    drop table public.gps_fallback_requests, public.gps_failure_reports;
    raise notice 'ลบตารางใหม่ (ไม่มีข้อมูล)';
  else
    revoke insert, update, delete on public.gps_fallback_requests, public.gps_failure_reports from authenticated;
    raise notice 'เก็บตารางใหม่ไว้เป็นหลักฐาน (คำขอ % · บันทึกเหตุ %) แบบอ่านอย่างเดียว', v_fb, v_fr;
  end if;
  for r in select distinct user_id, work_date from public.correction_requests where request_type = 'GPS_UNAVAILABLE' and status = 'PENDING' loop
    perform app.recompute_daily_summary(r.user_id, r.work_date);
  end loop;
end $$;

commit;

select 'ย้อนกลับฝั่งฐานข้อมูลแล้ว' as "ผล",
       (select count(*) from pg_trigger where tgname in ({', '.join(q(t) for t in TRIGGERS)})) as "trigger_040_เหลือ (ต้อง 0)",
       to_regnamespace('gps_guard') is null as "ถอด_gps_guard",
       (select count(*) from public.attendance_events) as "attendance_events";
"""
    OUT.mkdir(parents=True, exist_ok=True)
    for name, s in [('040_1_precheck_backup.sql', s1), ('040_2_apply.sql', s2), ('040_3_postcheck.sql', s3), ('040_9_rollback.sql', s9)]:
        (OUT / name).write_text(s, encoding='utf8')
        print('wrote', OUT / name)


if __name__ == '__main__':
    main()

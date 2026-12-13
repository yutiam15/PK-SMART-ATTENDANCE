#!/usr/bin/env python3
"""สร้าง SQL ติดตั้งเครื่องกลางฉบับสุดท้าย (คำสั่ง 032): ตรวจก่อน → migration → ยืนยันว่าข้อมูลลงเวลาเดิมไม่เปลี่ยน → ตรวจหลัง
ทั้งหมดอยู่ในธุรกรรมเดียว: ถ้าข้อใดไม่ผ่าน ฐานข้อมูลย้อนกลับเองทั้งหมด"""
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
mig = (ROOT / 'supabase/migrations/20261214000100_kiosk.sql').read_text()
body = '\n'.join(l for l in mig.splitlines() if l.strip() and not l.lstrip().startswith('--'))
GUARDED = ['attendance_events', 'attendance_daily_summary', 'attendance_attempts', 'correction_requests', 'approval_records',
           'leave_records', 'leave_requests', 'user_devices', 'device_passes', 'device_binding_settings', 'profiles']
# แฮชเฉพาะคอลัมน์ที่มีอยู่ก่อนติดตั้ง (คอลัมน์ใหม่ เช่น device_passes.kiosk_id ไม่ทำให้ค่าเปลี่ยน) · เรียงตามข้อความ JSON ของแถว
ROWHASH = "coalesce(md5(string_agg(j::text, '|' order by j::text)), '')"
ROWS = "(select (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(x)) e where e.key = any(%s)) j from public.%s x) r"
snap = ',\n'.join(f"  ('{t}', (select array_agg(column_name::text) from information_schema.columns where table_schema = 'public' and table_name = '{t}'))" for t in GUARDED)
out = f"""-- PK Smart Attendance · ติดตั้งจุดลงเวลาเครื่องกลาง (migration 20261214000100) · คำสั่ง 032/2569
-- สร้างโดย scripts/build-kiosk-install.py · รันใน Supabase SQL Editor ครั้งเดียว (รันซ้ำได้ ไม่เสียหาย)
-- ธุรกรรมเดียว (REPEATABLE READ): ตรวจก่อน → ติดตั้ง → ยืนยันว่าการติดตั้ง "ไม่ได้แก้" ข้อมูลเดิม {len(GUARDED)} ตารางแม้แต่แถวเดียว → ตรวจสิทธิ์ · ไม่ผ่าน = ย้อนกลับทั้งหมดอัตโนมัติ
--   * REPEATABLE READ: ค่าแฮชก่อน/หลังอ่านจาก snapshot เดียวกัน → วัดเฉพาะผลของสคริปต์นี้ · ผู้ใช้ที่ลงเวลา/แก้ข้อมูลพร้อมกันไม่ทำให้ยกเลิกผิด และข้อมูลของเขาไม่หาย (สคริปต์ไม่เขียนตารางเหล่านั้น)
--   * lock_timeout 5 วินาที: ถ้ามีธุรกรรมอื่นถือล็อกตารางอุปกรณ์นาน สคริปต์ยกเลิกเอง (ไม่ทำให้ผู้ใช้รอคิวยาว) → รันใหม่ภายหลัง
-- หาก Supabase ถาม "Potential issues" ให้เลือก Run and enable RLS
begin;
set transaction isolation level repeatable read;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
do $$ begin
  if to_regclass('public.device_passes') is null or to_regnamespace('device_guard') is null then
    raise exception 'PRECHECK: ยังไม่ได้ติดตั้งระบบผูกเครื่อง (คำสั่ง 029) — หยุด';
  end if;
end $$;
create temp table _kiosk_cols on commit drop as select * from (values
{snap}
) v(t, cols);
create temp table _kiosk_before (t text, cols text[], n bigint, h text) on commit drop;
do $$
declare r record; n bigint; h text;
begin
  for r in select * from _kiosk_cols loop
    execute format('select count(*), {ROWHASH.replace("'", "''")} from {ROWS % ('%L', '%I')}', r.cols, r.t) into n, h;
    insert into _kiosk_before values (r.t, r.cols, n, h);
  end loop;
end $$;
{body}
do $$
declare r record; n bigint; h text;
begin
  for r in select * from _kiosk_before loop
    execute format('select count(*), {ROWHASH.replace("'", "''")} from {ROWS % ('%L', '%I')}', r.cols, r.t) into n, h;
    if n <> r.n or h <> r.h then raise exception 'DATA_GUARD: ข้อมูลเดิมในตาราง % เปลี่ยน — ยกเลิกทั้งหมด', r.t; end if;
  end loop;
  if exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relname in ('kiosk_devices', 'kiosk_pins', 'kiosk_settings') and not c.relrowsecurity) then
    raise exception 'POSTCHECK: RLS ไม่ได้เปิด — ยกเลิกทั้งหมด';
  end if;
  if exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name in ('kiosk_devices', 'kiosk_pins', 'kiosk_settings') and grantee in ('anon', 'authenticated')) then
    raise exception 'POSTCHECK: anon/authenticated มีสิทธิ์ในตารางเครื่องกลาง — ยกเลิกทั้งหมด';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'device_guard'
             and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) then
    raise exception 'POSTCHECK: anon/authenticated เรียกฟังก์ชันใน device_guard ได้ — ยกเลิกทั้งหมด';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'device_guard'
             and has_function_privilege('service_role', p.oid, 'execute') and p.proname <> 'kiosk_record') then
    raise exception 'POSTCHECK: service_role เรียกฟังก์ชันอื่นใน device_guard ได้ — ยกเลิกทั้งหมด';
  end if;
  -- Edge Function "kiosk" ต่อฐานข้อมูลด้วยผู้ใช้ postgres แล้วลดสิทธิ์เป็น service_role (set local role) → postgres ต้องเป็นสมาชิก service_role
  if not pg_has_role('postgres', 'service_role', 'MEMBER') then
    raise exception 'POSTCHECK: ผู้ใช้ postgres ลดสิทธิ์เป็น service_role ไม่ได้ — ยกเลิกทั้งหมด';
  end if;
  if current_setting('transaction_isolation') <> 'repeatable read' then
    raise exception 'POSTCHECK: ระดับ isolation ไม่ถูกต้อง — ยกเลิกทั้งหมด';
  end if;
end $$;
commit;
select 'KIOSK_INSTALL_OK' as result,
  (select count(*) from public.kiosk_settings where mode <> 'OFF') as orgs_enabled_should_be_0,
  (select count(*) from public.kiosk_devices) as kiosks,
  (select count(*) from public.attendance_events) as attendance_events_unchanged;
"""
(ROOT / 'supabase/install/kiosk_install_032.sql').write_text(out)
print(len(out))

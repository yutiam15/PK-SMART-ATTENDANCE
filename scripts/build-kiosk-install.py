#!/usr/bin/env python3
"""สร้าง SQL ติดตั้งเครื่องกลางฉบับสุดท้าย (คำสั่ง 032): ตรวจก่อน → migration → ยืนยันว่าข้อมูลลงเวลาเดิมไม่เปลี่ยน → ตรวจหลัง
ทั้งหมดอยู่ในธุรกรรมเดียว: ถ้าข้อใดไม่ผ่าน ฐานข้อมูลย้อนกลับเองทั้งหมด"""
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
mig = (ROOT / 'supabase/migrations/20261214000100_kiosk.sql').read_text()
body = '\n'.join(l for l in mig.splitlines() if l.strip() and not l.lstrip().startswith('--'))
GUARDED = ['attendance_events', 'attendance_daily_summary', 'attendance_attempts', 'correction_requests', 'approval_records',
           'leave_records', 'leave_requests', 'user_devices', 'device_passes', 'device_binding_settings', 'profiles']
snap = ',\n'.join(f"  ('{t}', (select count(*) from public.{t}), (select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from public.{t} x))" for t in GUARDED)
out = f"""-- PK Smart Attendance · ติดตั้งจุดลงเวลาเครื่องกลาง (migration 20261214000100) · คำสั่ง 032/2569
-- สร้างโดย scripts/build-kiosk-install.py · รันใน Supabase SQL Editor ครั้งเดียว (รันซ้ำได้ ไม่เสียหาย)
-- ธุรกรรมเดียว: ตรวจก่อน → ติดตั้ง → ยืนยันข้อมูลเดิม {len(GUARDED)} ตารางไม่เปลี่ยนแม้แต่แถวเดียว → ตรวจสิทธิ์ · ไม่ผ่าน = ย้อนกลับทั้งหมดอัตโนมัติ
-- หาก Supabase ถาม "Potential issues" ให้เลือก Run and enable RLS
begin;
do $$ begin
  if to_regclass('public.device_passes') is null or to_regnamespace('device_guard') is null then
    raise exception 'PRECHECK: ยังไม่ได้ติดตั้งระบบผูกเครื่อง (คำสั่ง 029) — หยุด';
  end if;
end $$;
create temp table _kiosk_before on commit drop as select * from (values
{snap}
) v(t, n, h);
{body}
do $$
declare r record; n bigint; h text;
begin
  for r in select * from _kiosk_before loop
    execute format('select count(*), coalesce(md5(string_agg(x::text, %L order by x::text)), %L) from public.%I x', '|', '', r.t) into n, h;
    if n <> r.n or h <> r.h then raise exception 'DATA_GUARD: ข้อมูลเดิมในตาราง % เปลี่ยน — ยกเลิกทั้งหมด', r.t; end if;
  end loop;
  if exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relname in ('kiosk_devices', 'kiosk_pins', 'kiosk_settings') and not c.relrowsecurity) then
    raise exception 'POSTCHECK: RLS ไม่ได้เปิด — ยกเลิกทั้งหมด';
  end if;
  if exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name in ('kiosk_devices', 'kiosk_pins', 'kiosk_settings') and grantee in ('anon', 'authenticated')) then
    raise exception 'POSTCHECK: anon/authenticated มีสิทธิ์ในตารางเครื่องกลาง — ยกเลิกทั้งหมด';
  end if;
  if has_function_privilege('anon', 'device_guard.kiosk_record(uuid,uuid,text,double precision,double precision,double precision,timestamptz,timestamptz,text)', 'execute')
     or has_function_privilege('authenticated', 'device_guard.kiosk_record(uuid,uuid,text,double precision,double precision,double precision,timestamptz,timestamptz,text)', 'execute') then
    raise exception 'POSTCHECK: ผู้ใช้เรียก kiosk_record ได้ — ยกเลิกทั้งหมด';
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

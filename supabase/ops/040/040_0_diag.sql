-- ชุดตรวจวินิจฉัย 040 (อ่านอย่างเดียว ไม่แก้ข้อมูล ไม่มีข้อมูลส่วนบุคคล) — รันใน SQL Editor ของโปรเจกต์ Production แล้วส่งตารางผลกลับมา
select * from (values
 ('D01 ชื่อฐานข้อมูล / เวลาเซิร์ฟเวอร์', current_database() || ' / ' || to_char(now() at time zone 'Asia/Bangkok','YYYY-MM-DD HH24:MI')),
 ('D02 ฐานนี้มี PostgREST (authenticator) เชื่อมอยู่ (>0 = ฐานที่ให้บริการเว็บจริง)', (select count(*)::text from pg_stat_activity where usename = 'authenticator')),
 ('D03 ตาราง gps_fallback_requests', coalesce(to_regclass('public.gps_fallback_requests')::text, '(ไม่มี)')),
 ('D04 ตาราง gps_failure_reports', coalesce(to_regclass('public.gps_failure_reports')::text, '(ไม่มี)')),
 ('D05 schema gps_guard / backup_040', (to_regnamespace('gps_guard') is not null)::text || ' / ' || (to_regnamespace('backup_040') is not null)::text),
 ('D06 ตารางบันทึกจุดย้อนกลับ backup_040._meta', case when to_regclass('backup_040._meta') is null then '(ไม่มี)' else 'มี' end),
 ('D07 ตารางเดิม: leave_requests / device_passes / kiosk_devices', coalesce(to_regclass('public.leave_requests')::text,'-') || ' / ' || coalesce(to_regclass('public.device_passes')::text,'-') || ' / ' || coalesce(to_regclass('public.kiosk_devices')::text,'(ไม่มี)')),
 ('D08 schema ที่ PostgREST เปิด (pgrst.db_schemas ของ authenticator)', coalesce((select string_agg(c, '; ') from pg_db_role_setting s join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) c where r.rolname = 'authenticator' and c like 'pgrst.%'), '(ค่าเริ่มต้น)'))
) v(รายการ, ผล);

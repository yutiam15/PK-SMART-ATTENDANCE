#!/usr/bin/env bash
# ทดสอบชุด SQL 040 บนฐานจำลอง Production — ส่งทั้งไฟล์เป็นคำสั่งเดียว (เหมือน Supabase SQL Editor)
# ต้องมีฐานต้นแบบ pksa_040_prodsim (สร้างโดย scripts/build-040-ops.py) และข้อมูลตัวอย่าง (ดูหัว docs/test-evidence/040/ops040_test.txt)
export PGHOST=/tmp PGPORT=54329 PGUSER=postgres
G=$(cd "$(dirname "$0")/.." && pwd); O=$G/supabase/ops/040; DB=pksa_040_t
run() { echo "---- $1"; psql -X -d $DB -P pager=off -c "$(cat $O/$2)" 2>&1 | grep -vE '^(NOTICE|DO|BEGIN|COMMIT|CREATE|ALTER|GRANT|REVOKE|DROP|COMMENT)' | sed '/^$/d'; }
st() { psql -X -At -d $DB -c "select 'gps_guard=' || (to_regnamespace('gps_guard') is not null) || ' backup_040=' || (to_regnamespace('backup_040') is not null) || ' events=' || (select count(*) from public.attendance_events)"; }
fresh() { psql -X -q -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB template pksa_040_prodsim"; }
as_staff() { psql -X -At -d $DB -v ON_ERROR_STOP=1 -c "begin; set local role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"$1\",\"role\":\"authenticated\",\"aal\":\"aal1\"}', true); $2; commit;" 2>&1 | grep -v '^$' | tail -2; }
echo "##### A: ติดตั้งข้ามชุด 1"; fresh; run "apply ก่อน precheck (ต้อง STOP)" 040_2_apply.sql; st
echo "##### B: เส้นทางปกติ"; run precheck 040_1_precheck_backup.sql; st
run "precheck ซ้ำ (ข้าม backup)" 040_1_precheck_backup.sql
run apply 040_2_apply.sql; st
run "apply ซ้ำ (ต้อง STOP)" 040_2_apply.sql
run postcheck 040_3_postcheck.sql
echo "##### C: ใช้งานจริงจำลอง → postcheck → rollback (มีข้อมูล = เก็บไว้)"
ORG=$(psql -X -At -d $DB -c "select organization_id from public.profiles where id='00000000-0000-4000-a000-000000000006'")
as_staff 00000000-0000-4000-a000-000000000006 "insert into public.gps_fallback_requests(organization_id, event_type, error_code, attempts, platform, is_pwa, permission_state, work_type, reason, idempotency_key) values ('$ORG','CHECK_IN','TIMEOUT',3,'SAMSUNG_INTERNET',true,'granted','OFFICE','ทดสอบชุดติดตั้ง 040 บนฐานจำลอง','t040-key-1') returning 'ยื่นได้ status=' || (select status from public.correction_requests c where c.id = correction_request_id)"
psql -X -At -d $DB -c "select 'สรุปรายวัน=' || attendance_status from public.attendance_daily_summary where user_id='00000000-0000-4000-a000-000000000006' and work_date = (select work_date from public.gps_fallback_requests limit 1)"
run "postcheck หลังใช้งาน" 040_3_postcheck.sql
run rollback 040_9_rollback.sql; st
psql -X -At -d $DB -c "select 'หลัง rollback: ตาราง gps เก็บไว้=' || (to_regclass('public.gps_fallback_requests') is not null) || ' แถว=' || (select count(*) from public.gps_fallback_requests) || ' insert ได้?=' || has_any_column_privilege('authenticated','public.gps_fallback_requests','insert') || ' คำขอยัง=' || (select status from public.correction_requests where request_type='GPS_UNAVAILABLE' limit 1) || ' สรุปรายวัน=' || (select attendance_status from public.attendance_daily_summary where user_id='00000000-0000-4000-a000-000000000006' order by work_date desc limit 1)"
echo "##### D: ติดตั้ง → rollback ตอนยังว่าง (ลบตาราง) → ติดตั้งใหม่ได้"
fresh; run precheck 040_1_precheck_backup.sql >/dev/null; run apply 040_2_apply.sql >/dev/null; run rollback 040_9_rollback.sql
psql -X -At -d $DB -c "select 'ตาราง gps หลัง rollback=' || coalesce(to_regclass('public.gps_fallback_requests')::text,'ไม่มี')"
run "apply ใหม่หลัง rollback" 040_2_apply.sql; run "postcheck" 040_3_postcheck.sql | grep -c "ไม่ผ่าน"
echo "##### E: ฟังก์ชันใน Production ไม่ตรง Repository → precheck STOP"
fresh; psql -X -q -d $DB -c "create or replace function app.server_now() returns timestamptz language sql stable as \$\$ select now() \$\$"
run precheck 040_1_precheck_backup.sql; st
echo "##### F: ไม่มีตาราง device_passes → STOP"
fresh; psql -X -q -d $DB -c "alter table public.device_passes rename to device_passes_x"
run precheck 040_1_precheck_backup.sql; st
echo "##### G: ข้อมูลเดิมถูกแก้หลังติดตั้ง → postcheck ต้องไม่ผ่าน G13"
fresh; run precheck 040_1_precheck_backup.sql >/dev/null; run apply 040_2_apply.sql >/dev/null
psql -X -q -d $DB -c "alter table public.audit_logs disable trigger user; delete from public.audit_logs where id = (select id from public.audit_logs limit 1); alter table public.audit_logs enable trigger user"
run "postcheck (ต้องไม่ผ่าน G13)" 040_3_postcheck.sql | grep -E "G13|ไม่ผ่าน"

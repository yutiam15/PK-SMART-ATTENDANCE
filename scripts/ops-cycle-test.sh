#!/usr/bin/env bash
# ทดสอบชุดคำสั่ง SQL ของเจ้าของโครงการ (supabase/ops/set1–5 + restore) บนสำเนาฐานข้อมูล v1.0.0 ในเครื่อง
# ใช้: PGHOST=/tmp PGPORT=54329 PGUSER=postgres bash scripts/ops-cycle-test.sh [ฐานต้นแบบ v1.0.0]
set -uo pipefail
cd "$(dirname "$0")/.."
q="'"; SRC="${1:-pksa_v100clean}"; DB=pksa_opsrun; OPS=supabase/ops; FAILS=0
P() { psql -X -q -At -F ' | ' -d "$DB" "$@"; }
ok()  { echo "  PASS  $1"; }
bad() { echo "  FAIL  $1"; FAILS=$((FAILS+1)); }
expect() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }
run() { P -v ON_ERROR_STOP=1 -f "$OPS/$1" 2>&1; }

psql -X -q -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB template $SRC" >/dev/null
# Supabase จริงมี auth.mfa_factors เสมอ — เพิ่มให้สำเนา (ฐาน v1.0.0 ในเครื่องสร้างจาก stub รุ่นเก่า)
P -c "create table if not exists auth.mfa_factors(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, friendly_name text, factor_type text not null default 'totp', status text not null check (status in ('unverified','verified')), created_at timestamptz not null default now(), updated_at timestamptz not null default now())"
# ฐานตัวอย่างใช้รหัส D-DIR — เปลี่ยนเป็น DIR001 ให้ตรงกับ Production (เฉพาะสำเนาทดสอบ)
P -c "set session_replication_role = replica; update public.profiles set employee_code = 'DIR001' where employee_code = 'D-DIR'" >/dev/null
SNAP=$(P -c "select string_agg(t, ',' order by t) from (select relname||'='||(xpath('/row/n/text()', query_to_xml('select count(*) n from public.'||quote_ident(relname), false, true, '')))[1]::text t from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and relkind='r') x")
echo "ต้นแบบ: $SRC → $DB · แถวก่อนเริ่ม: $SNAP"

echo "== ชุดที่ 2 ก่อนชุดที่ 1 (ต้องหยุด)"
o=$(run set2_apply_v1.0.1.sql); expect "หยุดเมื่อยังไม่มีสำเนา" '[[ "$o" == *"STOP: ยังไม่มีสำเนา"* ]]'

echo "== ชุดที่ 1"
o=$(run set1_backup_and_precheck.sql); echo "$o" | sed 's/^/    /' | cut -c1-230
expect "แถว 00 สำเนาครบ ไม่ตรง 0" '[[ "$(grep "^00 " <<<"$o")" == *"ไม่ตรง 0"* ]]'
S100=$(grep -o "ผลที่ต้องได้: แถว 00.*แถว 07 = [^·]*·[^·]*·[^·]*" $OPS/set1_backup_and_precheck.sql | sed 's/.*แถว 07 = //; s/ *$//')
expect "แถว 07 = $S100" '[[ "$(grep "^07 " <<<"$o")" == *"| $S100"* ]]'
expect "แถว 08 ตรงกับ Repository" '[[ "$(grep "^08 " <<<"$o")" == *"(ไม่มี — ตรงกับ Repository)"* ]]'
o=$(run set1_backup_and_precheck.sql); expect "รันซ้ำ: ข้าม ไม่เขียนทับสำเนา" '[[ "$o" == *"ข้ามการสำรอง"* ]]'
expect "สำเนาไม่เปิดให้ anon/authenticated" '[[ "$(P -c "select count(*) from information_schema.role_table_grants where table_schema=${q}backup_v100${q} and grantee in (${q}anon${q},${q}authenticated${q},${q}PUBLIC${q})")" == 0 ]]'

echo "== ชุดที่ 2"
o=$(run set2_apply_v1.0.1.sql); echo "$o" | tail -1 | sed 's/^/    /'
expect "ติดตั้งสำเร็จ" '[[ "$o" == *"ติดตั้งสำเร็จ"* ]]'
o=$(run set2_apply_v1.0.1.sql); expect "รันซ้ำ: หยุด (ติดตั้งแล้ว)" '[[ "$o" == *"STOP: ฐานข้อมูลติดตั้ง v1.0.1 แล้ว"* ]]'

echo "== ชุดที่ 3"
o=$(run set3_postcheck.sql); echo "$o" | sed 's/^/    /' | cut -c1-200
expect "ไม่มี FAIL" '! grep -q "| FAIL |" <<<"$o"'
expect "PASS ครบ P01–P13 (15 แถวรวม P01b, P11b)" '[[ $(grep -c "| PASS |" <<<"$o") -ge 15 ]]'
expect "P01 ตรงทุกไบต์ 48/48" 'grep -q "^P01 .*ตรงทุกไบต์ 48/48" <<<"$o"'

echo "== ชุดที่ 4"
P -c "insert into auth.users(id, email) values ('00000000-0000-4000-a000-0000000000ad', 'it.admin@example.test') on conflict do nothing" >/dev/null 2>&1 || \
  P -c "insert into auth.users(id, email, raw_user_meta_data) values ('00000000-0000-4000-a000-0000000000ad', 'it.admin@example.test', '{}') on conflict do nothing"
o=$(run set4_bootstrap_system_admin_B.sql); expect "ยังไม่แก้ค่า → STOP" '[[ "$o" == *"STOP: ยังไม่ได้แก้"* ]]'
DIRMAIL=$(P -c "select email from public.profiles where employee_code='DIR001'")
sed "s/'ใส่อีเมลบัญชีผู้ดูแลระบบ'/'$DIRMAIL'/; s/'ใส่ชื่อ'/'ทดสอบ'/; s/'ใส่นามสกุล'/'ระบบ'/" $OPS/set4_bootstrap_system_admin_B.sql > /tmp/set4_dir.sql
o=$(P -v ON_ERROR_STOP=1 -f /tmp/set4_dir.sql 2>&1); expect "ใช้อีเมล DIR001 → STOP" '[[ "$o" == *"STOP: ทางเลือก B ต้องใช้บัญชีแยก"* ]]'
sed "s/'ใส่อีเมลบัญชีผู้ดูแลระบบ'/'nobody@example.test'/; s/'ใส่ชื่อ'/'ทดสอบ'/; s/'ใส่นามสกุล'/'ระบบ'/" $OPS/set4_bootstrap_system_admin_B.sql > /tmp/set4_x.sql
o=$(P -v ON_ERROR_STOP=1 -f /tmp/set4_x.sql 2>&1); expect "อีเมลไม่มีใน Auth → STOP" '[[ "$o" == *"STOP: ไม่พบอีเมล"* ]]'
sed "s/'ใส่อีเมลบัญชีผู้ดูแลระบบ'/' IT.Admin@example.test '/; s/'ใส่ชื่อ'/'ทดสอบ'/; s/'ใส่นามสกุล'/'ผู้ดูแล'/" $OPS/set4_bootstrap_system_admin_B.sql > /tmp/set4_ok.sql
o=$(P -v ON_ERROR_STOP=1 -f /tmp/set4_ok.sql 2>&1); echo "$o" | sed 's/^/    /'
expect "ADM001 = SYSTEM_ADMIN แยกจาก DIR001" '[[ "$o" == *"ADM001 | ACTIVE | EMPLOYEE, SYSTEM_ADMIN | ผู้ดูแลระบบ (ทางเลือก B) ✔"* ]]'
expect "DIR001 ไม่ได้รับ SYSTEM_ADMIN" '[[ "$o" == *"DIR001 | ACTIVE | EMPLOYEE, DIRECTOR | ผู้อำนวยการ"* ]]'
o=$(P -v ON_ERROR_STOP=1 -f /tmp/set4_ok.sql 2>&1); expect "รันซ้ำได้ (ไม่สร้างซ้ำ)" '[[ "$(P -c "select count(*) from public.user_roles r join public.profiles p on p.id=r.user_id where p.employee_code=${q}ADM001${q}")" == 2 ]]'
expect "บันทึก Audit ADMIN_BOOTSTRAP" '[[ "$(P -c "select count(*) >= 1 from public.audit_logs where action=${q}ADMIN_BOOTSTRAP${q}")" == t ]]'
o=$(run set3_postcheck.sql); expect "ชุดที่ 3 หลังชุดที่ 4: ไม่มี FAIL · P17 ไม่มีบัญชีถือ SYSTEM_ADMIN คู่ DIRECTOR" '! grep -q "| FAIL |" <<<"$o" && grep -q "P17.*SYSTEM_ADMIN · ถือคู่กับ DIRECTOR 0 บัญชี" <<<"$o"'

echo "== ทดสอบตัวป้องกัน MFA (ข้อ 1.4) บนฐานที่ติดตั้งแล้ว"
DIRID=$(P -c "select id from public.profiles where employee_code=${q}DIR001${q}")
o=$(P -c "set role authenticated; select set_config(${q}request.jwt.claims${q}, ${q}{\"sub\":\"$DIRID\",\"role\":\"authenticated\",\"aal\":\"aal2\"}${q}, false); select public.admin_update_settings(${q}{\"require_mfa_for_privileged\":true}${q}::jsonb)" 2>&1); echo "    $o" | cut -c1-250
expect "DIR001 เปิดบังคับ MFA ขณะยังไม่มีใครตั้ง → MFA_NOT_READY (ไม่เปลี่ยนค่า)" '[[ "$o" == *MFA_NOT_READY* ]] && [[ "$(P -c "select bool_or(require_mfa_for_privileged) from public.system_settings")" == f ]]'

echo "== ชุดที่ 5 (ย้อนกลับ) แล้วติดตั้งซ้ำ"
o=$(run set5_rollback_to_v1.0.0.sql); echo "$o" | grep -E "^(00|07|08) " | sed 's/^/    /' | cut -c1-230
expect "หลังย้อนกลับ แถว 07 = $S100" '[[ "$(grep "^07 " <<<"$o")" == *"| $S100"* ]]'
expect "หลังย้อนกลับ ไม่มีฟังก์ชัน DIFFERENT" '[[ "$(grep "^08 " <<<"$o")" == *"(ไม่มี — ตรงกับ Repository)"* ]]'
expect "หลังย้อนกลับ ADM001 และสิทธิ์ยังอยู่ (ไม่ลบข้อมูล)" '[[ "$(P -c "select count(*) from public.user_roles r join public.profiles p on p.id=r.user_id where p.employee_code=${q}ADM001${q}")" == 2 ]]'
o=$(run set2_apply_v1.0.1.sql); expect "ติดตั้งซ้ำหลังย้อนกลับได้" '[[ "$o" == *"ติดตั้งสำเร็จ"* ]]'
o=$(run set3_postcheck.sql); expect "ชุดที่ 3 หลังติดตั้งซ้ำ: ไม่มี FAIL" '! grep -q "| FAIL |" <<<"$o"'
expect "RLS เปิดทุกตาราง" '[[ "$(P -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=${q}public${q} and relkind=${q}r${q} and not relrowsecurity and relname<>${q}spatial_ref_sys${q}")" == 0 ]]'

echo "== กู้ข้อมูลจากสำเนา (จำลองข้อมูลหาย ด้วย superuser + session_replication_role=replica)"
P -c "set session_replication_role = replica; delete from public.attendance_events; delete from public.audit_logs where id <= 10; delete from public.privacy_notice_acknowledgements; delete from public.office_locations;" >/dev/null
o=$(run restore_1_preview.sql); echo "$o" | sed 's/^/    /'
expect "preview พบแถวหาย (Audit 10 แถว)" 'grep -q "^audit_logs | [0-9]* | [0-9]* | 10 | " <<<"$o"'
o=$(run restore_2_missing_rows.sql); echo "$o" | sed 's/^/    /'
expect "หลังกู้: หาย = 0 ทุกตาราง" '! awk -F" \\| " "\$4+0>0" <<<"$o" | grep -q .'
expect "ข้อมูลต้นฉบับ (ลงเวลา/Audit/พิกัด) ตรงกับสำเนาทุกแถว" '[[ "$(P -c "select (select count(*) from (select * from backup_v100.attendance_events except all select * from public.attendance_events) a) + (select count(*) from (select * from backup_v100.audit_logs except all select * from public.audit_logs) b) + (select count(*) from (select id,office_code,version,location,radius_m,is_confirmed from backup_v100.office_locations except all select id,office_code,version,location,radius_m,is_confirmed from public.office_locations) c)")" == 0 ]]'
expect "บันทึก Audit DATA_RESTORE" '[[ "$(P -c "select count(*) from public.audit_logs where action=${q}DATA_RESTORE${q}")" -ge 1 ]]'
expect "identity audit_logs ไม่ชนหลังกู้" 'P -c "insert into public.audit_logs(action, entity_type) values (${q}TEST${q},${q}x${q})" >/dev/null'
o=$(run restore_2_missing_rows.sql); expect "รันกู้ซ้ำ: ไม่เพิ่มซ้ำ" '[[ "$o" == *"ไม่มีแถวต้องกู้"* ]]'
o=$(run set3_postcheck.sql); expect "ชุดที่ 3 หลังกู้: P11/P11b PASS" 'grep -q "^P11 .*| PASS |" <<<"$o" && grep -q "^P11b .*| PASS |" <<<"$o"'

echo; [[ $FAILS == 0 ]] && echo "สรุป: ผ่านทั้งหมด" || echo "สรุป: FAIL $FAILS รายการ"
exit $FAILS

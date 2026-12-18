#!/usr/bin/env bash
# ทดสอบชุด SQL 042 (รุ่นมือถือ) บน Supabase Postgres 17.12 (image เดียวกับ Production) ด้วยบทบาท postgres (ไม่ใช่ superuser — เหมือน SQL Editor)
# ลำดับ: migration ของ main (มี 040/041 · ไม่มี 042) + seed → 042-1 → 042-2 → 042-3 → ทดลองลบ → 042-3 → 042-9 · ส่งทั้งไฟล์เป็นคำสั่งเดียว (psql -c) เหมือน SQL Editor
# ใช้: bash scripts/pg17-042-ops.sh [base-ref=origin/main] · ต้องมี docker
set -uo pipefail
cd "$(dirname "$0")/.."
BASE="${1:-origin/main}"; NAME="pksa-pg17-042"; PORT=54421
export PGPASSWORD=postgres
ADM="psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PORT -U supabase_admin -d postgres"
PG="psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PORT -U postgres -d postgres"
TMP=$(mktemp -d)
docker rm -f "$NAME" >/dev/null 2>&1
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=postgres -p $PORT:5432 supabase/postgres:17.12.0.006 >/dev/null
timeout 180 bash -c "until $ADM -Atc 'select 1' >/dev/null 2>&1; do sleep 3; done"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1; rm -rf "$TMP"; }
trap cleanup EXIT
echo "== $($ADM -Atc "select version()" | cut -c1-40) · postgres superuser=$($ADM -Atc "select rolsuper from pg_roles where rolname='postgres'")"
sed -n '/^\$ADM <<.SQL.$/,/^SQL$/p' scripts/pg17-supabase-repro.sh | sed '1d;$d' | $ADM
git archive "$BASE" supabase/migrations supabase/seed | tar -x -C "$TMP"
test -f "$TMP/supabase/migrations/20261218000100_field_audit_exemption.sql" || { echo "FAIL: base ไม่มี 041"; exit 1; }
test ! -f "$TMP/supabase/migrations/20261219000100_director_remove.sql" || { echo "FAIL: base มี 042"; exit 1; }
for f in "$TMP"/supabase/migrations/*.sql "$TMP"/supabase/seed/*.sql; do $PG -f "$f" >/dev/null || { echo "FAIL: $f"; exit 1; }; done
echo "== ติดตั้ง $BASE ($(git rev-parse --short "$BASE")) แล้ว"
run() { echo "== $1"; $PG -At -F ' | ' -c "$(cat supabase/ops/042/mobile/$2)" 2>&1 | grep -v '^NOTICE'; echo "   exit=${PIPESTATUS[0]}"; }
run "042-1" 042_1_precheck_backup.sql
run "042-2" 042_2_apply.sql
run "042-3" 042_3_postcheck.sql
echo "== ทดลองลบ (บทบาท authenticated ผ่าน RLS เหมือน PostgREST): ผอ.สาธิต ลบรายชื่อที่ยังไม่มีข้อมูล · ลบรายชื่อที่มีการรับทราบประกาศแล้ว · ลบพิกัดซ้ำ"
$ADM -c "insert into public.privacy_notice_acknowledgements(organization_id, user_id, notice_version) values ('10000000-0000-4000-a000-000000000001','00000000-0000-4000-a000-000000000005','1.0.0-draft')" >/dev/null
$ADM -c "insert into public.office_locations(organization_id, office_code, name, latitude, longitude, location, radius_m, version, effective_from, is_confirmed, confirmed_by, confirmed_at, created_by) values ('10000000-0000-4000-a000-000000000001','DUP-HQ','สำนักงานซ้ำ (สมมติ)',14.95,100.40, extensions.st_setsrid(extensions.st_makepoint(100.40,14.95),4326)::extensions.geography,150,1,'2026-01-01',true,'00000000-0000-4000-a000-000000000001',now(),'00000000-0000-4000-a000-000000000001')" >/dev/null
for t in "PERSON','00000000-0000-4000-a000-000000000006" "PERSON','00000000-0000-4000-a000-000000000005" "OFFICE','$($ADM -Atc "select id from public.office_locations where office_code='DUP-HQ'")" "OFFICE','30000000-0000-4000-a000-000000000001"; do
  $PG -At -F ' | ' 2>&1 <<SQL | grep -v '^$' | sed 's/^/   /'
begin; set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated","aal":"aal2"}',true) is not null and set_config('request.jwt.claim.sub','00000000-0000-4000-a000-000000000002',true) is not null as x \\gset
insert into public.director_removals(organization_id,target_kind,target_id,reason) values ('10000000-0000-4000-a000-000000000001','$t','ทดสอบบน PG17') returning target_kind, result_mode, result_message;
commit;
SQL
done
echo "   auth.users ของรายชื่อที่ลบถาวร: $($ADM -Atc "select count(*) from auth.users where id='00000000-0000-4000-a000-000000000006'") แถว · รายชื่อที่นำออก: $($ADM -Atc "select status||' removed='||(removed_at is not null) from public.profiles where id='00000000-0000-4000-a000-000000000005'")"
run "042-3 หลังทดลองลบ" 042_3_postcheck.sql
echo "== สรุป: แถวไม่ผ่านในชุด 042-3 = $($PG -At -F ' | ' -c "$(cat supabase/ops/042/mobile/042_3_postcheck.sql)" | grep -c '| ไม่ผ่าน |')"
run "042-9 (rollback)" 042_9_rollback.sql
echo "== หลัง rollback: director_ops=$($PG -Atc "select to_regnamespace('director_ops') is not null") · backup_042=$($PG -Atc "select to_regnamespace('backup_042') is not null") · field_audit=$($PG -Atc "select to_regnamespace('field_audit') is not null") · gps_guard=$($PG -Atc "select to_regnamespace('gps_guard') is not null")"

#!/usr/bin/env bash
# ทดสอบชุด SQL 043 (รุ่นมือถือ) บน Supabase Postgres 17.12 (image เดียวกับ Production) ด้วยบทบาท postgres (ไม่ใช่ superuser — เหมือน SQL Editor)
# ลำดับ: migration ของ main (มี 040/041 · ไม่มี 043) + seed → 043-1 → 043-2 → 043-3 → ทดลองลบ → 043-3 → 043-9 · ส่งทั้งไฟล์เป็นคำสั่งเดียว (psql -c) เหมือน SQL Editor
# ใช้: bash scripts/pg17-043-ops.sh [base-ref=origin/main] · ต้องมี docker
set -uo pipefail
cd "$(dirname "$0")/.."
BASE="${1:-7d25490eca64174fcbd6878c9e8f582ac03ccc86}"; NAME="pksa-pg17-043"; PORT=54422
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
test -f "$TMP/supabase/migrations/20261219000100_director_remove.sql" || { echo "FAIL: base ไม่มี 042"; exit 1; }
test ! -f "$TMP/supabase/migrations/20261220000100_overtime.sql" || { echo "FAIL: base มี OT"; exit 1; }
for f in "$TMP"/supabase/migrations/*.sql "$TMP"/supabase/seed/*.sql; do $PG -f "$f" >/dev/null || { echo "FAIL: $f"; exit 1; }; done
echo "== ติดตั้ง $BASE ($(git rev-parse --short "$BASE")) แล้ว"
run() { echo "== $1"; $PG -At -F ' | ' -c "$(cat supabase/ops/043/mobile/$2)" 2>&1 | grep -v '^NOTICE'; echo "   exit=${PIPESTATUS[0]}"; }
run "043-1" 043_1_precheck_backup.sql
run "043-2" 043_2_apply.sql
run "043-3" 043_3_postcheck.sql
run "043-9 (ยังไม่มีข้อมูล OT → ถอดได้)" 043_9_rollback.sql
run "043-2 ติดตั้งใหม่" 043_2_apply.sql
echo "== ทดลองใช้ (บทบาท authenticated ผ่าน RLS เหมือน PostgREST): ผอ.สาธิตสร้างคำสั่ง OT ได้ · เจ้าหน้าที่สร้างไม่ได้ · anon อ่านไม่ได้"
for who in 00000000-0000-4000-a000-000000000002 00000000-0000-4000-a000-000000000004; do
  $PG -At -F ' | ' 2>&1 <<SQL | grep -v '^$' | sed 's/^/   /'
begin; set local role authenticated;
select set_config('request.jwt.claims','{"sub":"$who","role":"authenticated","aal":"aal2"}',true) is not null and set_config('request.jwt.claim.sub','$who',true) is not null as x \\gset
insert into public.ot_orders(organization_id,title,order_ref) values ('10000000-0000-4000-a000-000000000001','งานเร่งด่วน (สาธิต)','ที่ สาธิต 1/2569') returning 'สร้างคำสั่ง OT ได้';
commit;
SQL
done
echo "   anon: $($PG -At -c "set role anon; select count(*) from public.ot_orders" 2>&1 | head -1)"
run "043-9 หลังมีข้อมูล (ควร STOP ไม่ถอดสิ่งใด)" 043_9_rollback.sql
run "043-3 หลังทดลองใช้" 043_3_postcheck.sql
echo "== สรุป: แถวไม่ผ่านในชุด 043-3 = $($PG -At -F ' | ' -c "$(cat supabase/ops/043/mobile/043_3_postcheck.sql)" | grep -c '| ไม่ผ่าน |')"
echo "== สถานะท้าย: ot=$($PG -Atc "select to_regnamespace('ot') is not null") · backup_043=$($PG -Atc "select to_regnamespace('backup_043') is not null") · director_ops=$($PG -Atc "select to_regnamespace('director_ops') is not null") · gps_guard=$($PG -Atc "select to_regnamespace('gps_guard') is not null")"

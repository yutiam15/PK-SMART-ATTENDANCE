#!/usr/bin/env bash
# ทดสอบชุด SQL 041 (รุ่นมือถือ) บน Supabase Postgres 17.12 (image เดียวกับ Production) ด้วยบทบาท postgres (ไม่ใช่ superuser — เหมือน SQL Editor)
# ลำดับ: migration ของ main (มี 040 · ไม่มี 039/041) + seed → 041-1 → 041-2 → 041-3 → 041-9 · ส่งทั้งไฟล์เป็นคำสั่งเดียว (psql -c) เหมือน SQL Editor
# ใช้: bash scripts/pg17-040-ops.sh [base-ref=origin/main] · ต้องมี docker
set -uo pipefail
cd "$(dirname "$0")/.."
BASE="${1:-origin/main}"; NAME="pksa-pg17-041"; PORT=54420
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
test -f "$TMP/supabase/migrations/20261217000100_gps_fallback.sql" || { echo "FAIL: base ไม่มี 040"; exit 1; }
test ! -f "$TMP/supabase/migrations/20261218000100_field_audit_exemption.sql" || { echo "FAIL: base มี 041"; exit 1; }
for f in "$TMP"/supabase/migrations/*.sql "$TMP"/supabase/seed/*.sql; do $PG -f "$f" >/dev/null || { echo "FAIL: $f"; exit 1; }; done
echo "== ติดตั้ง $BASE ($(git rev-parse --short "$BASE")) แล้ว"
run() { echo "== $1"; $PG -At -F ' | ' -c "$(cat supabase/ops/041/mobile/$2)" 2>&1 | grep -v '^NOTICE'; echo "   exit=${PIPESTATUS[0]}"; }
run "041-1" 041_1_precheck_backup.sql
run "041-2" 041_2_apply.sql
run "041-3" 041_3_postcheck.sql
echo "== สรุป: แถวไม่ผ่านในชุด 041-3 = $($PG -At -F ' | ' -c "$(cat supabase/ops/041/mobile/041_3_postcheck.sql)" | grep -c '| ไม่ผ่าน |')"
run "041-9 (rollback)" 041_9_rollback.sql
echo "== หลัง rollback: field_audit=$($PG -Atc "select to_regnamespace('field_audit') is not null") · backup_041=$($PG -Atc "select to_regnamespace('backup_041') is not null") · gps_guard=$($PG -Atc "select to_regnamespace('gps_guard') is not null")"

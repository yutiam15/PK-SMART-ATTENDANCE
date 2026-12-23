#!/usr/bin/env bash
# ทดสอบ tests/integration/vip_isolation.test.ts บน Supabase Postgres 17.12 (image เดียวกับ Production) — container ชั่วคราว ไม่แตะ Production
# ติดตั้ง migration + seed ของ commit ปัจจุบันด้วยบทบาท postgres (เหมือน SQL Editor) แล้วรันชุดทดสอบ (บทบาท authenticated/anon ผ่าน RLS)
# ใช้: bash scripts/pg17-vip-isolation.sh · ต้องมี docker
set -uo pipefail
cd "$(dirname "$0")/.."
NAME="pksa-pg17-vip"; PORT=54424
export PGPASSWORD=postgres
ADM="psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PORT -U supabase_admin -d postgres"
PG="psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PORT -U postgres -d postgres"
docker rm -f "$NAME" >/dev/null 2>&1
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=postgres -p $PORT:5432 supabase/postgres:17.12.0.006 >/dev/null
timeout 180 bash -c "until $ADM -Atc 'select 1' >/dev/null 2>&1; do sleep 3; done"
trap 'docker rm -f "$NAME" >/dev/null 2>&1' EXIT
echo "== $($ADM -Atc "select version()" | cut -c1-40) · commit $(git rev-parse --short HEAD)"
sed -n '/^\$ADM <<.SQL.$/,/^SQL$/p' scripts/pg17-supabase-repro.sh | sed '1d;$d' | $ADM
for f in supabase/migrations/*.sql supabase/seed/*.sql; do $PG -f "$f" >/dev/null || { echo "FAIL: $f"; exit 1; }; done
echo "== ติดตั้ง migration $(ls supabase/migrations/*.sql | wc -l) ไฟล์ + seed แล้ว"
PGHOST=127.0.0.1 PGPORT=$PORT PGUSER=supabase_admin PKSA_PG17=1 npx vitest run tests/integration/vip_isolation.test.ts --reporter=verbose 2>&1 | grep -E "✓|×|Test Files|Tests |Error|expected" 
exit "${PIPESTATUS[0]}"

#!/usr/bin/env bash
# จำลองการติดตั้งบน Supabase Postgres 17.12 + PostGIS 3.3.7 (image supabase/postgres:17.12.0.006 = รุ่นเดียวกับ Production)
# ลำดับเหมือน Production: migration v1.0.0 (commit 8a8c5df) → ชุดที่ 1 → ชุดที่ 2 → ชุดที่ 3 · รันด้วย role postgres (เหมือน SQL Editor)
# ใช้: bash scripts/pg17-supabase-repro.sh <mode>   mode = lf (ไฟล์ตาม Repository) | crlf (จำลองข้อความถูกแปลงเป็น CRLF ระหว่างคัดลอก)
#      ต้องมี docker · ใช้พอร์ต 54418 ชั่วคราว แล้วลบ container ทิ้ง
set -uo pipefail
cd "$(dirname "$0")/.."
MODE="${1:-lf}"; NAME="pksa-pg17-$MODE"; PORT=54418
export PGPASSWORD=postgres
ADM="psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PORT -U supabase_admin -d postgres"
PG="psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PORT -U postgres -d postgres"
TMP=$(mktemp -d)
docker rm -f "$NAME" >/dev/null 2>&1
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=postgres -p $PORT:5432 supabase/postgres:17.12.0.006 >/dev/null
timeout 180 bash -c "until $ADM -Atc 'select 1' >/dev/null 2>&1; do sleep 3; done"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1; rm -rf "$TMP"; }
trap cleanup EXIT

echo "== สภาพแวดล้อม: $($ADM -Atc "select version()" | cut -c1-40) · PostGIS $($ADM -Atc "select default_version from pg_available_extensions where name='postgis'") · โหมดข้อความ = $MODE"
# ส่วนที่บริการ Auth ของ Supabase สร้างให้บน Production (image ฐานข้อมูลอย่างเดียวยังไม่มี) — ทดสอบเท่านั้น
$ADM <<'SQL'
create extension if not exists postgis with schema extensions;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant execute on function auth.jwt() to anon, authenticated, service_role, postgres;
create table if not exists auth.mfa_factors(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  friendly_name text, factor_type text not null default 'totp', status text not null check (status in ('unverified','verified')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
grant select on auth.mfa_factors to postgres;
insert into auth.users(id, email) values
 ('00000000-0000-4000-a000-000000000001','admin@demo.pksa.invalid'),('00000000-0000-4000-a000-000000000002','director@demo.pksa.invalid'),
 ('00000000-0000-4000-a000-000000000003','hr@demo.pksa.invalid'),('00000000-0000-4000-a000-000000000004','staff1@demo.pksa.invalid'),
 ('00000000-0000-4000-a000-000000000005','staff2@demo.pksa.invalid'),('00000000-0000-4000-a000-000000000006','staff3@demo.pksa.invalid'),
 ('00000000-0000-4000-a000-000000000099','other-org@demo.pksa.invalid') on conflict do nothing;
SQL
# v1.0.0 ตามที่ติดตั้งบน Production เดิม (migration + seed ของ commit 8a8c5df)
git archive 8a8c5df supabase/migrations supabase/seed | tar -x -C "$TMP"
for f in "$TMP"/supabase/migrations/*.sql "$TMP"/supabase/seed/*.sql; do $PG -f "$f" >/dev/null || { echo "FAIL: $f"; exit 1; }; done
echo "== ติดตั้ง v1.0.0 แล้ว"

conv() { if [ "$MODE" = crlf ]; then sed 's/$/\r/' "$1"; else cat "$1"; fi; }
echo "== ชุดที่ 1"; conv supabase/ops/set1_backup_and_precheck.sql > "$TMP/s1.sql"
$PG -At -F ' | ' -f "$TMP/s1.sql" | grep -E "^(00|01|07|08) "
echo "== ชุดที่ 2"; conv supabase/ops/set2_apply_v1.0.1.sql > "$TMP/s2.sql"
$PG -At -F ' | ' -f "$TMP/s2.sql" | tail -1
echo "== ชุดที่ 3"; conv supabase/ops/set3_postcheck.sql > "$TMP/s3.sql"
$PG -At -F ' | ' -f "$TMP/s3.sql" > "$TMP/post.txt"; cat "$TMP/post.txt"
if [ -f supabase/ops/diag_p01_functions.sql ]; then  # ชุดวินิจฉัยก็ผ่านการคัดลอกแบบเดียวกัน (โหมด crlf)
  echo "== ชุดวินิจฉัย P01 (อ่านอย่างเดียว)"; conv supabase/ops/diag_p01_functions.sql > "$TMP/diag.sql"
  $PG -At -F ' | ' -f "$TMP/diag.sql"
fi
FAILS=$(grep -c "| FAIL |" "$TMP/post.txt"); echo "== สรุป: แถว FAIL ในชุดที่ 3 = $FAILS"

#!/usr/bin/env bash
# สร้างฐานข้อมูลจำลองสำหรับทดสอบเครื่องมือสำรองข้อมูล (tools/backup) — ข้อมูลสมมติเท่านั้น ไม่เกี่ยวกับ Production
# ใช้ image เดียวกับ Production: supabase/postgres:17.12.0.006 (PostgreSQL 17.12 + PostGIS 3.3.7)
#   bash scripts/backup-sim-pg17.sh prod  <ชื่อ container> <พอร์ต>   → ฐานแบบ Production หลังทำชุดที่ 1–4 (มี backup_v100, ผู้ใช้ Auth, MFA)
#   bash scripts/backup-sim-pg17.sh empty <ชื่อ container> <พอร์ต>   → ฐานว่างแบบ Supabase Project ใหม่ (ตาราง Auth ว่าง) สำหรับทดสอบกู้คืน
#   bash scripts/backup-sim-pg17.sh rm    <ชื่อ container>
# รหัสผ่านของ container ทดสอบ = $SIM_PW (ค่าเริ่มต้น postgres · ใช้เฉพาะเครื่องทดสอบ)
set -euo pipefail
cd "$(dirname "$0")/.."
KIND="$1"; NAME="$2"; PORT="${3:-54430}"
SIM_PW="${SIM_PW:-postgres}"
export PGPASSWORD="$SIM_PW" PGOPTIONS="-c client_min_messages=warning"
if [ "$KIND" = rm ]; then docker rm -f "$NAME" >/dev/null 2>&1 || true; exit 0; fi
ADM="psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PORT -U supabase_admin -d postgres"
PG="psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PORT -U postgres -d postgres"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_PASSWORD="$SIM_PW" -p "$PORT:5432" supabase/postgres:17.12.0.006 >/dev/null
timeout 180 bash -c "until $ADM -Atc 'select 1' >/dev/null 2>&1; do sleep 2; done"

# ตาราง Auth ที่บริการ Auth ของ Supabase สร้างบน Project จริง (image ฐานข้อมูลมีเฉพาะบางตาราง) — โครงสร้างย่อเพื่อทดสอบ
$ADM <<'SQL'
create extension if not exists postgis with schema extensions;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant execute on function auth.jwt() to anon, authenticated, service_role, postgres;
create table if not exists auth.identities(id uuid primary key default gen_random_uuid(), provider_id text not null, user_id uuid not null references auth.users(id) on delete cascade,
  identity_data jsonb not null, provider text not null, last_sign_in_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now(),
  email text generated always as (lower(identity_data->>'email')) stored, unique(provider_id, provider));
create table if not exists auth.mfa_factors(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  friendly_name text, factor_type text not null default 'totp', status text not null check (status in ('unverified','verified')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), secret text);
create table if not exists auth.sessions(id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, created_at timestamptz default now(), aal text);
create table if not exists auth.mfa_challenges(id uuid primary key, factor_id uuid not null references auth.mfa_factors(id) on delete cascade, created_at timestamptz not null default now());
create table if not exists auth.mfa_amr_claims(id uuid primary key, session_id uuid not null references auth.sessions(id) on delete cascade, authentication_method text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists auth.one_time_tokens(id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, token_type text not null, token_hash text not null, relates_to text not null, created_at timestamptz not null default now());
create table if not exists auth.flow_state(id uuid primary key, user_id uuid, auth_code text not null, created_at timestamptz default now());
grant all on all tables in schema auth to postgres;
SQL
if [ "$KIND" = empty ]; then echo "พร้อม: $NAME (ฐานว่างแบบ Project ใหม่) พอร์ต $PORT"; exit 0; fi

$ADM <<'SQL'
insert into auth.users(instance_id, id, aud, role, email, encrypted_password, confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
 ('00000000-0000-0000-0000-000000000000','00000000-0000-4000-a000-000000000001','authenticated','authenticated','admin@demo.pksa.invalid','$2a$10$abcdefghijklmnopqrstuuJ8yX2nqO0VdQm2zv2v0qQe7x7s1bq4G',now(),'{"provider":"email"}','{}',now(),now()),
 ('00000000-0000-0000-0000-000000000000','00000000-0000-4000-a000-000000000002','authenticated','authenticated','director@demo.pksa.invalid','$2a$10$abcdefghijklmnopqrstuuJ8yX2nqO0VdQm2zv2v0qQe7x7s1bq4G',now(),'{"provider":"email"}','{}',now(),now()),
 ('00000000-0000-0000-0000-000000000000','00000000-0000-4000-a000-000000000003','authenticated','authenticated','hr@demo.pksa.invalid',null,now(),'{}','{}',now(),now()),
 ('00000000-0000-0000-0000-000000000000','00000000-0000-4000-a000-000000000004','authenticated','authenticated','staff1@demo.pksa.invalid',null,now(),'{}','{}',now(),now()),
 ('00000000-0000-0000-0000-000000000000','00000000-0000-4000-a000-000000000005','authenticated','authenticated','staff2@demo.pksa.invalid',null,now(),'{}','{}',now(),now()),
 ('00000000-0000-0000-0000-000000000000','00000000-0000-4000-a000-000000000006','authenticated','authenticated','staff3@demo.pksa.invalid',null,now(),'{}','{}',now(),now()),
 ('00000000-0000-0000-0000-000000000000','00000000-0000-4000-a000-000000000099','authenticated','authenticated','other-org@demo.pksa.invalid',null,now(),'{}','{}',now(),now()),
 ('00000000-0000-0000-0000-000000000000','00000000-0000-4000-a000-0000000000ad','authenticated','authenticated','it.admin@demo.pksa.invalid',null,now(),'{}','{}',now(),now());
insert into auth.identities(provider_id, user_id, identity_data, provider)
  select id::text, id, jsonb_build_object('sub', id::text, 'email', email), 'email' from auth.users;
insert into auth.mfa_factors(user_id, friendly_name, status, secret) values
  ('00000000-0000-4000-a000-000000000002','โทรศัพท์ผู้อำนวยการ','verified','SIMULATEDSECRET1'),
  ('00000000-0000-4000-a000-000000000002','อุปกรณ์สำรอง','verified','SIMULATEDSECRET2');
insert into auth.sessions(id, user_id, aal) values ('11111111-1111-4111-8111-111111111111','00000000-0000-4000-a000-000000000002','aal2');
insert into auth.refresh_tokens(instance_id, token, user_id, revoked) values
  ('00000000-0000-0000-0000-000000000000', 'simulated-token', '00000000-0000-4000-a000-000000000002', false);
insert into auth.audit_log_entries(instance_id, id, payload, created_at)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), '{"action":"login"}', now());
SQL

# v1.0.0 (commit 8a8c5df) → ชุดที่ 1 → 2 → 3 → 4 ตามคู่มือเจ้าของโครงการ (รันด้วย role postgres เหมือน SQL Editor)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
git archive 8a8c5df supabase/migrations supabase/seed | tar -x -C "$TMP"
for f in "$TMP"/supabase/migrations/*.sql "$TMP"/supabase/seed/*.sql; do $PG -f "$f" >/dev/null; done
for s in set1_backup_and_precheck set2_apply_v1.0.1 set3_postcheck; do $PG -f "supabase/ops/$s.sql" >/dev/null; done
sed "s/'ใส่อีเมลบัญชีผู้ดูแลระบบ'/'it.admin@demo.pksa.invalid'/; s/'ใส่ชื่อ'/'ผู้ดูแล'/; s/'ใส่นามสกุล'/'ทดสอบ'/" \
  supabase/ops/set4_bootstrap_system_admin_B.sql > "$TMP/set4.sql"
# ข้อมูลตัวอย่างใช้รหัสอื่น — ตั้งรหัสผู้อำนวยการเป็น DIR001 เหมือน Production (เฉพาะฐานทดสอบ)
$PG -c "update public.profiles set employee_code = 'DIR001' where id = '00000000-0000-4000-a000-000000000002'" >/dev/null
$PG -f "$TMP/set4.sql" >/dev/null
FAILS=$($PG -At -F ' | ' -f supabase/ops/set3_postcheck.sql | grep -c "| FAIL |" || true)
echo "พร้อม: $NAME (จำลอง Production หลังชุดที่ 1–4 · ชุดที่ 3 FAIL = $FAILS) พอร์ต $PORT"

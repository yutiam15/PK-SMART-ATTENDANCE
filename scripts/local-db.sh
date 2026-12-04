#!/usr/bin/env bash
# สร้างฐานข้อมูลทดสอบในเครื่อง (PostgreSQL 15+ และ PostGIS 3) แล้วนำเข้า migration + demo seed
# ใช้: PGHOST=/tmp PGPORT=54329 PGUSER=postgres bash scripts/local-db.sh [dbname]
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${1:-pksa_test}"
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
run() { psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$1"; }
run supabase/local/00_supabase_stub.sql
for f in supabase/migrations/*.sql; do run "$f"; done
run supabase/local/10_demo_auth_users.sql
for f in supabase/seed/*.sql; do run "$f"; done
echo "OK: $DB พร้อมใช้งาน"

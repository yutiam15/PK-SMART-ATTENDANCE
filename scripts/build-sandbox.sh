#!/usr/bin/env bash
# สร้าง build "Sandbox" สำหรับทดสอบบนโทรศัพท์จริง (คำสั่ง 040/2569) — Backend จำลองในเบราว์เซอร์ ไม่เชื่อม Supabase/Production
# ใช้: bash scripts/build-sandbox.sh <base-path เช่น /pksa-040-sandbox/> <out-dir>
set -euo pipefail
BASE="${1:-/pksa-040-sandbox/}"; OUT="${2:-dist-sandbox}"
VITE_SUPABASE_URL=https://sandbox.pksa.invalid \
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_sandbox_local_only \
VITE_APP_ENV=sandbox VITE_BASE_PATH="$BASE" npx vite build --outDir "$OUT" --emptyOutDir
node scripts/check-sandbox-excluded.mjs "$OUT" --expect-present
node scripts/scan-secrets.mjs "$OUT"
# ห้ามค้นหา/จัดทำดัชนี (ไม่ใช่ระบบจริง)
printf 'User-agent: *\nDisallow: /\n' > "$OUT/robots.txt"
echo "OK: $OUT (base $BASE)"

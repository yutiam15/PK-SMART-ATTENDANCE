#!/usr/bin/env bash
# ตรวจระบบที่ใช้งานจริงแบบอ่านอย่างเดียว (smoke test) — ไม่ล็อกอิน ไม่สร้าง/แก้/ลบข้อมูลใด ๆ
# ใช้หลัง Deploy (CI เรียกอัตโนมัติ) หรือรันเองได้:
#   SITE=https://yutiam15.github.io/PK-SMART-ATTENDANCE SUPABASE_URL=https://<ref>.supabase.co \
#   SUPABASE_KEY=<publishable key (ค่าสาธารณะ)> EXPECT_VERSION=1.0.1 [EXPECT_EDGE=1] bash scripts/prod-smoke.sh
# การเรียก RPC ใช้ HTTP GET เท่านั้น: PostgREST รัน GET ใน transaction แบบ read-only จึงเขียนข้อมูลไม่ได้แม้มีสิทธิ์
set -uo pipefail
: "${SITE:?}" "${SUPABASE_URL:?}" "${SUPABASE_KEY:?}"
EXPECT_VERSION="${EXPECT_VERSION:-}"; EXPECT_EDGE="${EXPECT_EDGE:-0}"
ORIGIN=$(printf '%s' "$SITE" | sed -E 's#^(https?://[^/]+).*#\1#')
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
fails=0; n=0
ok()   { n=$((n+1)); printf 'PASS | %s | %s\n' "$1" "$2"; }
bad()  { n=$((n+1)); fails=$((fails+1)); printf 'FAIL | %s | %s\n' "$1" "$2"; }
info() { printf 'INFO | %s | %s\n' "$1" "$2"; }
get()  { curl -sS -m 30 --retry 2 "$@"; }

# 1) เว็บไซต์
ver=$(get "$SITE/version.json?nocache=$RANDOM" || true)
info "S01 version.json" "$ver"
if [ -n "$EXPECT_VERSION" ]; then
  printf '%s' "$ver" | grep -q "\"version\":\"$EXPECT_VERSION\"" && ok S01 "เวอร์ชันที่เผยแพร่ = $EXPECT_VERSION" || bad S01 "เวอร์ชันที่เผยแพร่ไม่ใช่ $EXPECT_VERSION"
fi
get "$SITE/" -o "$TMP/index.html" || true
js=$(grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' "$TMP/index.html" | head -1)
if [ -n "$js" ] && get "$SITE/$js" -o "$TMP/app.js"; then
  grep -q "$SUPABASE_URL" "$TMP/app.js" && ok S02 "หน้าเว็บเชื่อม Supabase จริง ($SUPABASE_URL)" || bad S02 "หน้าเว็บไม่มี URL ของ Supabase (ยังเป็น Demo/ไม่ได้ตั้งค่า)"
  # S03: build โหมด demo แสดงแถบ DEMO เสมอ (ไม่มีเงื่อนไข) · build จริงแสดงเฉพาะเมื่อหน่วยงาน is_demo (มี && นำหน้า)
  #      ชื่อคลาส demo-ribbon จึงมีในไฟล์เสมอ — ตรวจที่ "เงื่อนไข" แทนการค้นชื่อคลาส
  if ! grep -q 'demo-ribbon' "$TMP/app.js"; then ok S03 "ไม่มีโหมดสาธิต (DEMO)"
  elif grep -qE '&&\(0,[A-Za-z_$][A-Za-z0-9_$]*\.jsxs?\)\(`div`,\{className:`demo-ribbon' "$TMP/app.js"; then ok S03 "ไม่ใช่ build โหมดสาธิต (แถบ DEMO แสดงเฉพาะหน่วยงานสาธิต)"
  else bad S03 "เป็น build โหมดสาธิต (DEMO) — แถบ DEMO แสดงทุกหน้า"; fi
  # S04: ค้น "ค่าคีย์จริง" ไม่ใช่คำว่า service_role (แอปและ supabase-js มีข้อความ/โค้ดตรวจกันคีย์ลับอยู่แล้ว)
  leak=""
  grep -qE 'sb_secret_[A-Za-z0-9_-]{16,}' "$TMP/app.js" && leak="sb_secret"
  for j in $(grep -oE 'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}' "$TMP/app.js" | sort -u); do
    pl=$(printf '%s' "$j" | cut -d. -f2 | tr '_-' '/+'); while [ $(( ${#pl} % 4 )) -ne 0 ]; do pl="$pl="; done
    printf '%s' "$pl" | base64 -d 2>/dev/null | grep -q '"role" *: *"service_role"' && leak="$leak service_role-JWT"
  done
  [ -n "$leak" ] && bad S04 "พบคีย์ลับในหน้าเว็บ:$leak" || ok S04 "ไม่พบค่า Secret key / service_role JWT ในหน้าเว็บ"
else bad S02 "โหลด JavaScript หลักของหน้าเว็บไม่ได้"; fi
code=$(curl -s -m 30 -o /dev/null -w '%{http_code}' "$SITE/sw.js"); [ "$code" = 200 ] && ok S05 "Service Worker เผยแพร่อยู่ (sw.js 200)" || bad S05 "sw.js → HTTP $code"
code=$(curl -s -m 30 -o /dev/null -w '%{http_code}' "$SITE/manifest.webmanifest"); [ "$code" = 200 ] && ok S06 "PWA manifest 200" || bad S06 "manifest → HTTP $code"

# 2) Supabase Auth (ค่าสาธารณะ)
st=$(get -H "apikey: $SUPABASE_KEY" "$SUPABASE_URL/auth/v1/settings" || true)
printf '%s' "$st" | grep -q '"email":true' && ok A01 "Auth: เข้าสู่ระบบด้วยอีเมลเปิดอยู่" || bad A01 "Auth settings อ่านไม่ได้/ไม่มี email provider"
printf '%s' "$st" | grep -q '"disable_signup":true' && ok A02 "Auth: ปิดการสมัครสมาชิกเอง" || bad A02 "Auth: ยังเปิดให้สมัครสมาชิกเองได้ (ต้องปิด Allow new users to sign up)"
printf '%s' "$st" | grep -q '"anonymous_users":false' && ok A03 "Auth: ปิดผู้ใช้นิรนาม" || bad A03 "Auth: เปิดผู้ใช้นิรนาม"

# 3) ผู้ไม่ได้เข้าสู่ระบบ (anon) ต้องถูกปฏิเสธทุกตารางและทุก RPC
tables="profiles user_roles attendance_events attendance_attempts attendance_daily_summary correction_requests approval_records audit_logs office_locations province_boundaries system_settings organizations leave_records leave_requests holidays work_groups work_assignments privacy_notice_acknowledgements device_binding_settings user_devices device_challenges device_passes device_security_events kiosk_devices kiosk_pins kiosk_settings"
open=""; for t in $tables; do
  r=$(get -H "apikey: $SUPABASE_KEY" "$SUPABASE_URL/rest/v1/$t?select=*&limit=1" || true)
  # ตารางเครื่องกลาง (คำสั่ง 032): ก่อนรัน SQL ติดตั้งจะยังไม่มีตาราง (PGRST205) = ไม่มีข้อมูลรั่ว · หลังติดตั้งต้องได้ 42501
  case "$t" in kiosk_*) printf '%s' "$r" | grep -qE '"code":"(42501|PGRST205)"' && continue ;; esac
  printf '%s' "$r" | grep -q '"code":"42501"' || open="$open $t"
done
[ -z "$open" ] && ok R01 "anon อ่านตารางไม่ได้ทั้ง $(echo $tables | wc -w) ตาราง" || bad R01 "anon อ่านได้/ไม่ถูกปฏิเสธ:$open"
rpcs="get_my_status list_pending_approvals acknowledge_privacy_notice?p_version=x record_attendance?p_event_type=x submit_correction_request?p_work_date=2026-12-01 get_report?p_from=2026-12-01 get_dashboard?p_date=2026-12-01 admin_set_role?p_user=00000000-0000-0000-0000-000000000000 service_provision_profile?p_actor=00000000-0000-0000-0000-000000000000"
open=""; for f in $rpcs; do
  r=$(get -H "apikey: $SUPABASE_KEY" "$SUPABASE_URL/rest/v1/rpc/$f" || true)
  # 42501 = ไม่มีสิทธิ์ · PGRST202 = พารามิเตอร์ไม่ครบ (ไม่ได้รันฟังก์ชัน) — ทั้งสองแบบไม่ได้ข้อมูล
  printf '%s' "$r" | grep -qE '"code":"(42501|PGRST202)"' || open="$open ${f%%\?*}"
done
[ -z "$open" ] && ok R02 "anon เรียก RPC ไม่ได้ (ตัวอย่าง $(echo $rpcs | wc -w) ฟังก์ชัน)" || bad R02 "RPC ที่ไม่ถูกปฏิเสธ:$open"
open=""; for s in app backup_v100 auth device_guard; do
  get -H "apikey: $SUPABASE_KEY" -H "Accept-Profile: $s" "$SUPABASE_URL/rest/v1/profiles?limit=1" | grep -q PGRST106 || open="$open $s"
done
[ -z "$open" ] && ok R03 "schema app / backup_v100 / auth / device_guard ไม่เปิดผ่าน API" || bad R03 "schema เปิดผ่าน API:$open"

# 4) Edge Function
U="$SUPABASE_URL/functions/v1/admin-invite-user"
a=$(curl -s -m 30 -o /dev/null -w '%{http_code}' -X POST -H "origin: $ORIGIN" "$U")
b=$(curl -s -m 30 -o /dev/null -w '%{http_code}' -X POST -H "origin: https://evil.example" "$U")
if [ "$a" = 404 ]; then
  [ "$EXPECT_EDGE" = 1 ] && bad E01 "Edge Function admin-invite-user ยังไม่ได้ Deploy (404)" || info E01 "Edge Function ยังไม่ได้ Deploy (404) — ฟังก์ชันเชิญ/ระงับผู้ใช้ยังใช้ไม่ได้"
else
  [ "$a" = 401 ] && ok E01 "Edge Function: ไม่มี JWT → 401" || bad E01 "Edge Function: ไม่มี JWT → $a (คาด 401)"
  { [ "$b" = 401 ] || [ "$b" = 403 ]; } && ok E02 "Edge Function: origin อื่น → $b" || bad E02 "Edge Function: origin อื่น → $b (คาด 401/403)"
fi

echo "สรุป: ตรวจ $n รายการ · FAIL $fails"
[ "$fails" -eq 0 ]

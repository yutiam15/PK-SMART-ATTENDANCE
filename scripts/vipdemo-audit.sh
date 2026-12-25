#!/usr/bin/env bash
# ตรวจความปลอดภัย build VIP Demo ก่อนเผยแพร่ (คำสั่ง VIP Demo Only) — ใช้: bash scripts/vipdemo-audit.sh <out-dir>
# FAIL (exit 1) ถ้าพบ: ref Production · JWT · connection string · ที่อยู่ระบบจริง · คีย์ลับ · CSP เชื่อมปลายทางอื่น · storage ไม่แยก
set -uo pipefail
O="${1:?out-dir}"; FAIL=0
bad() { echo "FAIL: $*"; FAIL=1; }
echo "## ไฟล์ทั้งหมด ($(find "$O" -type f | wc -l))"; (cd "$O" && find . -type f -printf '%s\t%p\n' | sort -k2)
echo "## 1 ต้องไม่พบ (ศูนย์ไฟล์)"
for p in ldtzsacbkaoolyyvfyhw 'eyJhbGci' 'postgres://' 'postgresql://' 'github.io/PK-SMART-ATTENDANCE' 'sb_secret_[A-Za-z0-9]'; do
  n=$(grep -rlE "$p" "$O" | wc -l); printf '%-32s %s ไฟล์\n' "$p" "$n"; [ "$n" = 0 ] || bad "พบ $p"; done
echo "## 2 CSP connect-src"; c=$(grep -o "connect-src[^;]*" "$O/index.html"); echo "$c"
[ "$c" = "connect-src 'self' https://vipdemo.pksa.invalid" ] || bad "CSP ไม่ตรงที่คาด"
echo "## 3 โดเมน https ในโค้ด (ข้อมูลประกอบ — ส่วนใหญ่เป็นลิงก์เอกสารของไลบรารี)"; grep -rhoaE 'https://[a-zA-Z0-9.*-]+' "$O"/assets/*.js "$O"/*.html | sort | uniq -c | sort -rn
echo "## 4 อีเมลในโค้ด (ต้องเป็นบัญชีสมมติ .invalid หรือของไลบรารี)"; grep -rhoaE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}' "$O"/assets/*.js | sort -u
echo "## 5 คำนำหน้าชื่อบุคคลในโค้ด (ตรวจด้วยตา)"; grep -rhoaE '.{0,30}(นาย|นางสาว|นาง|น\.ส\.)[ก-๙]{2,20}.{0,30}' "$O"/assets/*.js | sort -u
echo "## 6 scan-secrets"; node scripts/scan-secrets.mjs "$O" || bad "scan-secrets"
echo "## 7 แยก storage จากระบบจริง (origin เดียวกัน)"
[ "$(grep -c 'pksa-vip-static-' "$O/sw.js")" = 2 ] && [ "$(grep -c 'pksa-static-' "$O/sw.js")" = 0 ] && echo "sw cache: pksa-vip-static-* เท่านั้น" || bad "sw cache prefix"
grep -qaF 'pksa-vipdemo-device' "$O"/assets/*.js && ! grep -qaE '.pksa-device.' "$O"/assets/*.js && echo "IndexedDB: pksa-vipdemo-device เท่านั้น" || bad "IndexedDB name"
grep -o '"name": "[^"]*"\|"short_name": "[^"]*"\|"theme_color": "[^"]*"' "$O/manifest.webmanifest"; grep -o '<title>[^<]*' "$O/index.html"
grep -q 'ระบบทดลอง' "$O/manifest.webmanifest" || bad "manifest ไม่ระบุระบบทดลอง"
echo "## 8 robots.txt"; cat "$O/robots.txt"; grep -q 'Disallow: /' "$O/robots.txt" || bad robots
[ ! -e "$O/install.html" ] && echo "install.html (คู่มือระบบจริง): ไม่มี" || bad "มี install.html"
[ "$(grep -rlaF 'install.html' "$O" | wc -l)" = 0 ] && echo "ไม่มีลิงก์ไปหน้าที่ตัดออก (install.html)" || bad "มีลิงก์ไป install.html"
echo "## 9 ไฟล์สิทธิ์ทดลอง (hash เท่านั้น ไม่มีรหัสจริง)"; node scripts/vipdemo-grant.mjs check "$O/vip-grants.json" || bad "vip-grants.json"
grep -qE '"code"|"password"' "$O/vip-grants.json" && bad "vip-grants.json มีฟิลด์รหัส" || echo "ไม่มีฟิลด์ code/password"
echo "## 10 ข้อความระบบทดลองในโค้ด"; grep -qaF 'ระบบทดลอง — ข้อมูลจำลอง ไม่ใช่ข้อมูลการปฏิบัติราชการจริง' "$O"/assets/*.js && echo "พบข้อความระบบทดลอง" || bad "ไม่พบข้อความระบบทดลอง"
echo "## 11 ไม่มีโค้ด Sandbox 040 ปน"; ! grep -qaE 'pksa\.sandbox\.v1|Sandbox-2026' "$O"/assets/*.js && echo "ไม่พบ" || bad "พบโค้ด Sandbox 040"
echo "## 12 ไม่มีชื่อหน่วยงาน/ตำแหน่งราชการ (Public Synthetic Demo) — ศูนย์ไฟล์"
for p in 'สิงห์บุรี' 'ตรวจเงินแผ่นดิน' 'ผตจ' 'สตจ' 'นายประยุทธ' 'เอี่ยมสร้อย' 'SAO Digital Audit'; do
  n=$(grep -rlaF "$p" "$O" | wc -l); printf '%-20s %s ไฟล์\n' "$p" "$n"; [ "$n" = 0 ] || bad "พบ $p"; done
for f in "$O"/assets/index-*.js "$O/manual.html"; do
  grep -qaF 'ระบบทดลองส่วนบุคคล ใช้ข้อมูลจำลองเท่านั้น ไม่ใช่ระบบที่หน่วยงานราชการรับรองอย่างเป็นทางการ' "$f" && grep -qaF 'Prayut Iamsroy' "$f" \
    && echo "ข้อความระบบทดลองส่วนบุคคล + เครดิต Prayut Iamsroy: $(basename "$f")" || bad "ไม่มีข้อความ/เครดิตใน $(basename "$f")"; done
echo "## 13 ไม่มี Source Map / ไฟล์ภายใน"
n=$(find "$O" -name '*.map' | wc -l); m=$(grep -rlaE 'sourceMappingURL|sourceURL=' "$O" | wc -l); echo ".map $n ไฟล์ · sourceMappingURL $m ไฟล์"; [ "$n$m" = 00 ] || bad "พบ source map"
odd=$( (cd "$O" && find . -type f) | grep -vE '^\./(\.nojekyll|index\.html|manual\.html|manifest\.webmanifest|robots\.txt|sw\.js|version\.json|vip-grants\.json|pk-favicon\.png|icons/[a-z0-9-]+\.(png|webp)|assets/[A-Za-z0-9._-]+\.(js|css|ttf|woff2?))$' || true)
[ -z "$odd" ] && echo "ไฟล์ทุกไฟล์อยู่ในรายการที่อนุญาต" || bad "ไฟล์นอกรายการ: $odd"
echo "## 14 URL ภายนอกในโค้ด — ต้องอยู่ในรายการอนุญาต (ลิงก์เอกสาร/ภาพแผนที่ · namespace XML ของ Excel ไม่ใช่การเชื่อมต่อ · การเชื่อมต่อจริงถูก CSP จำกัดตามข้อ 2)"
ALLOW='^https://(vipdemo\.pksa\.invalid|tile\.openstreetmap\.org|\*\.tile\.openstreetmap\.org|www\.openstreetmap\.org|github\.com|reactrouter\.com|react\.dev|stuk\.github\.io|rolldown\.rs|leafletjs\.com)$'
unk=$(grep -rhoaE 'https?://[a-zA-Z0-9.*-]+' "$O"/assets/*.js "$O"/*.html "$O/sw.js" | sed 's#^http://#https://#' | sort -u | grep -vE "$ALLOW" | grep -vE '^https://(www\.w3\.org|purl\.org|schemas\.microsoft\.com|schemas\.openxmlformats\.org|localhost)$' || true)
[ -z "$unk" ] && echo "ไม่มีโดเมนนอกรายการ" || bad "โดเมนนอกรายการ: $unk"
n=$(grep -rlaF 'nominatim' "$O" | wc -l); echo "nominatim (ค้นชื่อสถานที่) $n ไฟล์"; [ "$n" = 0 ] || bad "ยังมีโค้ดค้นชื่อสถานที่ภายนอก"
echo "## 15 Service Worker"
grep -qaE 'https?://' "$O/sw.js" && bad "sw.js มี URL ภายนอก" || echo "sw.js ไม่มี URL ภายนอก · cache เฉพาะ origin เดียวกัน"
grep -qaE 'importScripts' "$O/sw.js" && bad "sw.js โหลดสคริปต์ภายนอก" || echo "sw.js ไม่มี importScripts"
echo "## 16 ภาพไอคอน/โลโก้ (ภาพของระบบจริงมีชื่อหน่วยงานในภาพ — ต้องเป็นภาพ Demo ที่ปิดแถบแล้ว)"
for f in "$O"/icons/* "$O/pk-favicon.png"; do n=$(basename "$f")
  [ -f "vipdemo/icons/$n" ] && cmp -s "$f" "vipdemo/icons/$n" && echo "$n = vipdemo/icons (SYNTHETIC DEMO)" || bad "$n ไม่ใช่ภาพของ Demo"; done
[ "$(grep -rlaF 'data:image' "$O"/*.html | wc -l)" = 0 ] && echo "ไม่มีภาพฝังใน HTML" || bad "มีภาพฝังใน HTML (ตรวจด้วยตา)"
[ $FAIL = 0 ] && echo "RESULT: PASS" || { echo "RESULT: FAIL"; exit 1; }

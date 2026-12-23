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
echo "## 9 ไฟล์สิทธิ์ทดลอง (hash เท่านั้น ไม่มีรหัสจริง)"; node scripts/vipdemo-grant.mjs check "$O/vip-grants.json" || bad "vip-grants.json"
grep -qE '"code"|"password"' "$O/vip-grants.json" && bad "vip-grants.json มีฟิลด์รหัส" || echo "ไม่มีฟิลด์ code/password"
echo "## 10 ข้อความระบบทดลองในโค้ด"; grep -qaF 'ระบบทดลอง — ข้อมูลจำลอง ไม่ใช่ข้อมูลการปฏิบัติราชการจริง' "$O"/assets/*.js && echo "พบข้อความระบบทดลอง" || bad "ไม่พบข้อความระบบทดลอง"
echo "## 11 ไม่มีโค้ด Sandbox 040 ปน"; ! grep -qaE 'pksa\.sandbox\.v1|Sandbox-2026' "$O"/assets/*.js && echo "ไม่พบ" || bad "พบโค้ด Sandbox 040"
[ $FAIL = 0 ] && echo "RESULT: PASS" || { echo "RESULT: FAIL"; exit 1; }

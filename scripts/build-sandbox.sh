#!/usr/bin/env bash
# สร้าง build "Sandbox" สำหรับทดสอบบนโทรศัพท์จริง (คำสั่ง 040/2569) — Backend จำลองในเบราว์เซอร์ ไม่เชื่อม Supabase/Production
# ใช้: bash scripts/build-sandbox.sh <base-path เช่น /pksa-040-sandbox/> <out-dir>
set -euo pipefail
BASE="${1:-/pksa-040-sandbox/}"; OUT="${2:-dist-sandbox}"
VITE_SUPABASE_URL=https://sandbox.pksa.invalid \
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_sandbox_local_only \
VITE_APP_ENV=sandbox VITE_BASE_PATH="$BASE" npx vite build --outDir "$OUT" --emptyOutDir
node scripts/check-sandbox-excluded.mjs "$OUT" --expect-present
# แยกจากระบบจริงที่อยู่ origin เดียวกัน (yutiam15.github.io): cache ของ Service Worker ใช้ชื่อขึ้นต้นต่างกัน
# (SW ระบบจริงลบเฉพาะ pksa-static-* · SW Sandbox ลบเฉพาะ pksa-sbx-static-*) · ชื่อ/สีแอปเมื่อติดตั้งต่างจากระบบจริง
OUT="$OUT" node --input-type=module -e '
import { readFileSync as r, writeFileSync as w, rmSync } from "node:fs";
const o = process.env.OUT;
const sw = r(`${o}/sw.js`, "utf8"); const n = sw.split("pksa-static-").length - 1;
if (n !== 2) { console.error(`sw.js: พบ pksa-static- ${n} จุด (คาด 2)`); process.exit(1); }
w(`${o}/sw.js`, sw.replaceAll("pksa-static-", "pksa-sbx-static-"));
const m = JSON.parse(r(`${o}/manifest.webmanifest`, "utf8"));
Object.assign(m, { name: "SANDBOX 040 – ทดสอบ (ไม่ใช่ระบบลงเวลาจริง)", short_name: "SANDBOX ทดสอบ",
  description: "ระบบทดสอบด้วยข้อมูลสมมติ ไม่ใช่ระบบลงเวลาปฏิบัติราชการจริง", theme_color: "#5B21B6", id: "./?sandbox-040" });
w(`${o}/manifest.webmanifest`, JSON.stringify(m, null, 2));
const h = r(`${o}/index.html`, "utf8").replace(/<title>/, "<title>[SANDBOX ไม่ใช่ระบบจริง] ")
  .replace(/<meta name="theme-color" content="[^"]*"/, "<meta name=\"theme-color\" content=\"#5B21B6\"");
w(`${o}/index.html`, h);
rmSync(`${o}/install.html`, { force: true });  // หน้าคู่มือติดตั้งของระบบจริง ไม่ใช้ใน Sandbox
console.log("OK: แยก cache/manifest/title ของ Sandbox แล้ว");
'
node scripts/scan-secrets.mjs "$OUT"
# ห้ามค้นหา/จัดทำดัชนี (ไม่ใช่ระบบจริง)
printf 'User-agent: *\nDisallow: /\n' > "$OUT/robots.txt"
bash scripts/sandbox-audit.sh "$OUT" > "$OUT.audit.txt" || { cat "$OUT.audit.txt"; exit 1; }
echo "OK: $OUT (base $BASE) · ตรวจความปลอดภัยผ่าน ($OUT.audit.txt)"

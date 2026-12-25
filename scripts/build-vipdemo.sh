#!/usr/bin/env bash
# สร้าง build "VIP Demo" (คำสั่ง VIP Demo Only) — Backend จำลองในเบราว์เซอร์ ข้อมูลจำลองเท่านั้น ไม่เชื่อม Supabase/Production
# ใช้: bash scripts/build-vipdemo.sh <base-path เช่น /pksa-vip-demo/> <out-dir> [ไฟล์สิทธิ์ vip-grants.json]
set -euo pipefail
BASE="${1:-/pksa-vip-demo/}"; OUT="${2:-dist-vipdemo}"; GRANTS="${3:-vipdemo/vip-grants.json}"
[ -f "$GRANTS" ] || { echo "ไม่พบไฟล์สิทธิ์ $GRANTS"; exit 1; }
VITE_SUPABASE_URL=https://vipdemo.pksa.invalid \
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_vipdemo_local_only \
VITE_APP_ENV=vipdemo VITE_BASE_PATH="$BASE" npx vite build --outDir "$OUT" --emptyOutDir
node scripts/check-sandbox-excluded.mjs "$OUT" --expect-present
# แยกจากระบบจริงที่อยู่ origin เดียวกัน (yutiam15.github.io): cache ของ Service Worker ใช้ชื่อขึ้นต้นต่างกัน · ชื่อ/สีแอปต่างจากระบบจริง
OUT="$OUT" node --input-type=module -e '
import { readFileSync as r, writeFileSync as w, rmSync } from "node:fs";
const o = process.env.OUT;
const sw = r(`${o}/sw.js`, "utf8"); const n = sw.split("pksa-static-").length - 1;
if (n !== 2) { console.error(`sw.js: พบ pksa-static- ${n} จุด (คาด 2)`); process.exit(1); }
w(`${o}/sw.js`, sw.replaceAll("pksa-static-", "pksa-vip-static-"));
const m = JSON.parse(r(`${o}/manifest.webmanifest`, "utf8"));
Object.assign(m, { name: "PK-SA VIP Demo – ระบบทดลอง (ข้อมูลจำลอง)", short_name: "VIP Demo ทดลอง",
  description: "ระบบทดลอง — ข้อมูลจำลอง ไม่ใช่ข้อมูลการปฏิบัติราชการจริง", theme_color: "#9A3412", id: "./?vip-demo" });
w(`${o}/manifest.webmanifest`, JSON.stringify(m, null, 2));
const h = r(`${o}/index.html`, "utf8").replace(/<title>/, "<title>[ระบบทดลอง ข้อมูลจำลอง] ")
  .replace(/<meta name="theme-color" content="[^"]*"/, "<meta name=\"theme-color\" content=\"#9A3412\"");
w(`${o}/index.html`, h);
rmSync(`${o}/install.html`, { force: true });  // หน้าคู่มือติดตั้งของระบบจริง ไม่ใช้ใน Demo
// คู่มือ: ตัดชื่อหน่วยงาน/จังหวัดจริง · เพิ่มข้อความระบบทดลองส่วนบุคคล + เครดิตผู้พัฒนา (คำสั่ง Pre-Push Security Gate ข้อ 1)
const DISC = "ระบบทดลองส่วนบุคคล ใช้ข้อมูลจำลองเท่านั้น ไม่ใช่ระบบที่หน่วยงานราชการรับรองอย่างเป็นทางการ";
let man = r(`${o}/manual.html`, "utf8")
  .replaceAll("สำนักตรวจเงินแผ่นดินจังหวัดสิงห์บุรี", "หน่วยงานตัวอย่าง (สมมติ)")
  .replaceAll("ในจังหวัดสิงห์บุรี (นอกสำนักงาน)", "ในพื้นที่ตัวอย่าง (นอกสำนักงาน)")
  .replaceAll("นอกจังหวัดสิงห์บุรี", "นอกพื้นที่ตัวอย่าง")
  .replace(/<title>/, "<title>[ระบบทดลอง ข้อมูลจำลอง] ")
  .replace(/ · <a href="install\.html">[^<]*<\/a>/g, "")   // Demo ไม่มีหน้า install.html (ไม่ให้เป็นลิงก์เสีย)
  .replace(/<body([^>]*)>/, `<body$1>\n<div role="note" style="position:sticky;top:0;z-index:10;background:#9a3412;color:#fff;padding:8px 12px;font-weight:700">ระบบทดลอง — ข้อมูลจำลอง ไม่ใช่ข้อมูลการปฏิบัติราชการจริง<br><span style="font-weight:400">Public Synthetic Demo · ${DISC}</span></div>`)
  .replace(/<\/footer>/, `<p>พัฒนาโดย Prayut Iamsroy · ${DISC}</p></footer>`);
for (const bad of ["สิงห์บุรี", "ตรวจเงินแผ่นดิน", "ผตจ", "สตจ", "นายประยุทธ"]) if (man.includes(bad)) { console.error(`manual.html ยังมี "${bad}"`); process.exit(1); }
w(`${o}/manual.html`, man);
console.log("OK: แยก cache/manifest/title ของ VIP Demo แล้ว");
'
# ไอคอน/โลโก้ของ Demo: ภาพของระบบจริงมีชื่อหน่วยงานราชการในแถบล่าง → ใช้ภาพที่ปิดแถบแล้ว (scripts/vipdemo-icons.py)
for f in vipdemo/icons/pk-*.png vipdemo/icons/pk-*.webp; do n=$(basename "$f"); if [ "$n" = pk-favicon.png ]; then cp "$f" "$OUT/$n"; else cp "$f" "$OUT/icons/$n"; fi; done
node scripts/vipdemo-grant.mjs check "$GRANTS"
cp "$GRANTS" "$OUT/vip-grants.json"
node scripts/scan-secrets.mjs "$OUT"
printf 'User-agent: *\nDisallow: /\n' > "$OUT/robots.txt"
touch "$OUT/.nojekyll"
bash scripts/vipdemo-audit.sh "$OUT" > "$OUT.audit.txt" || { cat "$OUT.audit.txt"; exit 1; }
echo "OK: $OUT (base $BASE) · ตรวจความปลอดภัยผ่าน ($OUT.audit.txt)"

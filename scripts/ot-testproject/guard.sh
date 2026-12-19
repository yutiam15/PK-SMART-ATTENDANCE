#!/usr/bin/env bash
# ด่านตรวจก่อนแตะ Supabase โครงการทดสอบ (คำสั่ง 038/2569) — ตรวจข้อความล้วน ไม่เชื่อมต่อฐานข้อมูล
# ใช้: guard.sh authorize   (ผู้สั่ง · คำยืนยัน · commit ที่อนุมัติ = head ของ PR)
#      guard.sh connection  (Project ID ↔ สายเชื่อมต่อ · ไม่ใช่ Production · คีย์หน้าเว็บไม่ใช่ secret)
# ไม่พิมพ์ค่าลับใด ๆ · ไม่ผ่าน = exit 1 พร้อมข้อความ STOP
set -euo pipefail
PROD_REF="${PROD_REF:-ldtzsacbkaoolyyvfyhw}"
stop() { echo "STOP: $1 — หยุดทั้งหมด"; exit 1; }
ok() { echo "PASS: $1"; }

case "${1:-}" in
  authorize)
    [[ "${GH_REF:-}" == "refs/heads/main" ]] || stop "ต้องสั่งจาก workflow บน main เท่านั้น (ได้ ${GH_REF:-ว่าง})"
    [[ -n "${OWNER:-}" && "${ACTOR:-}" == "$OWNER" && "${TRIGGERING_ACTOR:-}" == "$OWNER" ]] \
      || stop "ผู้สั่ง (${ACTOR:-?}/${TRIGGERING_ACTOR:-?}) ไม่ใช่เจ้าของโครงการ"
    [[ "${SHA:-}" =~ ^[0-9a-f]{40}$ ]] || stop "ต้องระบุ commit SHA เต็ม 40 ตัวอักษร"
    [[ "${CONFIRM:-}" == "RUN-OT-TEST-${SHA:0:7}" ]] || stop "คำยืนยันไม่ถูกต้อง (ต้องพิมพ์ RUN-OT-TEST-${SHA:0:7})"
    [[ -n "${PR_HEAD_SHA:-}" && "$SHA" == "$PR_HEAD_SHA" ]] || stop "commit ที่ระบุไม่ใช่ commit ล่าสุดของ PR ที่ตรวจแล้ว"
    ok "ผู้สั่ง = เจ้าของโครงการ · คำยืนยันถูกต้อง · commit ${SHA:0:7} = head ของ PR"
    ;;
  connection)
    [[ "${REF:-}" =~ ^[a-z]{20}$ ]] || stop "ยังไม่ได้ตั้ง SUPABASE_TEST_REF (Project ID 20 ตัวอักษร) ใน Environment"
    [[ "$REF" != "$PROD_REF" ]] || stop "SUPABASE_TEST_REF เป็นของ Production"
    [[ -n "${DB_URL:-}" ]] || stop "ยังไม่ได้ตั้ง Secret SUPABASE_TEST_DB_URL ใน Environment"
    [[ -n "${PUB:-}" ]] || stop "ยังไม่ได้ตั้ง SUPABASE_TEST_PUBLISHABLE_KEY ใน Environment"
    [[ "$DB_URL" != *"$PROD_REF"* && "$PUB" != *"$PROD_REF"* ]] || stop "ค่าที่ตั้งมีค่าของ Production"
    [[ "$DB_URL" =~ ^postgres(ql)?://postgres\.${REF}:[^@]+@[a-z0-9.-]+\.pooler\.supabase\.com(:[0-9]+)?/postgres([?].*)?$ ]] \
      || stop "สายเชื่อมต่อไม่ใช่ Session pooler ของโครงการ ${REF:0:4}… (ต้องขึ้นต้น postgresql://postgres.<Project ID>: และโฮสต์ *.pooler.supabase.com)"
    [[ "$PUB" != sb_secret_* ]] || stop "SUPABASE_TEST_PUBLISHABLE_KEY เป็น Secret key — ต้องใช้ Publishable key"
    if [[ "$PUB" == eyJ* ]]; then
      claims="$(cut -d. -f2 <<<"$PUB" | tr '_-' '/+' | base64 -d 2>/dev/null || true)"
      [[ "$claims" == *'"role":"anon"'* && "$claims" == *"\"ref\":\"$REF\""* ]] || stop "คีย์หน้าเว็บไม่ใช่ anon key ของโครงการทดสอบ"
    else
      [[ "$PUB" == sb_publishable_* ]] || stop "SUPABASE_TEST_PUBLISHABLE_KEY ไม่ใช่ Publishable key"
    fi
    ok "เชื่อมต่อโครงการ ${REF:0:4}…${REF:16:4} ผ่าน Session pooler · ไม่ใช่ Production · คีย์หน้าเว็บเป็นแบบสาธารณะ"
    ;;
  *) echo "ใช้: guard.sh authorize|connection"; exit 2 ;;
esac

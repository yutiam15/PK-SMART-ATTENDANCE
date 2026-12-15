#!/usr/bin/env bash
# ขั้นที่แตะฐานข้อมูล Supabase โครงการทดสอบ (คำสั่ง 038/2569) — เรียกหลัง guard.sh connection ผ่านแล้วเท่านั้น
# ใช้: db.sh install|accept|login|logout     env: DB_URL REF SQL_DIR(ไฟล์ SQL จาก commit ที่อนุมัติ) OUT(โฟลเดอร์หลักฐาน)
#   install: ตรวจเครื่องหมายโครงการทดสอบ แล้วติดตั้งเฉพาะไฟล์ที่ยังไม่ได้ติดตั้ง (STOP/Error = หยุดทั้งหมด)
#   accept : ตรวจรับ (ไฟล์ 5) → ${OUT}/acceptance.{txt,psv} · สรุปไม่ PASS = exit 1
#   login  : ตั้งรหัสผ่านสุ่มชั่วคราวให้บัญชีสาธิต → เขียนลง ${PW_FILE} (สิทธิ์ 600) ไม่พิมพ์ออกจอ
#   logout : ล้างบัญชีสาธิตและตรวจผล → ไม่สะอาด = exit 1 (CLEANUP_FAIL)
set -euo pipefail
: "${DB_URL:?}" "${REF:?}" "${SQL_DIR:?}"
OUT="${OUT:-evidence}"; mkdir -p "$OUT"
export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-15}" PGAPPNAME="pksa-ot-testproject"
stop() { echo "STOP: $1 — หยุดทั้งหมด"; exit 1; }
q() { psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 -c "$1"; }
runf() {   # $1 = ไฟล์ · ข้อความ STOP/Error ใด ๆ → exit 1 (ธุรกรรมของไฟล์ย้อนกลับเอง)
  local tmp; tmp="$(mktemp)"; sed "s/__TEST_PROJECT_REF__/${REF}/g" "$SQL_DIR/$1" > "$tmp"
  local rc=0; echo "== $1" | tee -a "$OUT/db.log"
  psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "${@:2}" -f "$tmp" > "$tmp.out" 2>&1 || rc=$?
  tee -a "$OUT/db.log" < "$tmp.out"; rm -f "$tmp" "$tmp.out"
  [[ $rc -eq 0 ]] || stop "ไฟล์ $1 ไม่สำเร็จ"
}

# ด่านเชื่อมต่อ: รหัสผ่านผิด/โฮสต์ผิด → หยุดก่อนทำอะไร
q "select 1" >/dev/null 2>&1 || stop "เชื่อมต่อฐานข้อมูลไม่ได้ (Secret SUPABASE_TEST_DB_URL ไม่ถูกต้องหรือโครงการถูก Pause)"
read -r has_mark has_org <<<"$(q "select to_regclass('pksa_testproject.identity') is not null, to_regclass('public.organizations') is not null" | tr '|' ' ')"
if [[ "$has_mark" == "t" ]]; then
  [[ "$(q "select project_ref from pksa_testproject.identity")" == "$REF" ]] || stop "เครื่องหมายในฐานข้อมูลเป็นของโครงการอื่น (Project ID ไม่ตรงกับ SUPABASE_TEST_REF)"
  echo "PASS: เครื่องหมายโครงการทดสอบตรงกับ ${REF:0:4}…"
elif [[ "$has_org" == "t" ]]; then
  stop "ฐานข้อมูลมีตารางระบบแต่ไม่มีเครื่องหมายโครงการทดสอบ (อาจเป็น Production)"
elif [[ "${1:-}" != "install" ]]; then
  stop "ยังไม่ได้ติดตั้ง (ไม่มีเครื่องหมายโครงการทดสอบ)"
fi

case "${1:-}" in
  install)
    [[ "$has_mark" == "t" ]] || runf 1_schema_base.sql
    [[ "$(q "select to_regclass('public.leave_requests') is not null")" == "t" ]] || runf 2_schema_v101_leave.sql
    [[ "$(q "select to_regnamespace('ot') is not null")" == "t" ]] || runf 3_schema_device_kiosk_ot.sql
    [[ "$(q "select exists (select 1 from public.organizations)")" == "t" ]] || runf 4_demo_data.sql
    echo "PASS: ติดตั้งครบ (ไฟล์ 1–4)"
    ;;
  accept)
    psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -P pager=off -f "$SQL_DIR/5_ot_acceptance.sql" > "$OUT/acceptance.txt" || stop "ตรวจรับรันไม่สำเร็จ"
    psql "$DB_URL" -X -q -At -F '|' -v ON_ERROR_STOP=1 -f "$SQL_DIR/5_ot_acceptance.sql" > "$OUT/acceptance.psv" || stop "ตรวจรับรันไม่สำเร็จ"
    cat "$OUT/acceptance.txt"
    grep -q '^100|สรุป|PASS|' "$OUT/acceptance.psv" || stop "ตรวจรับฐานข้อมูลไม่ผ่าน"
    echo "PASS: $(grep '^100|' "$OUT/acceptance.psv" | cut -d'|' -f4)"
    ;;
  login)
    : "${PW_FILE:?}"
    pw="Ot-$(openssl rand -hex 24)"
    ( umask 077; printf '%s' "$pw" > "$PW_FILE" )
    runf ci_demo_login.sql -v demo_pw="$pw"
    ;;
  logout)
    runf ci_demo_logout.sql
    grep -q '^CLEANUP_OK: ' "$OUT/db.log" || stop "ไม่พบผลยืนยันการล้างบัญชี"
    ;;
  *) echo "ใช้: db.sh install|accept|login|logout"; exit 2 ;;
esac

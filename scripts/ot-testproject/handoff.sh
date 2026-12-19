#!/usr/bin/env bash
# ส่งรหัสผ่านชั่วคราวของบัญชีสาธิตจากงาน db-prepare → งาน e2e โดยไม่ผ่าน log หรือ job outputs
# (log ของ repository สาธารณะเปิดให้ทุกคนอ่าน · ค่าใน job outputs จะถูกพิมพ์ในหัวขั้นตอนของงานที่นำไปใช้)
# วิธี: งาน e2e สร้างกุญแจคู่ใช้ครั้งเดียว → db-prepare เข้ารหัสด้วยกุญแจสาธารณะ → e2e ถอดรหัส แล้วซ่อนค่าใน log
# ใช้:
#   handoff.sh keygen <dir>                         e2e: กุญแจลับ → $HANDOFF_KEY (สิทธิ์ 600 ไม่ออกจากเครื่อง) · กุญแจสาธารณะ → <dir>/handoff.pub
#   handoff.sh wait <artifact> <dest> <job> [วินาที]  รอ artifact ของ run นี้แล้วแตกไฟล์ลง <dest> · งาน <job> จบโดยไม่ส่ง = STOP
#   handoff.sh seal <pub> <dir>                     db-prepare: เข้ารหัส ${PW_FILE} + Project ID + Publishable key → <dir>
#   handoff.sh open <dir> <env-file>                e2e: ถอดรหัส ตรวจรูปแบบ ซ่อนค่าใน log แล้วเขียนตัวแปรลง <env-file> ($GITHUB_ENV)
# ไม่พิมพ์ค่าลับใด ๆ · ไม่ผ่าน = exit 1 พร้อมข้อความ STOP
set -euo pipefail
stop() { echo "STOP: $1 — หยุดทั้งหมด"; exit 1; }
umask 077
OAEP=(-pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256)

case "${1:-}" in
  keygen)
    : "${HANDOFF_KEY:?}"; mkdir -p "$2"
    openssl genpkey -quiet -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$HANDOFF_KEY"
    openssl pkey -in "$HANDOFF_KEY" -pubout -out "$2/handoff.pub"
    echo "PASS: สร้างกุญแจรับรหัสผ่านใช้ครั้งเดียว (กุญแจลับอยู่ในเครื่องงานนี้เท่านั้น)"
    ;;
  wait)
    name="$2" dest="$3" watch="$4" limit="${5:-900}"
    : "${GH_TOKEN:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_RUN_ID:?}"
    api="${GITHUB_API_URL:-https://api.github.com}/repos/${GITHUB_REPOSITORY}/actions"
    get() { curl -fsS -m 30 -H "Authorization: Bearer ${GH_TOKEN}" -H 'Accept: application/vnd.github+json' "$@"; }
    find_id() { get "$api/runs/${GITHUB_RUN_ID}/artifacts?name=${name}&per_page=10" | jq -r '[.artifacts[] | select(.expired | not)][0].id // empty'; }
    deadline=$(( SECONDS + limit )); id=""
    while :; do
      id="$(find_id)" || id=""
      [[ -n "$id" ]] && break
      st="$(get "$api/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT:-1}/jobs?per_page=100" | jq -r --arg j "$watch" '[.jobs[] | select(.name == $j)][0].status // "unknown"')" || st=unknown
      if [[ "$st" == "completed" ]]; then
        id="$(find_id)" || id=""; [[ -n "$id" ]] && break
        stop "งาน $watch จบแล้วแต่ไม่ได้ส่ง $name"
      fi
      (( SECONDS < deadline )) || stop "รอ $name เกิน $limit วินาที"
      sleep "${HANDOFF_POLL:-10}"
    done
    # ไฟล์ artifact อยู่ที่ที่เก็บภายนอก (redirect): ดาวน์โหลดโดยไม่ส่ง Token ไปด้วย
    loc="$(curl -sS -m 30 -o /dev/null -w '%{redirect_url}' -H "Authorization: Bearer ${GH_TOKEN}" "$api/artifacts/$id/zip")"
    [[ -n "$loc" ]] || stop "ดาวน์โหลด $name ไม่ได้"
    tmp="$(mktemp)"; curl -fsS -m 60 -o "$tmp" "$loc" || stop "ดาวน์โหลด $name ไม่ได้"
    mkdir -p "$dest"; unzip -q -o "$tmp" -d "$dest"; rm -f "$tmp"
    echo "PASS: ได้รับ $name"
    ;;
  seal)
    pub="$2" out="$3"; : "${PW_FILE:?}" "${REF:?}" "${PUB:?}"
    [[ -s "$PW_FILE" ]] || stop "ไม่มีรหัสผ่านชั่วคราว"
    mkdir -p "$out"; k="$(mktemp)"; p="$(mktemp)"
    openssl rand -hex 32 > "$k"
    { printf 'DEMO_PASSWORD=%s\n' "$(cat "$PW_FILE")"; printf 'VITE_SUPABASE_URL=https://%s.supabase.co\n' "$REF"; printf 'VITE_SUPABASE_PUBLISHABLE_KEY=%s\n' "$PUB"; } > "$p"
    openssl pkeyutl -encrypt -pubin -inkey "$pub" "${OAEP[@]}" -in "$k" -out "$out/key.enc" || { rm -f "$k" "$p"; stop "เข้ารหัสไม่สำเร็จ"; }
    openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$k" -in "$p" -out "$out/payload.enc" || { rm -f "$k" "$p"; stop "เข้ารหัสไม่สำเร็จ"; }
    rm -f "$k" "$p"
    echo "PASS: เข้ารหัสรหัสผ่านชั่วคราวสำหรับงาน E2E แล้ว (ถอดได้เฉพาะงาน E2E ของ run นี้)"
    ;;
  open)
    in="$2" envf="$3"; : "${HANDOFF_KEY:?}"
    k="$(mktemp)"; p="$(mktemp)"; trap 'rm -f "$k" "$p"' EXIT
    openssl pkeyutl -decrypt -inkey "$HANDOFF_KEY" "${OAEP[@]}" -in "$in/key.enc" -out "$k" 2>/dev/null || stop "ถอดรหัสไม่ได้ (ไม่ใช่ข้อมูลของ run นี้)"
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$k" -in "$in/payload.enc" -out "$p" 2>/dev/null || stop "ถอดรหัสไม่ได้"
    pw="$(sed -n 's/^DEMO_PASSWORD=//p' "$p")"; url="$(sed -n 's/^VITE_SUPABASE_URL=//p' "$p")"; key="$(sed -n 's/^VITE_SUPABASE_PUBLISHABLE_KEY=//p' "$p")"
    [[ "$pw" =~ ^Ot-[0-9a-f]{48}$ ]] || stop "รหัสผ่านชั่วคราวผิดรูปแบบ"
    [[ "$url" =~ ^https://[a-z]{20}\.supabase\.co$ ]] || stop "URL โครงการทดสอบผิดรูปแบบ"
    [[ "$key" =~ ^(sb_publishable_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_.-]+)$ ]] || stop "Publishable key ผิดรูปแบบ"
    echo "::add-mask::$pw"
    printf 'DEMO_PASSWORD=%s\nVITE_SUPABASE_URL=%s\nVITE_SUPABASE_PUBLISHABLE_KEY=%s\n' "$pw" "$url" "$key" >> "$envf"
    rm -f "$HANDOFF_KEY"
    echo "PASS: ได้รับรหัสผ่านชั่วคราว (ซ่อนใน log แล้ว) · ทำลายกุญแจลับแล้ว"
    ;;
  *) echo "ใช้: handoff.sh keygen|wait|seal|open"; exit 2 ;;
esac

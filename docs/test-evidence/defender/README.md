# หลักฐาน: แยกประเด็น defender-scan (ผลพิจารณา Revision 3 ข้อ 1)

## 1. ข้อเท็จจริงจาก log ฉบับเต็มของ job ที่ล้ม (`job152801008397_full.log`, run 49616840603, commit 1fe3f35 ของ PR #25)

| ไฟล์ที่สแกน | ผลใน log | ความหมาย |
|---|---|---|
| eicar-control.txt (ตัวควบคุม) | `Threat : Virus:DOS/EICAR_Test_File` exit=2 | ตั้งใจให้ตรวจพบ — เครื่องยนต์ทำงาน |
| PKSA-Backup.cmd | `found no threats` exit=0 | สะอาด |
| pksa-backup.ps1 | `found no threats` exit=0 | สะอาด |
| postgresql-17.12-1-windows-x64-binaries.zip | `CmdTool: Failed with hr = 0x800106ba` exit=2 (หลังสแกน ~4 นาที) | **สแกนไม่สำเร็จ** — ไม่มีบรรทัด Threat |
| edb\pgsql\bin | `CmdTool: Failed with hr = 0x800106ba` exit=2 (ทันทีหลังรายการก่อน) | **สแกนไม่สำเร็จ** — ไม่มีบรรทัด Threat |

- ใน log ทั้งไฟล์มีบรรทัด `Threat` เพียง 1 รายการ คือไฟล์ควบคุม EICAR
- ไฟล์ zip ตรงค่าที่ตรึงไว้ (SHA256 A2CD8A77…A04C) · ลายมือชื่อ pg_dump/pg_restore/psql = Valid (EnterpriseDB)
- เดิมเขียนตรรกะว่า exit≠0 = ล้ม จึงไม่แยก "สแกนไม่สำเร็จ" กับ "พบภัยคุกคาม"
- ประวัติ 40 รอบล่าสุดของ defender-scan: ล้ม 1 ครั้ง (รอบนี้) สำเร็จ 39 ครั้ง · zip เดียวกัน สแกนผ่านในรอบก่อน/หลัง

## 2. การแก้ไข (branch `claude/defender-eicar-fix`, แก้เฉพาะ `.github/workflows/backup-tool.yml`)

- ตัวควบคุม EICAR อยู่แฟ้ม `scan-control` แยกจากไฟล์ที่ตรวจ สแกนหลังสุด แล้วลบทิ้ง
- จำแนกผล: CLEAN / THREAT (ล้มทันที ไม่ลองซ้ำ) / SCAN_ERROR (ลองใหม่ไม่เกิน 3 ครั้ง ถ้ายังไม่สำเร็จ = ล้ม)
- ไม่ปิด Defender ไม่ยกเว้นไฟล์ใด ไม่ลดเงื่อนไขผ่าน
- `workflow_dispatch` input `selftest` สำหรับพิสูจน์ทางล้ม (ค่าเริ่มต้น none · push/pull_request ใช้ none เสมอ)

## 3. ผลทดสอบจริงบน GitHub Actions (commit 0ea3357)

| run | selftest | ผลที่คาด | ผลจริง | log |
|---|---|---|---|---|
| 49629436643 | none | ผ่าน | ✅ success — CLEAN 4/4 · EICAR = THREAT · PASS | `job152846164067_selftest-none.log` |
| 49629454192 | threat (วาง EICAR ใน edb\pgsql\bin) | ล้ม | ✅ failure — `RESULT THREAT … edb\pgsql\bin` · FAIL พบภัยคุกคาม 1 | `job152846232181_selftest-threat.log` |
| 49629472875 | scan-error (เป้าที่ไม่มีอยู่) | ล้ม | ✅ failure — SCAN_ERROR 3/3 · FAIL สแกนไม่สำเร็จ 1 | `job152846295392_selftest-scan-error.log` |

job linux-supabase-pg17 และ windows ทั้ง 3 รอบ = success · รอบแรก (82b6ec5) พบว่าขั้นจบด้วยรหัสของการสแกน EICAR ครั้งสุดท้าย จึงเพิ่ม `exit 0` หลังผ่านทุกเงื่อนไข

## 4. ข้อจำกัด

- สาเหตุของ hr 0x800106ba ในรอบที่ล้มระบุแน่ชัดไม่ได้จาก log (ไม่มี MpCmdRun.log แนบในรอบนั้น) — ตัวแก้ใหม่พิมพ์ท้าย MpCmdRun.log เมื่อเกิดซ้ำ
- `Get-MpThreatDetection` คืน 0 รายการเมื่อสแกนด้วย `-DisableRemediation` จึงใช้ผลรายไฟล์ของ MpCmdRun เป็นหลักฐานหลัก

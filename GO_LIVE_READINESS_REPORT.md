# GO_LIVE_READINESS_REPORT — PK Smart Attendance v1.0.1

> **สถานะเอกสาร:** 🟡 **ยังไม่ใช่คำขออนุมัติ Go-Live**
> - ตามคำสั่งที่ 026/2569 ข้อ 7 จะเสนอขออนุมัติ **ครั้งเดียว** เมื่อเงื่อนไขทุกข้อในหัวข้อ 2 เป็น ✅
> - เอกสารนี้จะปรับปรุงสถานะทุกครั้งที่ได้รับหลักฐานใหม่
>
> **ปรับปรุงล่าสุด:** 8 ธันวาคม 2569

## 1. สถานะการอนุมัติตามคำสั่งที่ 026/2569

| ข้อ | เรื่อง | สถานะ |
|---|---|---|
| 1 | รับมอบระดับ A พร้อมตรวจหลักฐานและ CI ล่าสุด | ✅ CI ของ PR #2 (`9817efd`) run 48049132488 ผ่าน · หลังรวมเข้า `release/v1.0.1` ดูหัวข้อ 3 |
| 2 | Merge PR #2 → `release/v1.0.1` | ✅ Merge แล้ว `2ff921e` · ก่อน Merge ตรวจ CI ผ่าน, `mergeable_state=clean` และไม่มีไฟล์ Migration, SQL หรือ Workflow ในการเปลี่ยนแปลง |
| 3 | ห้าม Merge PR #1 / Deploy Production จนกว่าสำรองข้อมูลสำเร็จ กู้คืนได้ และตั้งค่า Supabase ครบ | ⛔ ปฏิบัติตาม: **ยังไม่ Merge PR #1 และยังไม่ Deploy** |
| 5 | ขั้นตอนสำรองข้อมูลบน Windows | ✅ `BACKUP_QUICKSTART_WINDOWS.md` |
| 6 | รายงานเปรียบเทียบ Claude กับ Codex | ✅ `AI_COMPARISON_REPORT.md` (ยังไม่สรุปผลการแข่งขัน เพราะไม่พบหลักฐานของ Codex) |

## 2. เงื่อนไขก่อนเสนอขออนุมัติ Go-Live (Go / No-Go)

| # | เงื่อนไข | สถานะ | หลักฐานที่ต้องได้ | ผู้ดำเนินการ |
|---|---|---|---|---|
| G-1 | CI ของ PR #1 (head `2ff921e`) ผ่านทุกงาน | ✅ | run ใน PR #1 | ผู้พัฒนา |
| G-2 | ไม่มี Merge conflict กับ `main` | ✅ | `mergeable=true` | ผู้พัฒนา |
| G-3 | **สำรอง Production สำเร็จ** และตรวจไฟล์สมบูรณ์ | 🔴 BLOCKED | ภาพ `✔ ไฟล์สำรองชุดนี้สมบูรณ์` + `-setup.log` | เจ้าของโครงการ (`BACKUP_QUICKSTART_WINDOWS.md` ขั้น 1–5) |
| G-4 | **ทดสอบกู้คืนได้** ผ่านทุกหมวด | 🔴 BLOCKED | `restore-test-….txt` ผลรวม PASS | เจ้าของโครงการ (ขั้น 6–8) |
| G-5 | ปิดการสมัครสมาชิกเอง | ✅ | ตรวจระบบจริง `disable_signup=true` (smoke A02 PASS) | เสร็จแล้ว |
| G-6 | Site URL + Redirect URLs | ⏳ | ภาพหน้าจอ URL Configuration | เจ้าของโครงการ (`OWNER_FINAL_ACTIONS` ข้อ 2) |
| G-7 | SMTP ส่งอีเมลได้ | ⏳ | อีเมลทดสอบส่งถึง | เจ้าของโครงการ (ข้อ 3) |
| G-8 | SQL ตรวจความพร้อม G01–G03, G05–G07, G10–G12 = PASS | ⏳ | ตารางผล `check_go_live_readonly.sql` | เจ้าของโครงการ (ข้อ 5) |
| G-9 | `SUPABASE_ACCESS_TOKEN` สำหรับ Deploy Edge Function | ⏳ | ชื่อ Secret ปรากฏ (ไม่ต้องส่งค่า) | เจ้าของโครงการ (ข้อ 6) |

**ไม่ต้องรอก่อน Go-Live, แต่ต้องทำก่อนนำข้อมูลเจ้าหน้าที่จริงเข้า (ระดับ C):**
- พิกัดสำนักงาน (G04)
- MFA บัญชีสิทธิ์สูง
- UAT บนอุปกรณ์จริง
- เอกสารนโยบาย (G13–G14)

## 3. หลักฐาน CI ล่าสุด (`release/v1.0.1` = `2ff921e`)

| Workflow | Run | ผล |
|---|---|---|
| CI and Deploy (PR #1) | [48050360375](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/48050360375) | ✅ test, pg17-compat, build ผ่าน · deploy/smoke ข้าม (ทำงานเฉพาะบน `main`) |
| Backup tool (Linux Supabase PG17 + Windows + Defender) | [48050360452](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/48050360452) | ✅ linux-supabase-pg17, windows, defender-scan ผ่าน |

## 4. แผนวัน Go-Live (เมื่อได้รับอนุมัติ)

| ขั้น | การกระทำ | ผลที่ต้องได้ | ทางถอย |
|---|---|---|---|
| 1 | เจ้าของโครงการกด **2 สำรองข้อมูลตอนนี้** ใน PKSA-Backup | `✔` | — |
| 2 | Merge PR #1 → `main` | CI and Deploy บน `main`: test, build, deploy และ **smoke** เป็นสีเขียว · `version.json` = 1.0.1 | Revert PR #1 (หน้าเว็บกลับ v1.0.0 ภายในประมาณ 10 นาที) |
| 3 | Deploy Edge Function (พิมพ์ `DEPLOY`) | smoke ตอบ 401/403 ไม่ใช่ 404 | Deploy รุ่นก่อนหน้า หรือปิดฟังก์ชัน |
| 4 | ผู้ดูแลระบบเชิญบัญชีทดสอบ 1 บัญชี | อีเมลถึง → ลิงก์เปิดหน้า “ตั้งรหัสผ่านใหม่” (แก้ F1 แล้ว) → เข้าระบบได้ | ระงับบัญชีทดสอบ |
| 5 | ตรวจ smoke ซ้ำ | 11/11 PASS | — |

- ฐานข้อมูล **ไม่มีการเปลี่ยนแปลง** ในวัน Go-Live เพราะติดตั้ง v1.0.1 ไว้แล้ว
- ไม่รัน Migration ซ้ำ, ไม่ Reset และไม่ลบ `backup_v100`

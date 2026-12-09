# BACKUP_RESTORE_REPORT — การสำรองและกู้คืนฐานข้อมูล PK Smart Attendance v1.0.1

> **สรุปสถานะ: 🔴 BLOCKED (การสำรองภายนอกบนระบบจริง)**
> - เครื่องมือ ผลทดสอบสำรอง/กู้คืนในสภาพแวดล้อมทดสอบ และผลสแกนไวรัส **พร้อมและมีหลักฐานครบ**
> - แต่ **ยังไม่มีหลักฐานว่ามีไฟล์สำรองภายนอกของฐานข้อมูลจริง** จึงยังรายงานว่า “สำรองข้อมูลเสร็จแล้ว” ไม่ได้

## 1. สำเนาภายใน `backup_v100` (อยู่ในฐานข้อมูล Supabase เดียวกัน)

| รายการ | ผล | หลักฐาน |
|---|---|---|
| สร้างโดยชุด SQL ที่ 1 · รันซ้ำแล้วไม่เขียนทับ | ✅ ทดสอบใน CI ทุกครั้ง | `tests/integration/ops_sets.test.ts` |
| ไม่เปิดผ่าน API (บุคคลภายนอกอ่านไม่ได้) | ✅ ระบบจริงตอบ `PGRST106 Invalid schema: backup_v100` | `go-live/live_prod_smoke_before_merge.txt` (R03) |
| ยังอยู่ครบบนระบบจริง | 🟡 รอผล G12 จาก `supabase/ops/check_go_live_readonly.sql` (อ่านอย่างเดียว ไม่ลบ ไม่เขียน) | `OWNER_FINAL_ACTIONS.md` ข้อ 5 |
| ข้อจำกัด | ⚠️ อยู่ในฐานข้อมูลเดียวกับ Production จึง **ไม่ใช่การสำรองภายนอก** ถ้า Project เสียหายหรือถูกลบ สำเนานี้หายไปด้วย | — |

## 2. เครื่องมือสำรองภายนอก `tools/backup/PKSA-Backup.cmd` (Windows 11 · ฟรี)

| รายการ | ผล | หลักฐาน |
|---|---|---|
| ครอบคลุม | schema, ข้อมูลทุกตาราง, ฟังก์ชัน, RLS Policy, Trigger, Constraint, Index, View, Sequence, สิทธิ์ (ACL), `backup_v100` และข้อมูล Auth (users, identities, mfa_factors ฯลฯ) | `BACKUP_GUIDE.md` |
| ความสอดคล้องของข้อมูล | ใช้ snapshot เดียวกันทั้ง `pg_dump` และบัญชีรายการ (manifest) ซึ่งเก็บ md5 ของทุกแถว | `tools/backup/src/manifest.sql` |
| ทดสอบบน Supabase Postgres 17.12 (image เดียวกับ Production): สำรอง → ตรวจ → กู้คืนลงฐานว่าง → เทียบ 12 หมวด | ✅ ตรงทุกหมวด | CI “Backup tool” · `backup_tool_ci_linux-supabase-pg17.txt` |
| ทดสอบบน Windows (PowerShell 5.1, DPAPI, ACL โฟลเดอร์, Task Scheduler, ทางลัด) | ✅ ผ่าน | `backup_tool_ci_windows.txt` |
| กันกู้คืนทับ Production (`ldtzsacbkaoolyyvfyhw`) | ✅ เครื่องมือปฏิเสธ | `pksa-backup.ps1` + CI |
| สแกนไวรัส/มัลแวร์ (Microsoft Defender, ฐานข้อมูลไวรัส 1.463.608.0, ตัวควบคุม EICAR) | ✅ ไม่พบภัยคุกคามทั้ง `.cmd`, `.ps1` และไฟล์ PostgreSQL จาก EnterpriseDB (ลายเซ็น Valid) | `backup_tool_defender_scan.txt` · CI ทุกครั้งที่แก้เครื่องมือ |
| ความถูกต้องของไฟล์ที่ดาวน์โหลด | SHA-256 `35492b0cd3c5d9625d731fcc5ab62a3ab21c6907a78365e17ad0c01f32da01bd` (รุ่น 1.0.2 · 9 ธ.ค. 2569 · คำสั่งที่ 028/2569) | `BACKUP_QUICKSTART_WINDOWS.md` ขั้น 2 |
| ไฟล์สำรองหรือรหัสผ่านไม่อยู่ใน GitHub | ✅ `.gitignore` กัน `*.dump` และ `secret.dpapi` · secret scan ใน CI | — |

## 3. ข้อจำกัดที่สำรองไม่ได้ (แจ้งผู้บริหาร)
- **ไม่สำรอง** การตั้งค่า Dashboard ของ Supabase:
  - Auth providers
  - SMTP
  - URL Configuration
  - Secrets ของ Edge Function
  - API keys
- การตั้งค่าเหล่านี้ต้องตั้งใหม่ตาม `OWNER_FINAL_ACTIONS.md` ถ้าย้ายไป Project ใหม่
- รหัสผ่านผู้ใช้ถูกสำรองเป็นค่า hash จึงใช้ได้เฉพาะเมื่อกู้คืนลง Supabase Project เท่านั้น
- Session และ refresh token เดิมใช้ไม่ได้หลังกู้คืน ผู้ใช้ต้องเข้าสู่ระบบใหม่
- ไฟล์ใน Storage ไม่ได้สำรอง (ระบบนี้ไม่ใช้ Storage ระบบจริงไม่มี bucket)

## 4. ขั้นตอนตรวจไฟล์สำรองภายนอก และทดสอบกู้คืน (สำหรับเจ้าของโครงการ)
1. **ตรวจไฟล์สำรอง (ทำได้ทุกวัน · 1 นาที)**
   - ดับเบิลคลิก **PKSA-Backup** → เมนู **3 ตรวจไฟล์สำรองล่าสุด**
   - ผลที่ต้องได้ `✔ ไฟล์สำรองชุดนี้สมบูรณ์ ใช้กู้คืนได้`
   - เครื่องมือตรวจ SHA-256 ของทุกไฟล์ แล้วอ่าน dump ทั้งไฟล์
2. **ทดสอบกู้คืน (แนะนำเดือนละครั้ง · 20 นาที · ไม่แตะ Production)**
   1. สร้าง Supabase Project ใหม่ชื่อ `pksa-restore-test` (Free ได้ 2 Project)
   2. ในเครื่องมือเลือกเมนู **5 ทดสอบกู้คืนไปยังฐานข้อมูลทดสอบ** แล้ววาง Connection string ของ Project ทดสอบ
   3. ผลที่ต้องได้ `✔ ทดสอบกู้คืนผ่านทุกหมวด` (เทียบ 12 หมวด)
   4. ลบ Project ทดสอบเมื่อเสร็จ เพราะมีข้อมูลส่วนบุคคล
3. **เกณฑ์ตรวจรับ** `BACKUP_GUIDE.md` B1–B7:
   - B1 และ B6 ผ่านแล้ว
   - **B2–B5 รอเจ้าของโครงการ**
   - B7 เป็นทางเลือก

## 5. สถานะตามเกณฑ์

| เกณฑ์ | สถานะ |
|---|---|
| B1 CI Backup tool (Linux PG17 + Windows) | ✅ |
| B2 ตั้งค่าครั้งแรกบนเครื่องเจ้าของโครงการ | 🔴 BLOCKED (ไม่มีหลักฐาน) |
| B3 ชุดแรก: ตาราง ≥ 38 · ฟังก์ชัน 48 · Policy 34 · มี backup_v100 | 🔴 BLOCKED |
| B4 ตรวจไฟล์สำรองล่าสุดสมบูรณ์ | 🔴 BLOCKED |
| B5 มีชุดที่ 2 อัตโนมัติวันถัดไป | 🔴 BLOCKED |
| B6 ไม่มีไฟล์สำรองหรือรหัสผ่านใน GitHub | ✅ |
| B7 ทดสอบกู้คืนลง Project ทดสอบ (ทางเลือก) | ⏳ NOT TESTED |

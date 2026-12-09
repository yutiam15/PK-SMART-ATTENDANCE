# GO_LIVE_READINESS_REPORT — PK Smart Attendance v1.0.1

> **สถานะเอกสาร:** 🟡 **เตรียมการตรวจรับ ยังไม่ใช่คำขออนุมัติ Go-Live**
> - ตามคำสั่งที่ 027/2569 ข้อ 7 จะเสนอขออนุมัติ **ครั้งเดียว** เมื่อ G-1 ถึง G-9 เป็น ✅ ทั้งหมดและมีหลักฐานประกอบ
> - คำสั่งที่ 027/2569 ข้อ 6: ห้าม Merge PR #1 / Deploy Production จนกว่าจะมีหลักฐานสำรองและกู้คืนจริง, ตั้งค่า Supabase ครบ และ**ได้รับอนุมัติเป็นลายลักษณ์อักษร**
>
> **ผู้รับผิดชอบโครงการ:** Claude AI (คำสั่งที่ 027/2569 ข้อ 2) · **ปรับปรุงล่าสุด:** 8 ธันวาคม 2569

## 1. สถานะตามคำสั่ง

| คำสั่ง | เรื่อง | สถานะ |
|---|---|---|
| 026 ข้อ 2 | Merge PR #2 → `release/v1.0.1` | ✅ `2ff921e` |
| 026 ข้อ 4 | เอกสารเตรียมงาน (PR #3) | ✅ `e42eaac` |
| 027 ข้อ 2–3 | ยุติการเปรียบเทียบกับ Codex | ✅ `AI_COMPARISON_REPORT.md` และ `FINAL_DELIVERY_REPORT.md` หัวข้อ 8 ทำเครื่องหมายเป็นเอกสารประวัติ |
| 027 ข้อ 4 | ตรวจความปลอดภัยเครื่องมือสำรอง + ปรับคำแนะนำ Windows | ✅ แก้ BK-01 ถึง BK-04 (`SECURITY_AUDIT_REPORT.md` ส่วน C) · เครื่องมือรุ่น 1.0.1 · คู่มือ `BACKUP_QUICKSTART_WINDOWS.md` ฉบับปรับปรุง |
| 027 ข้อ 5 | แยกงานตาม G-1 ถึง G-9 | ✅ หัวข้อ 2 และ 3 |
| 027 ข้อ 6 | PR #1 / Production | ⛔ ยังไม่ Merge · ยังไม่ Deploy |
| 028 ข้อ 1 | ตรวจ CI / PR #4 / PR #1 | ✅ สอดคล้องกับรายงาน (PR #4 รวมแล้ว `d3aa25f` · PR #1 เปิดอยู่ `clean`) |
| 028 ข้อ 2–4 | ตรวจเชิงลึก BK-01–04 · หยุดเมื่อดิสก์ไม่เข้ารหัส · ไม่บันทึกข้อมูลลับ | ✅ เครื่องมือรุ่น 1.0.2 (PR #5) · `SECURITY_AUDIT_REPORT.md` ส่วน D |
| 028 ข้อ 5–7 | ตารางตรวจรับ G-1…G-9 + แบบบันทึกหลักฐาน | ✅ **`GO_LIVE_ACCEPTANCE_CHECKLIST.md`** (ใช้ฉบับนี้เป็นสถานะหลัก) |
| 028 ข้อ 8 | รายงานตรวจรับฉบับสมบูรณ์ + ข้อเสนอแนะ | ⏳ รอหลักฐาน G-3, G-4, G-6–G-9 จากเจ้าของโครงการ |

## 2. เงื่อนไข G-1 ถึง G-9: ใครทำ และใครตรวจ

| # | เงื่อนไข | ผู้ดำเนินการ | Claude ทำแทนได้ไหม | สถานะ | หลักฐาน |
|---|---|---|---|---|---|
| G-1 | CI ของ PR #1 ผ่านทุกงาน | **Claude** | ✅ ได้ | ✅ (ตรวจซ้ำทุกครั้งที่ `release/v1.0.1` เปลี่ยน) | หัวข้อ 4 |
| G-2 | ไม่มี Merge conflict กับ `main` | **Claude** | ✅ ได้ | ✅ | `mergeable=true` |
| G-3 | สำรอง Production สำเร็จ + ตรวจไฟล์สมบูรณ์ | **เจ้าของโครงการ** → Claude ตรวจหลักฐาน | ❌ ต้องใช้เครื่อง Windows และรหัสผ่านฐานข้อมูลของท่าน | 🔴 BLOCKED | ภาพ `True`, `✔ ตั้งค่าเสร็จสมบูรณ์`, `✔ ไฟล์สำรองชุดนี้สมบูรณ์` + `-setup.log` |
| G-4 | ทดสอบกู้คืนผ่านทุกหมวด | **เจ้าของโครงการ** → Claude ตรวจหลักฐาน | ❌ ต้องใช้ไฟล์สำรองในเครื่องท่าน | 🔴 BLOCKED | `restore-test-….txt` ผลรวม PASS |
| G-5 | ปิดการสมัครสมาชิกเอง | เจ้าของโครงการ (ทำแล้ว) → **Claude ตรวจ** | ตรวจได้จากภายนอก | ✅ | smoke A02 PASS (`final/prod_smoke_20261208.txt`) |
| G-6 | Site URL + Redirect URLs | **เจ้าของโครงการ** | ❌ ต้องใช้สิทธิ์ Supabase Dashboard | ⏳ | ภาพหน้าจอ URL Configuration |
| G-7 | SMTP ส่งอีเมลได้ | **เจ้าของโครงการ** | ❌ ต้องใช้สิทธิ์ Dashboard และบัญชีอีเมลของหน่วยงาน | ⏳ | ภาพหน้าจอผลส่งอีเมลทดสอบ |
| G-8 | SQL ตรวจความพร้อมไม่มี FAIL | **เจ้าของโครงการ** รัน → **Claude** วิเคราะห์ผล | ❌ ต้องใช้สิทธิ์ SQL Editor | ⏳ | ตารางผล G01–G16 |
| G-9 | `SUPABASE_ACCESS_TOKEN` | **เจ้าของโครงการ** | ❌ ต้องใช้บัญชีของท่าน · Claude อ่านรายการ Secrets ไม่ได้ (ตรวจแล้ว: HTTP 403) | ⏳ | ภาพหน้าจอรายการ Secrets ที่เห็น**เฉพาะชื่อ** |

**สรุปการแบ่งงาน:** Claude ทำและตรวจแล้ว G-1, G-2, G-5 · เจ้าของโครงการต้องทำ 6 รายการ (G-3, G-4, G-6, G-7, G-8, G-9) · ใช้เวลารวมประมาณ **1 ชั่วโมง**

## 3. คำแนะนำทีละขั้นตอนสำหรับเจ้าของโครงการ (ทำตามลำดับ)

| ลำดับ | เงื่อนไข | ขั้นตอน | ลิงก์ | สิ่งที่ต้องกด | ผลที่ต้องปรากฏ | เวลา |
|---|---|---|---|---|---|---|
| 1 | G-6 | ตั้งลิงก์ในอีเมล | [URL Configuration](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/auth/url-configuration) | **Site URL** = `https://yutiam15.github.io/PK-SMART-ATTENDANCE/` → **Save** · **Add URL** = `https://yutiam15.github.io/PK-SMART-ATTENDANCE/**` → **Save** · ลบรายการ `yutiam15.github.io` แบบกว้างอื่น | Site URL และ Redirect URL มี 1 รายการตามนี้ | 2 นาที |
| 2 | G-7 | ตั้ง SMTP | [SMTP Settings](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/auth/smtp) | ทำตาม `OWNER_FINAL_ACTIONS.md` ข้อ 3 | ส่งอีเมลทดสอบถึงกล่องจดหมาย | 15 นาที |
| 3 | G-3, G-4 | สำรองข้อมูล + ทดสอบกู้คืน | [BACKUP_QUICKSTART_WINDOWS.md](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/BACKUP_QUICKSTART_WINDOWS.md) | ขั้น 0–10 | `True` → `✔ ตั้งค่าเสร็จสมบูรณ์` → `✔ ไฟล์สำรองชุดนี้สมบูรณ์` → `✔ ทดสอบกู้คืนผ่านทุกหมวด` | 35 นาที |
| 4 | G-8 | SQL ตรวจความพร้อม (อ่านอย่างเดียว) | [SQL Editor](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/sql/new) · [ไฟล์ SQL](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/check_go_live_readonly.sql) | ในหน้าไฟล์ กด **Copy raw file** → วางใน SQL Editor → **Run** | G01–G03, G05–G07, G10–G12 = `PASS` (G04, G08, G13, G14 = `รอทำ` ได้) | 3 นาที |
| 5 | G-9 | ใส่กุญแจ Deploy | [Supabase Tokens](https://supabase.com/dashboard/account/tokens) → [GitHub Secrets](https://github.com/yutiam15/PK-SMART-ATTENDANCE/settings/secrets/actions) | **Generate new token** ชื่อ `github-edge-deploy` → คัดลอก → **New repository secret** Name `SUPABASE_ACCESS_TOKEN` → วาง → **Add secret** | รายการ Secrets มีชื่อ `SUPABASE_ACCESS_TOKEN` | 5 นาที |
| 6 | — | ส่งหลักฐานกลับ 📤 | — | ภาพหน้าจอลำดับ 1, 2, 5 · ไฟล์และภาพตาม `BACKUP_QUICKSTART_WINDOWS.md` ส่วน ค · ตารางผลลำดับ 4 | — | — |

**ห้ามส่ง:** รหัสผ่าน, Token, Connection string และไฟล์สำรอง · ภาพหน้าจอ Secrets จะเห็นเฉพาะชื่อ ไม่เห็นค่า

## 4. หลักฐาน CI ล่าสุดของ `release/v1.0.1`

| Workflow | Run | ผล |
|---|---|---|
| CI and Deploy (PR #1, `2ff921e`) | [48050360375](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/48050360375) | ✅ test, pg17-compat, build · deploy/smoke ข้าม (ทำงานเฉพาะบน `main`) |
| Backup tool รุ่น 1.0.0 (`2ff921e`) | [48050360452](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/48050360452) | ✅ linux-supabase-pg17, windows, defender-scan |
| Backup tool รุ่น 1.0.1 (`3acdbc7`, คำสั่งที่ 027) | [48054669399](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/48054669399) | ✅ linux-supabase-pg17, windows (selftest ใหม่: ตัดข้อมูลบุคลากรออกจาก log, ตรวจการเข้ารหัสดิสก์), defender-scan (EICAR ตรวจพบ, `.cmd`/`.ps1` ไม่พบภัยคุกคาม) · `final/backup_tool_v101_ci.txt` |
| CI and Deploy (`3acdbc7`) | [48054669387](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/48054669387) | ✅ |

## 5. ขั้นตอนเมื่อเงื่อนไขครบ (คำสั่งที่ 027/2569 ข้อ 7)
1. Claude ตรวจหลักฐาน G-3, G-4, G-6 ถึง G-9 แล้วปรับสถานะในหัวข้อ 2
2. Claude จัดทำ **คำขออนุมัติ Go-Live ฉบับเดียว** พร้อมหลักฐานทุกรายการ ผลกระทบ และทางถอย
3. เจ้าของโครงการ**อนุมัติเป็นลายลักษณ์อักษร**
4. ดำเนินการตามแผนวัน Go-Live (หัวข้อ 6)

## 6. แผนวัน Go-Live (หลังได้รับอนุมัติเป็นลายลักษณ์อักษรแล้วเท่านั้น)

| ขั้น | การกระทำ | ผลที่ต้องได้ | ทางถอย |
|---|---|---|---|
| 1 | เจ้าของโครงการกด **2 สำรองข้อมูลตอนนี้** ใน PKSA-Backup | `✔` | — |
| 2 | Merge PR #1 → `main` | CI and Deploy บน `main`: test, build, deploy และ **smoke** เป็นสีเขียว · `version.json` = 1.0.1 | Revert PR #1 (หน้าเว็บกลับ v1.0.0 ภายในประมาณ 10 นาที) |
| 3 | Deploy Edge Function (พิมพ์ `DEPLOY`) | smoke ตอบ 401/403 ไม่ใช่ 404 | Deploy รุ่นก่อนหน้า หรือปิดฟังก์ชัน |
| 4 | ผู้ดูแลระบบเชิญบัญชีทดสอบ 1 บัญชี | อีเมลถึง → ลิงก์เปิดหน้า “ตั้งรหัสผ่านใหม่” → เข้าระบบได้ | ระงับบัญชีทดสอบ |
| 5 | ตรวจ smoke ซ้ำ | 11/11 PASS | — |

- ฐานข้อมูล **ไม่มีการเปลี่ยนแปลง** ในวัน Go-Live
- ไม่รัน Migration ซ้ำ, ไม่ Reset และไม่ลบ `backup_v100`

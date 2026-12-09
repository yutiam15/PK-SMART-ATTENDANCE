# คู่มือเจ้าของโครงการ — อัปเกรด PK Smart Attendance เป็น v1.0.1 (ทำบนโทรศัพท์ได้)

> **ฉบับสรุปสุดท้าย (5 ธ.ค. 2569):** สิ่งที่ต้องทำเองทั้งหมดรวมไว้ที่ [OWNER_FINAL_ACTIONS.md](OWNER_FINAL_ACTIONS.md) ให้ทำตามเอกสารนั้นเป็นหลัก ส่วนคู่มือนี้ใช้เป็นรายละเอียดประกอบ

> ไม่ต้องเขียนโปรแกรม · ทุกขั้นมี ① ลิงก์ ② สิ่งที่ต้องกด/คัดลอก ③ ผลที่ต้องได้ ④ เมื่อไรต้องหยุด ⑤ วิธีแก้
> **กติกา:** ทำทีละขั้นตามลำดับ · ขั้นที่มีป้าย 📤 ให้ส่งผลให้ผู้ตรวจก่อน แล้วรอคำตอบ “ทำต่อได้” จึงทำขั้นถัดไป
> **📍 สถานะปัจจุบัน (5 ธ.ค. 2569): ชุด SQL 1–4 ผ่านแล้ว · ตั้ง Variables/Secrets แล้ว · CI ผ่าน · ยังไม่ Merge → ทำ **ขั้นที่ 10B สำรองข้อมูลภายนอก** ก่อนขั้นที่ 11**
> ห้ามลบ Project · ห้าม Reset ฐานข้อมูล · ห้ามปิด RLS · ห้ามใส่ Secret key ลงใน GitHub Variables · **ยังไม่นำข้อมูลเจ้าหน้าที่จริงเข้า**

## วิธีคัดลอกคำสั่ง SQL บนโทรศัพท์ (ใช้กับขั้น 1, 3, 4, 6)
1. แตะลิงก์ “เปิดไฟล์” ของขั้นนั้น (หน้า GitHub)
2. แตะปุ่ม **Copy raw file** (ไอคอนแผ่นซ้อน มุมขวาบนของกรอบโค้ด) — ถ้าไม่เห็น ให้หมุนจอแนวนอน หรือแตะลิงก์ “ไฟล์ดิบ” แล้วกดค้าง → **เลือกทั้งหมด** → **คัดลอก**
3. แตะลิงก์ [SQL Editor](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/sql/new) → แตะในช่องว่าง → กดค้าง → **วาง** → แตะปุ่ม **Run** (หรือ Ctrl+Enter บนคอมพิวเตอร์)
4. ถ้า Supabase ถามว่า “This query has destructive operations” ให้ตรวจว่าวางไฟล์ถูกขั้น แล้วกด **Run this query** (ชุดคำสั่งมี `drop function`/`revoke` ของโครงสร้าง ไม่มีการลบข้อมูล)
5. ส่งผล: แตะ **Export → Copy as CSV** (หรือแคปหน้าจอให้เห็นทุกแถว) แล้วส่งให้ผู้ตรวจ

> แนะนำใช้คอมพิวเตอร์สำหรับขั้น 3 และ 6 (ไฟล์ยาว ~115 KB) · ถ้าใช้โทรศัพท์ ให้ตรวจว่าวางครบ: บรรทัดท้ายสุดของช่องต้องเป็น `… as จำนวน_policy;`

---

## ขั้นที่ 1 — สำรองข้อมูล + ตรวจความพร้อม 📤
- ① เปิดไฟล์: [set1_backup_and_precheck.sql](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set1_backup_and_precheck.sql) · [ไฟล์ดิบ](https://raw.githubusercontent.com/yutiam15/PK-SMART-ATTENDANCE/release/v1.0.1/supabase/ops/set1_backup_and_precheck.sql)
- ② คัดลอกทั้งไฟล์ → วางใน SQL Editor → Run
- ③ ผลที่ต้องได้ (ตาราง 21 แถว เลข 00–20):
  - แถว **00** มีคำว่า `ไม่ตรง 0` และเวลาที่สำรอง
  - แถว **04** และ **09** = `(ว่าง)`
  - แถว **07** = `MISSING=9 · UNCHANGED=19 · V1_0_0=22`
  - แถว **08** = `(ไม่มี — ตรงกับ Repository)`
  - แถว **11** = `ACTIVE · …DIRECTOR…`
  - แถว **19** = `0 / 0 / 0`
- ④ หยุดถ้า: มีกรอบสีแดง (Error) · แถว 00 ขึ้น “ไม่พบสำเนา” หรือ “ไม่ตรง” มากกว่า 0 · แถว 08 มีรายการ `DIFFERENT`
- ⑤ วิธีแก้: ห้ามทำขั้นที่ 3 · ส่งผลทั้งตารางให้ผู้ตรวจ · การรันขั้นนี้ซ้ำทำได้ (ถ้ามีสำเนาแล้วจะไม่เขียนทับ)
- เสริม (แนะนำมาก): สำรองนอกระบบด้วย [Database → Backups](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/database/backups/scheduled) ตรวจว่ามีรายการสำรองล่าสุด (แผนฟรีอาจไม่มี — ดู `DATABASE_BACKUP_GUIDE.md`)

## ขั้นที่ 2 — ส่งผลขั้นที่ 1 ให้ผู้ตรวจ แล้วรอ “ทำต่อได้”
- ส่งผลตาราง (CSV หรือภาพ) · ผู้ตรวจจะยืนยันว่าตรงกับที่คาด หรือบอกวิธีแก้

## ขั้นที่ 3 — ติดตั้ง Security Patch v1.0.1 (ฐานข้อมูล)
- ① เปิดไฟล์: [set2_apply_v1.0.1.sql](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set2_apply_v1.0.1.sql) · [ไฟล์ดิบ](https://raw.githubusercontent.com/yutiam15/PK-SMART-ATTENDANCE/release/v1.0.1/supabase/ops/set2_apply_v1.0.1.sql)
- ② คัดลอกทั้งไฟล์ → วางใน SQL Editor (New query ใหม่) → Run
- ③ ผลที่ต้องได้: 1 แถว `ติดตั้งสำเร็จ — ทำชุดที่ 3 ต่อ` · จำนวนฟังก์ชัน และ `จำนวน_policy` = 34
- ④ หยุดถ้า: มี Error
- ⑤ วิธีแก้: ทั้งชุดอยู่ใน transaction เดียว — ถ้า Error **ไม่มีอะไรเปลี่ยน** · อ่านข้อความ:
  - `STOP: ยังไม่มีสำเนา backup_v100` → ทำขั้นที่ 1 ก่อน
  - `STOP: ฐานข้อมูลติดตั้ง v1.0.1 แล้ว` → ข้ามไปขั้นที่ 4
  - ข้อความอื่น → แคปหน้าจอส่งผู้ตรวจ (ห้ามแก้ไฟล์เอง)
  - ถ้าวางไฟล์ไม่ครบ (บนโทรศัพท์) จะขึ้น syntax error → ไม่มีอะไรเปลี่ยน ให้คัดลอกใหม่

## ขั้นที่ 4 — ตรวจรับหลังติดตั้ง 📤
- ① เปิดไฟล์: [set3_postcheck.sql](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set3_postcheck.sql) · [ไฟล์ดิบ](https://raw.githubusercontent.com/yutiam15/PK-SMART-ATTENDANCE/release/v1.0.1/supabase/ops/set3_postcheck.sql)
- ② คัดลอก → วาง → Run (ส่วนแรกคำนวณสรุปรายวันใหม่ ไม่แตะข้อมูลต้นฉบับ · รันซ้ำได้)
- ③ ผลที่ต้องได้: แถว P01–P13 (รวม **P01b** และ P11b) = `PASS` ทุกแถว · P14–P17 = `INFO` (ข้อมูลประกอบ)
  - P01 ช่องรายละเอียดขึ้น `ครบ · ตรงทุกไบต์ 48/48` (หรือ `… · ต่างเฉพาะขึ้นบรรทัด (CRLF) N ตัว — ตรรกะเหมือนเดิม` ถ้าข้อความถูกแปลงระหว่างคัดลอก) · P01b = `ครบ`
  - P14 ควรเป็น “มีแล้ว · … 844.7 ตร.กม.” · P15 แสดงสถานะยืนยันพิกัดสำนักงาน · P16 รายชื่อผู้มีสิทธิ์พิเศษที่ยังไม่ตั้ง MFA (ปกติในตอนนี้)
- ④ หยุดถ้า: มี `FAIL` แม้แถวเดียว
- ⑤ วิธีแก้: ส่งผลให้ผู้ตรวจ · ถ้าระบบใช้งานไม่ได้และผู้ตรวจแนะนำ → ขั้นฉุกเฉิน R (ท้ายเอกสาร)
- ถ้า P14 = “ยังไม่มี” → รัน [10_boundary_TH-17.sql](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/seed/10_boundary_TH-17.sql) ผลต้องเป็น `{"ok": true, "area_km2": 844.7…}`

## ขั้นที่ 4A — (เสร็จแล้ว) P01 FAIL 29 ฟังก์ชัน → วินิจฉัยแบบอ่านอย่างเดียว 📤
> ผลวิเคราะห์: [docs/P01_RCA_v1.0.1.md](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/docs/P01_RCA_v1.0.1.md) · ทำซ้ำอาการได้บนฐานข้อมูลรุ่นเดียวกับ Production เมื่อข้อความชุดที่ 2 ถูกแปลงขึ้นบรรทัดเป็น CRLF ระหว่างคัดลอก (ไม่เปลี่ยนตรรกะ) — **ต้องยืนยันด้วยขั้นนี้ก่อน**
> **ห้ามรันชุดที่ 2 ซ้ำ · ห้ามรันชุดที่ 5 (ย้อนกลับ) · ห้ามลบ schema `backup_v100`** — ระบบยังใช้งานได้ตามปกติ

**4A.1 ชุดวินิจฉัย (อ่านอย่างเดียว ไม่แก้อะไร)**
- ① เปิดไฟล์: [diag_p01_functions.sql](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/diag_p01_functions.sql) · [ไฟล์ดิบ](https://raw.githubusercontent.com/yutiam15/PK-SMART-ATTENDANCE/release/v1.0.1/supabase/ops/diag_p01_functions.sql)
- ② คัดลอกทั้งไฟล์ → [SQL Editor](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/sql/new) → วาง → **Run** (ไม่มีคำเตือน destructive เพราะเป็น SELECT ล้วน)
- ③ ผลที่คาด: 48 แถว · คอลัมน์ `ความปลอดภัย` = `ตรง` **ทุกแถว** · คอลัมน์ `ผลจำแนก` = `ต่างเฉพาะขึ้นบรรทัด (CRLF)` 29 แถว และ `ตรงทุกไบต์` 19 แถว
- ④ ส่งผล: **Export → Copy as CSV** (ต้องครบ 48 แถว) ส่งให้ผู้ตรวจ แล้ว**รอคำตอบ** — ห้ามแก้ไขใด ๆ เอง
- ⑤ ถ้าเห็น `เนื้อหาต่าง` / `ไม่พบ` / `ไม่อยู่ใน Repository` หรือ `ความปลอดภัย` ไม่ใช่ `ตรง` → หยุด ส่งผลทันที (ผู้ตรวจจะเตรียมชุดแก้เฉพาะจุดพร้อมวิธีย้อนกลับ ให้อนุมัติก่อนรัน)

| ผลจำแนกที่เห็น | ความหมาย | ผู้ตรวจจะทำ |
|---|---|---|
| ตรงทุกไบต์ | ตรงกับ Repository ทุกตัวอักษร | — |
| ต่างเฉพาะขึ้นบรรทัด (CRLF) | ต่างเพียงรหัสขึ้นบรรทัดจากการคัดลอก ตรรกะเหมือนเดิม | ให้ทำ 4A.2 |
| ต่างเฉพาะช่องว่างท้ายบรรทัด / รูปแบบ Unicode / ช่องว่าง | ข้อความถูกจัดรูปแบบ | ตรวจรายฟังก์ชัน · อาจเตรียมชุดคืน source (ขออนุมัติก่อน) |
| เนื้อหาต่าง | ตรรกะต่างจริง | เตรียม patch เฉพาะฟังก์ชัน + ตรวจก่อน/หลัง + ย้อนกลับ (ขออนุมัติก่อน) |

**4A.2 รันชุดที่ 3 ฉบับปรับปรุง (ทำเมื่อผู้ตรวจตอบ “ทำต่อได้” หลัง 4A.1)**
- ① เปิด [set3_postcheck.sql](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set3_postcheck.sql) **ฉบับล่าสุด** (มีแถว P01b) · [ไฟล์ดิบ](https://raw.githubusercontent.com/yutiam15/PK-SMART-ATTENDANCE/release/v1.0.1/supabase/ops/set3_postcheck.sql)
- ② คัดลอก → วาง → Run (รันซ้ำได้ ส่วนแรกคำนวณสรุปรายวันใหม่เท่านั้น ไม่แตะข้อมูลต้นฉบับ)
- ③ ผลที่ต้องได้: P01, **P01b**, P02–P13, P11b = `PASS` ทุกแถว · P01 รายละเอียด `ครบ · ตรงทุกไบต์ 19/48 · ต่างเฉพาะขึ้นบรรทัด (CRLF) 29 ตัว — ตรรกะเหมือนเดิม` (ถ้าสาเหตุคือ CRLF)
- ④ หยุดถ้า: มี `FAIL` แม้แถวเดียว → ส่งผลทั้งตาราง
- ⑤ ส่งผลทั้งตาราง (Copy as CSV) ให้ผู้ตรวจ → รอ “ทำต่อได้” ก่อนขั้นที่ 6

**วิธีคัดลอกให้ข้อความไม่ถูกแปลง (ครั้งต่อไป):** ใช้คอมพิวเตอร์ → หน้าไฟล์บน GitHub → ปุ่ม **Copy raw file** → วางใน SQL Editor โดยตรง (ไม่ผ่าน Word/LINE/Notepad/อีเมล)

## ขั้นที่ 5 — ส่งผลขั้นที่ 4 ให้ผู้ตรวจ แล้วรอ “ทำต่อได้”

## ขั้นที่ 6 — สร้างผู้ดูแลระบบแยกจากผู้อำนวยการ (ทางเลือก B)
**6.1 สร้างบัญชีใน Auth**
- ① [Authentication → Users](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/auth/users)
- ② แตะ **Add user → Create new user** → ใส่อีเมลของผู้ดูแลระบบ (ต้องไม่ใช่อีเมลผู้อำนวยการ) + รหัสผ่านชั่วคราวที่คาดเดายาก → ติ๊ก **Auto Confirm User** → Create
- ③ ผล: รายชื่อมีอีเมลใหม่
- ④/⑤ ถ้าขึ้นว่าอีเมลซ้ำ → ใช้บัญชีเดิมได้ ข้ามไป 6.2

**6.2 ให้สิทธิ์ SYSTEM_ADMIN**
- ① เปิดไฟล์: [set4_bootstrap_system_admin_B.sql](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set4_bootstrap_system_admin_B.sql) · [ไฟล์ดิบ](https://raw.githubusercontent.com/yutiam15/PK-SMART-ATTENDANCE/release/v1.0.1/supabase/ops/set4_bootstrap_system_admin_B.sql)
- ② คัดลอก → วาง → **แก้ 4 บรรทัดในกรอบ ▼** (อีเมลจาก 6.1, รหัสบุคลากร เช่น `ADM001`, ชื่อ, นามสกุล — ใส่ระหว่างเครื่องหมาย `' '`) → Run
- ③ ผลที่ต้องได้: ตาราง `ADM001 | ACTIVE | EMPLOYEE, SYSTEM_ADMIN | ผู้ดูแลระบบ (ทางเลือก B) ✔` และ `DIR001 | ACTIVE | EMPLOYEE, DIRECTOR | ผู้อำนวยการ`
- ④ หยุดถ้า: Error ที่ขึ้นต้นด้วย `STOP:`
- ⑤ วิธีแก้ตามข้อความ: `ยังไม่ได้แก้อีเมล/ชื่อ` → แก้ 4 บรรทัด · `ไม่พบอีเมล` → ตรวจตัวสะกด/ทำ 6.1 · `ต้องใช้บัญชีแยกจากผู้อำนวยการ` → ใช้อีเมลอื่น · `รหัสบุคลากร … ถูกใช้แล้ว` → เปลี่ยนรหัส · ทุกกรณี **ไม่มีอะไรเปลี่ยน** และรันซ้ำได้
- 6.3 ผู้ดูแลระบบเข้าเว็บ → เมนู **บัญชีของฉัน** → เปลี่ยนรหัสผ่านทันที

## ขั้นที่ 7 — เตรียม Deploy Edge Function (เชิญ/ระงับผู้ใช้)
- ① [Edge Functions ของ Project](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/functions) → ดูว่ามี `admin-invite-user` อยู่แล้วหรือไม่ (แจ้งผู้ตรวจพร้อมผลขั้นที่ 4)
- ② ทำ 7.1–7.2 ไว้ก่อน (สร้าง token + ใส่ GitHub Secret) — การกด Deploy จริงอยู่ที่ **ขั้นที่ 11.2** เพราะปุ่ม “Run workflow” ของ GitHub จะปรากฏหลังไฟล์ workflow อยู่ใน `main` แล้วเท่านั้น
- ระหว่างรอ (ฐานข้อมูล 1.0.1 + Edge Function เดิม/ยังไม่มี): การเชิญ/ระงับผู้ใช้ผ่านหน้าเว็บอาจใช้ไม่ได้ชั่วคราว แต่ฐานข้อมูลยังตรวจสิทธิ์ทุกคำขอ (`service_provision_profile` รุ่น 1.0.1) · ยังไม่มีข้อมูลเจ้าหน้าที่จริง จึงไม่กระทบการใช้งาน
- ทางเลือกสำหรับคอมพิวเตอร์ (Deploy ก่อน merge ได้): `npx supabase login` → `npx supabase secrets set ALLOWED_ORIGIN=https://yutiam15.github.io --project-ref ldtzsacbkaoolyyvfyhw` → `npx supabase functions deploy admin-invite-user --project-ref ldtzsacbkaoolyyvfyhw` (รันในโฟลเดอร์ Repository ที่ checkout `release/v1.0.1`)

**7.1 สร้าง Access token ของ Supabase** (ทำครั้งเดียว)
- ① [Account → Access Tokens](https://supabase.com/dashboard/account/tokens) → **Generate new token** → ตั้งชื่อ `github-pksa` → คัดลอกค่า (แสดงครั้งเดียว)
- ⑤ ห้ามส่งค่านี้ทางแชต/อีเมล · ถ้ารั่ว ให้กด Revoke แล้วสร้างใหม่

**7.2 ใส่เป็น GitHub Secret**
- ① [New repository secret](https://github.com/yutiam15/PK-SMART-ATTENDANCE/settings/secrets/actions/new)
- ② Name = `SUPABASE_ACCESS_TOKEN` · Secret = ค่าจาก 7.1 → **Add secret**
- ③ ผล: เห็นชื่อ `SUPABASE_ACCESS_TOKEN` ในรายการ Repository secrets (ค่าถูกซ่อน)

**7.3 รัน Deploy → ทำที่ขั้นที่ 11.2 (หลัง merge)**
- ① [Actions → Deploy Edge Function](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/workflows/deploy-edge-function.yml)
- ② แตะ **Run workflow** → Branch = `main` → ช่องยืนยันพิมพ์ `DEPLOY` → **Run workflow**
- ③ ผล: งาน `check` และ `deploy` เป็นเครื่องหมายถูกสีเขียว · ในหน้าสรุปมี `ไม่มี JWT → HTTP 401` และ `origin อื่น → HTTP 401/403`
- ④ หยุดถ้า: เครื่องหมาย ✗ สีแดง
- ⑤ วิธีแก้: `ยังไม่ได้ตั้ง Repository secret SUPABASE_ACCESS_TOKEN` → ทำ 7.2 · `Unauthorized`/`401` ตอน deploy → token หมดอายุ ทำ 7.1–7.2 ใหม่ · อื่น ๆ → ส่งลิงก์หน้างานนั้นให้ผู้ตรวจ
- ลำดับ: ฐานข้อมูล (ขั้น 3–6) → หน้าเว็บ (ขั้น 11) → Edge Function (ขั้น 11.2 ทันทีหลัง merge)

## ขั้นที่ 8 — ตั้ง GitHub Variables ⚠️ (พบปัญหาจริง)
> **ผลตรวจจาก Build จริงบน PR (run 47443425976) และ Build ของเว็บปัจจุบันบน `main` (run 47400785585): `VITE_SUPABASE_URL` = ว่าง · `VITE_APP_ENV` = ไม่ได้ตั้ง (ระบบใช้ demo) · มีเฉพาะ `VITE_SUPABASE_ANON_KEY`** → เว็บปัจจุบันน่าจะขึ้น “ยังไม่ได้ตั้งค่า Supabase” และยังไม่เชื่อมฐานข้อมูลจริง
> สาเหตุที่พบบ่อย: ใส่ไว้ในแท็บ **Secrets** แทน **Variables** หรือพิมพ์ชื่อไม่ตรง · หลัง merge ระบบใหม่จะ**หยุด Build** ถ้ายังไม่ได้ตั้ง URL (เว็บเดิมไม่ถูกเปลี่ยน)
- ① [Settings → Variables](https://github.com/yutiam15/PK-SMART-ATTENDANCE/settings/variables/actions)
- ② ต้องมี 3 ค่า (แก้ด้วยปุ่มดินสอ):
  | ชื่อ | ค่า |
  |---|---|
  | `VITE_SUPABASE_URL` | `https://ldtzsacbkaoolyyvfyhw.supabase.co` |
  | `VITE_SUPABASE_PUBLISHABLE_KEY` | ค่าที่ขึ้นต้น `sb_publishable_` จาก [API Keys](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/settings/api-keys) |
  | `VITE_APP_ENV` | `production` |
- ③ ผล: เปิด [Pull Request #1 → Checks](https://github.com/yutiam15/PK-SMART-ATTENDANCE/pull/1/checks) งาน `build` ผ่าน และสรุปมีตาราง “ตรวจ GitHub Variables” ที่ไม่มีคำว่า “ไม่ได้ตั้ง” ในแถว URL/Publishable
- ④ หยุดถ้า: Build แจ้ง Secret key / service_role → **ลบค่านั้นทันที** และ Rotate คีย์ใน Supabase
- ⑤ `VITE_SUPABASE_ANON_KEY` (คีย์ anon แบบเดิม) ใช้แทน Publishable ได้ · ห้ามใส่ `sb_secret_…`

## ขั้นที่ 9 — ผู้อำนวยการยืนยันพิกัดสำนักงาน (ทำที่สำนักงานจริง)
- ① https://yutiam15.github.io/PK-SMART-ATTENDANCE/#/admin (เข้าด้วยบัญชี DIR001) · ทำหลังขั้นที่ 11 (หน้าเว็บ 1.0.1) จะมีช่องบันทึกเหตุผล แต่หน้าเว็บ 1.0.0 ก็ยืนยันได้
- ② ส่วน “สำนักงาน” → เปิดแผนที่ตรวจว่าจุดตรงอาคาร → **ยืนยันพิกัด**
- ③ ผล: สถานะ “ยืนยันแล้ว” · หน้าหลักไม่มีคำเตือนพิกัด · ชุดที่ 3 แถว P15 = “ยืนยันแล้ว”
- ④ หยุดถ้า: จุดบนแผนที่ไม่ตรงอาคาร → **ห้ามยืนยัน** ให้ผู้ดูแลระบบ (ADM001) บันทึกพิกัดใหม่ก่อน
- ผู้พัฒนาไม่ได้ยืนยันพิกัดแทน

## ขั้นที่ 10 — ตั้ง MFA (เตรียมไว้ ยังไม่เปิดบังคับ)
- ① ทุกบัญชีที่มีสิทธิ์พิเศษ (DIR001, ADM001, ผู้อนุมัติสำรอง) เปิด https://yutiam15.github.io/PK-SMART-ATTENDANCE/#/account
- ② ส่วน MFA → สแกน QR ด้วยแอป Google/Microsoft Authenticator → ใส่รหัส 6 หลัก → **ออกจากระบบแล้วเข้าใหม่** (ระดับ aal2) → กด **เพิ่มอุปกรณ์สำรอง** สแกนด้วยอุปกรณ์เครื่องที่สอง
- ③ ผล: หน้า “บัญชีของฉัน” แสดง “เปิดใช้ MFA แล้ว (2 อุปกรณ์)” · ชุดที่ 3 แถว P16 = `(ครบทุกคน)`
- ④ **ยังไม่เปิด “บังคับ MFA”** จนกว่า P16 = `(ครบทุกคน)` และทุกคนมีอุปกรณ์สำรอง (ถ้ากดเปิดก่อน ระบบจะปฏิเสธด้วย `MFA_NOT_READY` พร้อมรายชื่อที่ยังไม่พร้อม)
- ⑤ ทำอุปกรณ์หาย: ใช้อุปกรณ์สำรอง · ถ้าหายทั้งสองเครื่อง ดู `ADMIN_MANUAL.md` ส่วน “กู้คืนการเข้าถึง MFA”

## ขั้นที่ 10B — ตั้งเครื่องมือสำรองฐานข้อมูลในเครื่องของท่าน (Windows 11 · ฟรี) 📤 — **ทำก่อน Merge**
> Supabase แผน Free ไม่มีการสำรองอัตโนมัติ · คู่มือเต็ม: [BACKUP_GUIDE.md](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/BACKUP_GUIDE.md)
- ① ดาวน์โหลด [PKSA-Backup.cmd](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/tools/backup/PKSA-Backup.cmd) (ปุ่ม **Download raw file**) และคัดลอก Connection string แบบ **Session pooler** จาก [หน้า Connect](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw?showConnect=true)
- ② ดับเบิลคลิกไฟล์ → (ถ้าขึ้น Windows protected your PC: More info → Run anyway) → คลิกขวาวาง Connection string → Enter → พิมพ์รหัสผ่านฐานข้อมูล → Enter → รอ
- ③ ผลที่ต้องได้: `✔ ตั้งค่าเสร็จสมบูรณ์ — ต่อไปเครื่องจะสำรองให้อัตโนมัติวันละครั้ง` · ฟังก์ชัน 48 · RLS Policy 34 · มี backup_v100
- ④ หยุดถ้า: มีบรรทัด `✘` สีแดง
- ⑤ ส่งผล: ภาพหน้าจอสุดท้าย + ไฟล์บันทึก `C:\PKSA-Backup\logs\…-setup.log` (ไม่มีรหัสผ่าน/ข้อมูลบุคลากร) · วันถัดไปตรวจเมนูสถานะว่ามี “ชุดสำรอง: 2 ชุด”
- ⚠️ เครื่องมือนี้อ่านฐานข้อมูลอย่างเดียว ไม่แก้ Production · ไฟล์สำรองมีข้อมูลส่วนบุคคล — ห้ามส่งทาง LINE/อีเมล/GitHub

## ขั้นที่ 11 — อนุมัติเผยแพร่ → Merge → Deploy Edge Function (ทำเมื่อผู้ตรวจยืนยันผลขั้น 4, ขั้น 10B สำเร็จ และอนุมัติการเผยแพร่แล้วเท่านั้น · กด “สำรองข้อมูลตอนนี้” ก่อน Merge)
- ① [Pull Request #1](https://github.com/yutiam15/PK-SMART-ATTENDANCE/pull/1)
- ② ถ้าเป็น Draft → แตะ **Ready for review** → ตรวจว่า Checks เขียวทั้งหมด → **Merge pull request** → **Confirm merge**
- ③ ผล: [Actions](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions) งาน `CI & Deploy` บน `main` มี test / build / deploy เป็นสีเขียว
- ④ หยุดถ้า: งานใดเป็นสีแดง → หน้าเว็บเดิมยังทำงาน (ไม่ถูกเปลี่ยน) ส่งลิงก์ให้ผู้ตรวจ
- **11.2** ทันทีหลัง merge: ทำขั้น 7.3 (Actions → Deploy Edge Function → Run workflow → Branch `main` → พิมพ์ `DEPLOY`)

## ขั้นที่ 12 — ตรวจหน้าเว็บจริง
- ① https://yutiam15.github.io/PK-SMART-ATTENDANCE/version.json → ต้องเห็น `"version":"1.0.1"`
- ② เปิดแอปที่ติดตั้งไว้ → ต้องมีแถบ “มีโปรแกรมเวอร์ชันใหม่” → แตะอัปเดต → ท้ายหน้าแสดง v1.0.1
- ③ ทำ UAT ตาม `UAT_DEVICES.md` ด้วยบัญชีทดสอบ (ไม่ใช่ข้อมูลเจ้าหน้าที่จริง)
- ⑤ ยังเห็น 1.0.0 → รอ 2–3 นาทีแล้วรีเฟรช · ปิดแอปแล้วเปิดใหม่

---

## ขั้นฉุกเฉิน R — ย้อนกลับฐานข้อมูลเป็น v1.0.0 (ทำเมื่อผู้ตรวจแนะนำเท่านั้น)
- ① [set5_rollback_to_v1.0.0.sql](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set5_rollback_to_v1.0.0.sql) · [ไฟล์ดิบ](https://raw.githubusercontent.com/yutiam15/PK-SMART-ATTENDANCE/release/v1.0.1/supabase/ops/set5_rollback_to_v1.0.0.sql)
- ② คัดลอก → วาง → Run
- ③ ผล: แถว 07 = `MISSING=9 · UNCHANGED=19 · V1_0_0=22` · แถว 08 = `(ไม่มี — ตรงกับ Repository)`
- ข้อมูลลงเวลา/อนุมัติ/Audit/พิกัด/บัญชี (รวม ADM001) ไม่ถูกลบ · ถ้า merge หน้าเว็บ 1.0.1 แล้ว ต้องย้อนหน้าเว็บด้วย (`ROLLBACK_GUIDE.md`)

## ขั้นฉุกเฉิน D — สงสัยข้อมูลหาย
1. [restore_1_preview.sql](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/restore_1_preview.sql) (อ่านอย่างเดียว) → ส่งผลให้ผู้ตรวจ · คอลัมน์ “หาย” = แถวที่อยู่ในสำเนาแต่ไม่มีในระบบ
2. เมื่อผู้ตรวจยืนยัน → [restore_2_missing_rows.sql](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/restore_2_missing_rows.sql) → ผลต้องเป็น “หาย = 0” ทุกตาราง (เพิ่มเฉพาะแถวที่หาย ไม่แก้/ไม่ลบแถวที่มีอยู่)

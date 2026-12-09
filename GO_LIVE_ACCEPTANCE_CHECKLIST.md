# ตารางตรวจรับ Go-Live G-1 ถึง G-9 — PK Smart Attendance v1.0.1 (คำสั่งที่ 028/2569)

> **สถานะเอกสาร:** ตารางตรวจรับ **ไม่ใช่คำขออนุมัติ** · การผ่าน CI **ไม่ใช่**การอนุมัติเปิดใช้งาน
> - ห้าม Merge PR #1 และห้าม Deploy จนกว่าเจ้าของโครงการ**สั่งเป็นลายลักษณ์อักษร**
>
> **ความหมายสถานะ**
>
> | สถานะ | ความหมาย |
> |---|---|
> | **PASS** | มีหลักฐานจริงจากระบบจริง หรือจาก GitHub ที่ Claude ตรวจซ้ำได้ |
> | **FAIL** | มีหลักฐานว่าไม่ผ่าน |
> | **PENDING** | รอเจ้าของโครงการดำเนินการ |
> | **NOT VERIFIED** | อาจทำแล้ว แต่ยังไม่มีหลักฐานให้ตรวจ หรือ Claude ไม่มีสิทธิ์ตรวจเอง |
>
> ผลทดสอบในฐานข้อมูลจำลองหรือใน CI **ไม่นับ**เป็นหลักฐานของ G-3, G-4 และ G-8 (คำสั่งที่ 028 ข้อ 7)

## 1. ตารางตรวจรับ (ปรับปรุง 8 ธ.ค. 2569)

| # | เงื่อนไข | สถานะ | หลักฐานอ้างอิง | ผู้ดำเนินการ / ผู้ตรวจ |
|---|---|---|---|---|
| G-1 | CI ของ PR #1 ผ่านทุกงาน | **PASS** (ที่ head `d3aa25f`) · ต้องตรวจซ้ำหลังรวม PR #5 | CI and Deploy [48057010439](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/48057010439) ✅ · Backup tool [48057010414](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/48057010414) ✅ | Claude |
| G-2 | ไม่มี Merge conflict กับ `main` | **PASS** | GitHub API: PR #1 `mergeable=true`, `mergeable_state=clean` · `main` = `8a8c5df` (ยังไม่ถูกแตะ) | Claude |
| G-3 | สำรองฐานข้อมูล Production จริงสำเร็จ + ตรวจไฟล์สมบูรณ์ | **PENDING** | — (ต้องใช้แบบบันทึก B-1) | เจ้าของโครงการ → Claude ตรวจ |
| G-4 | กู้คืนจากไฟล์สำรองจริงได้ครบทุกหมวด | **PENDING** | — (ต้องใช้แบบบันทึก B-2) | เจ้าของโครงการ → Claude ตรวจ |
| G-5 | ปิดการสมัครสมาชิกเอง | **PASS** | ตรวจระบบจริงแบบอ่านอย่างเดียว 8 ธ.ค. 2569 23:34 UTC: A02 PASS (`disable_signup=true`) · `docs/test-evidence/v1.0.1/final/prod_smoke_20261208_028.txt` | เจ้าของโครงการทำแล้ว · Claude ตรวจ |
| G-6 | Site URL + Redirect URLs | **NOT VERIFIED** | Claude อ่านการตั้งค่านี้จากภายนอกไม่ได้ (ต้องใช้แบบบันทึก B-3) | เจ้าของโครงการ |
| G-7 | SMTP ส่งอีเมลได้ | **NOT VERIFIED** | ต้องใช้แบบบันทึก B-4 | เจ้าของโครงการ |
| G-8 | SQL ตรวจความพร้อม (G01–G16) ไม่มี FAIL | **PENDING** | ต้องใช้แบบบันทึก B-5 | เจ้าของโครงการรัน → Claude วิเคราะห์ |
| G-9 | `SUPABASE_ACCESS_TOKEN` ใน GitHub Secrets | **NOT VERIFIED** | Claude อ่านรายการ Secrets ไม่ได้ (GitHub ตอบ HTTP 403 ต่อเครื่องมือของ Claude) · ต้องใช้แบบบันทึก B-6 | เจ้าของโครงการ |

**สรุป:** PASS 3 (G-1, G-2, G-5) · PENDING 3 (G-3, G-4, G-8) · NOT VERIFIED 3 (G-6, G-7, G-9) · FAIL 0 → **ยังไม่พร้อมเสนออนุมัติ**

## 2. แบบบันทึกหลักฐานสำหรับเจ้าของโครงการ (ไม่ต้องเปิดเผยข้อมูลลับแก่ AI)

**หลักทั่วไป**
- ส่งเฉพาะ**ภาพหน้าจอ**และ**ข้อความที่คำสั่งด้านล่างพิมพ์ออกมา**
- **ห้ามส่ง:** รหัสผ่าน, Token, Connection string, ไฟล์ในโฟลเดอร์ `backups\` หรือ `config\`
- ก่อนส่งภาพ ให้ตรวจว่าไม่มีช่องรหัสผ่านที่แสดงตัวอักษร

### B-1 (G-3) สำรองข้อมูลจริง
**ขั้นตอน:** `BACKUP_QUICKSTART_WINDOWS.md` ขั้น 0–6 หรือหน้ารายการงานข้อ 5

**คำสั่งสรุปหลักฐาน** (Terminal บนเครื่อง Windows หลังทำขั้น 6) พิมพ์เฉพาะจำนวนและผลตรวจ ไม่มีข้อมูลบุคลากร:
```powershell
$r='C:\PKSA-Backup'; "=== PKSA evidence $(Get-Date -Format s) ==="; Get-Content "$r\LAST_SUCCESS.json"; "ชุดสำรอง: " + @(Get-ChildItem "$r\backups" -Directory | Where-Object Name -match '^\d{8}-\d{6}$').Count; Select-String -Path (Get-ChildItem "$r\logs\*-verify.log" | Sort-Object Name | Select-Object -Last 1).FullName -Pattern 'สมบูรณ์|FAIL|PKSA Backup Tool' | ForEach-Object Line; Select-String -Path (Get-ChildItem "$r\logs\*-setup.log","$r\logs\*-backup.log" | Sort-Object Name | Select-Object -Last 1).FullName -Pattern 'เข้ารหัส|มาตรการทดแทน|เชื่อมต่อแล้ว|สำรองข้อมูลสำเร็จ' | ForEach-Object Line
```

| ช่อง | กรอก |
|---|---|
| วันที่-เวลา | |
| ผลขั้น “ตรวจรหัสตรวจสอบไฟล์” (ต้องเป็น `True`) | ☐ True |
| บรรทัด `ไดรฟ์เข้ารหัสแล้ว` หรือ `ใช้มาตรการทดแทน…` | ☐ เข้ารหัสแล้ว ☐ มาตรการทดแทน (ต้องแนบ B-7) |
| `✔ ไฟล์สำรองชุดนี้สมบูรณ์ ใช้กู้คืนได้` | ☐ เห็น |
| ข้อความจากคำสั่งสรุปหลักฐาน | (วาง) |

**Claude จะเปลี่ยน G-3 เป็น PASS เมื่อครบทุกข้อต่อไปนี้:**
- `LAST_SUCCESS.json` มีค่า `tables` ≥ 38 และมี `auth_users`
- มีบรรทัดผลตรวจ “สมบูรณ์”
- บรรทัด `เชื่อมต่อแล้ว` แสดงโฮสต์ `….pooler.supabase.com` (ระบบจริง) ไม่ใช่ 127.0.0.1
- รุ่นเครื่องมือเป็น 1.0.2 ขึ้นไป

### B-2 (G-4) ทดสอบกู้คืนจริง
**ขั้นตอน:** `BACKUP_QUICKSTART_WINDOWS.md` ขั้น 7–9

**คำสั่งสรุปหลักฐาน:**
```powershell
Get-Content (Get-ChildItem 'C:\PKSA-Backup\reports\restore-test-*.txt' | Sort-Object Name | Select-Object -Last 1).FullName
```

| ช่อง | กรอก |
|---|---|
| ผลรวม (ต้องเป็น `ผลรวม: PASS`) | ☐ PASS |
| จำนวนหมวดที่ PASS (ต้องเป็น 12) | |
| ลบ Project `pksa-restore-test` แล้ว | ☐ ใช่ (แนบภาพรายการ Projects) |

**เกณฑ์ PASS:**
- 12 หมวด PASS
- “สำเนา:” ชี้ไปที่โฟลเดอร์สำรองชุดเดียวกับ B-1
- “ปลายทาง:” ไม่ใช่ `ldtzsacbkaoolyyvfyhw`

### B-3 (G-6) URL Configuration
- **ขั้นตอน:** [URL Configuration](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/auth/url-configuration)
- **หลักฐาน:** ภาพหน้าจอทั้งหน้า
- **เกณฑ์ PASS:**
  - Site URL = `https://yutiam15.github.io/PK-SMART-ATTENDANCE/`
  - Redirect URLs มี `https://yutiam15.github.io/PK-SMART-ATTENDANCE/**`
  - ไม่มีรายการ `https://yutiam15.github.io/**` แบบกว้าง

### B-4 (G-7) SMTP
- **ขั้นตอน:** หน้ารายการงานข้อ 2 (Gmail App Password) หรือค่าจากผู้ดูแลอีเมลของหน่วยงาน
- **หลักฐาน:**
  - (1) ภาพหน้า [SMTP Settings](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/auth/smtp) ที่**ช่อง Password ว่างหรือเป็นจุด**
  - (2) ภาพอีเมลทดสอบที่ได้รับ เห็นผู้ส่งและเวลา **ไม่ต้องกดลิงก์ในอีเมล**
- **เกณฑ์ PASS:**
  - Enable Custom SMTP เปิดอยู่
  - Sender name = PK Smart Attendance
  - ได้รับอีเมลจริงหลังเวลาตั้งค่า

### B-5 (G-8) SQL ตรวจความพร้อม (อ่านอย่างเดียว)
- **ขั้นตอน:** หน้ารายการงานข้อ 3 (ปุ่มคัดลอกคำสั่ง) หรือ [ไฟล์ SQL](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/check_go_live_readonly.sql) → [SQL Editor](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/sql/new) → Run
- **หลักฐาน:** ภาพตารางผลทั้ง 16 แถว หรือกด **Copy** (มุมขวาบนของผล) แล้ววางเป็นข้อความ
  - ไฟล์นี้ไม่แสดงอีเมลหรือชื่อบุคลากร
- **เกณฑ์ PASS:**
  - G01–G03, G05–G07 และ G10–G12 = `PASS`
  - G04, G08, G13 และ G14 = `รอทำ` ได้ (เป็นงานระดับ C)
  - ไม่มี `FAIL`

### B-6 (G-9) กุญแจ Deploy Edge Function
- **ขั้นตอน:** หน้ารายการงานข้อ 4
- **หลักฐาน:** ภาพหน้า [Actions secrets](https://github.com/yutiam15/PK-SMART-ATTENDANCE/settings/secrets/actions) ที่เห็น**ชื่อ** `SUPABASE_ACCESS_TOKEN` และเวลาที่สร้าง
  - GitHub ไม่แสดงค่าของ Secret อยู่แล้ว
- **เกณฑ์ PASS:** มีชื่อนี้ใน Repository secrets
- **หมายเหตุ:** ยืนยันจริงได้เมื่อรัน Deploy Edge Function หลังอนุมัติ ถ้า Token ใช้ไม่ได้ งานจะหยุดก่อน Deploy

### B-7 (เฉพาะกรณีใช้มาตรการทดแทนการเข้ารหัสดิสก์)
- **หลักฐาน:** หนังสืออนุมัติของเจ้าของโครงการ ระบุ:
  - เหตุผลที่เปิดการเข้ารหัสไม่ได้
  - มาตรการทดแทน เช่น เครื่องอยู่ในห้องล็อก, ไม่นำออกนอกสำนักงาน, มีรหัสผ่าน Windows
  - วันหมดอายุ (ไม่เกิน 30 วัน)
  - ภาพหน้าจอสถานะเมนูที่แสดง “มาตรการทดแทนการเข้ารหัส: อนุมัติโดย … · หมดอายุ …”
- **ข้อแนะนำ:** ควรใช้เฉพาะช่วงสั้น ๆ และเปิดการเข้ารหัสให้เร็วที่สุด

## 3. ผลตรวจความปลอดภัยของเครื่องมือสำรอง (คำสั่งที่ 028 ข้อ 2–4)
ดู `SECURITY_AUDIT_REPORT.md` ส่วน C และ D

## 4. ขั้นตอนเมื่อหลักฐานครบ (คำสั่งที่ 028 ข้อ 8)
1. Claude ตรวจหลักฐาน B-1 ถึง B-6 (และ B-7 ถ้ามี) ตามเกณฑ์ แล้วปรับสถานะในหัวข้อ 1
2. ถ้า G-1 ถึง G-9 = PASS ทั้งหมด Claude จะจัดทำ**รายงานตรวจรับฉบับสมบูรณ์** พร้อมความเสี่ยงคงเหลือและความเห็นว่าควรอนุมัติหรือไม่
3. เจ้าของโครงการสั่งการเป็นลายลักษณ์อักษร ก่อนจะมีการ Merge PR #1 หรือ Deploy

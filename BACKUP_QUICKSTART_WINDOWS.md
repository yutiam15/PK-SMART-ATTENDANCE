# สำรองฐานข้อมูล Production บน Windows — ฉบับย่อ 1 หน้า (คำสั่งที่ 026/2569 ข้อ 5)

> **เป้าหมาย:** ได้หลักฐาน 2 อย่างก่อนขออนุมัติ Go-Live
> 1. ไฟล์สำรองฐานข้อมูลจริงที่ตรวจแล้วว่า**สมบูรณ์**
> 2. ผล**ทดสอบกู้คืนผ่านทุกหมวด**
>
> **เวลา:** ประมาณ 30 นาที + วันถัดไปอีก 1 นาที · **ค่าใช้จ่าย:** ไม่มี
>
> **ความปลอดภัย:**
> - เครื่องมือ**อ่าน** Production อย่างเดียว และปฏิเสธการกู้คืนทับ Production
> - รหัสผ่านเข้ารหัสด้วย Windows
> - ไฟล์สำรองอยู่ในเครื่องของท่านเท่านั้น
>
> **ห้าม:** ส่งไฟล์สำรอง, Connection string หรือรหัสผ่าน ทางแชต, LINE, อีเมล หรือ GitHub

## ขั้นตอน (ขั้นตอน → ลิงก์ → สิ่งที่ต้องกด → ผลที่ต้องปรากฏ)

| ขั้น | ลิงก์ | สิ่งที่ต้องกด / พิมพ์ | ผลที่ต้องปรากฏ |
|---|---|---|---|
| **1 ดาวน์โหลดเครื่องมือ** | [PKSA-Backup.cmd](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/tools/backup/PKSA-Backup.cmd) | ปุ่ม **Download raw file** (⤓) · ถ้า Edge เตือน → **…** → **Keep** → **Keep anyway** | ไฟล์ `PKSA-Backup.cmd` อยู่ใน Downloads |
| **2 ตรวจว่าไฟล์ไม่ถูกแก้ไข** | — | คลิกขวาที่ Start → **Terminal** → พิมพ์ `Get-FileHash $HOME\Downloads\PKSA-Backup.cmd` → Enter | Hash = `B93BF10FAB203A708646332CC20479A61DA1BA2142639246B93703AD84208919` (ไม่ตรง → **หยุด** แจ้งผู้ตรวจ) |
| **3 คัดลอกที่อยู่ฐานข้อมูล** | [Supabase → Connect](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw?showConnect=true) | แท็บ **Connection String** → Type **URI** → หัวข้อ **Session pooler** → ปุ่มคัดลอก | ข้อความขึ้นต้น `postgresql://postgres.ldtzsacbkaoolyyvfyhw:` และมี `:5432/` |
| 3.1 (ถ้าจำรหัสผ่านฐานข้อมูลไม่ได้) | [Database Settings](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/database/settings) | **Reset database password** → ตั้งรหัสใหม่ → จดไว้ในที่ปลอดภัย | ไม่กระทบเว็บแอป (แอปใช้ API key) |
| **4 ตั้งค่าและสำรองครั้งแรก** | — | ดับเบิลคลิก `PKSA-Backup.cmd` → ถ้าขึ้น “Windows protected your PC” → **More info** → **Run anyway** → รอดาวน์โหลด (2–10 นาที) → **คลิกขวา** เพื่อวางข้อความจากขั้น 3 → Enter → พิมพ์รหัสผ่านฐานข้อมูล → Enter | บรรทัดสุดท้าย **`✔ ตั้งค่าเสร็จสมบูรณ์`** · มีทางลัด **PKSA-Backup** บนเดสก์ท็อป |
| **5 ตรวจไฟล์สำรอง** | — | ที่เมนู กด **3** → Enter | **`✔ ไฟล์สำรองชุดนี้สมบูรณ์ ใช้กู้คืนได้`** |
| **6 สร้างฐานข้อมูลทดสอบที่ว่าง** | [New project](https://supabase.com/dashboard/new) | ชื่อ `pksa-restore-test` · Region เดียวกับ Production · ตั้ง Database password ใหม่ (ห้ามซ้ำกับ Production) → **Create new project** → รอ 2 นาที | Project ใหม่ขึ้นสถานะ Healthy |
| 6.1 (ถ้าสร้างไม่ได้เพราะเกิน 2 Project ฟรี) | [Projects](https://supabase.com/dashboard/projects) | **Pause** Project อื่นที่ไม่ใช้ชั่วคราว (**ห้ามแตะ** `ldtzsacbkaoolyyvfyhw`) | สร้าง Project ใหม่ได้ |
| **7 ทดสอบกู้คืน** | Connect ของ `pksa-restore-test` | คัดลอก **Session pooler** ของ Project ทดสอบ → ดับเบิลคลิกทางลัด **PKSA-Backup** → กด **5** → วาง → Enter → พิมพ์รหัสผ่าน Project ทดสอบ → พิมพ์ `RESTORE-TEST` → Enter | **`✔ ทดสอบกู้คืนผ่านทุกหมวด`** (12 หมวด PASS) |
| **8 ลบฐานข้อมูลทดสอบ** | Project `pksa-restore-test` → Settings → General | **Delete project** → พิมพ์ชื่อยืนยัน | Project หายจากรายการ (เพราะมีข้อมูลบุคลากรจริง) |
| **9 วันถัดไป** | — | ดับเบิลคลิก **PKSA-Backup** | ส่วนสถานะด้านบนแสดง **ชุดสำรอง: 2 ชุด** |

## หลักฐานที่ส่งกลับให้ผู้ตรวจ 📤 (ไม่มีรหัสผ่านและไม่มีข้อมูลบุคลากร)

| # | หลักฐาน | ที่อยู่ในเครื่อง | ใช้ยืนยันเกณฑ์ |
|---|---|---|---|
| 1 | ภาพหน้าจอขั้น 4 และขั้น 5 | — | B2, B3, B4 |
| 2 | ไฟล์ log การตั้งค่า | `C:\PKSA-Backup\logs\…-setup.log` | B2, B3 |
| 3 | รายงานทดสอบกู้คืน | `C:\PKSA-Backup\reports\restore-test-….txt` (มีเพียงจำนวนรายการ PASS/FAIL และชื่อเซิร์ฟเวอร์ทดสอบ) | B7 |
| 4 | ภาพหน้าจอขั้น 9 | — | B5 |

**ห้ามส่ง:** โฟลเดอร์ `C:\PKSA-Backup\backups\`, ไฟล์ `secret.dpapi`, Connection string หรือรหัสผ่าน

## ถ้าเจอข้อความผิดพลาด

| ข้อความ | วิธีแก้ |
|---|---|
| `password authentication failed` | รหัสผ่านผิด → ทำขั้น 3.1 → ทางลัด PKSA-Backup → กด **1** |
| `Transaction pooler (พอร์ต 6543)` | คัดลอกผิดหัวข้อ → เลือก **Session pooler** |
| `could not translate host name` / `timeout` | ตรวจอินเทอร์เน็ต · ถ้า Project ถูกพัก → เปิด Dashboard กด **Restore project** |
| `ฐานปลายทางไม่ว่าง` | ใช้ Project ทดสอบที่สร้างใหม่เท่านั้น |
| `ปลายทางคือ Production` | ถูกต้องแล้วที่เครื่องมือปฏิเสธ → คัดลอกที่อยู่ของ `pksa-restore-test` |
| บรรทัด `✘` สีแดงอื่น ๆ | ส่งไฟล์ log ล่าสุดใน `C:\PKSA-Backup\logs\` |

## หลักฐานผลตรวจสอบเครื่องมือ (ฝั่งผู้พัฒนา)

| การตรวจ | ผล | หลักฐาน |
|---|---|---|
| สำรอง → ตรวจ → กู้คืนลงฐานว่าง → เทียบ 12 หมวด บน Supabase Postgres 17.12 (image เดียวกับ Production) | ✅ ตรงทุกหมวด | CI “Backup tool” run [47561970631](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/47561970631) และรอบล่าสุดหลัง Merge PR #2 [48050360452](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/48050360452) |
| ทำงานบน Windows PowerShell 5.1 · DPAPI · สิทธิ์โฟลเดอร์ · ตั้งเวลา · ทางลัด | ✅ | งาน Windows ใน run เดียวกัน |
| สแกนไวรัส Microsoft Defender (มีตัวควบคุม EICAR) | ✅ ไม่พบภัยคุกคาม | `docs/test-evidence/v1.0.1/backup_tool_defender_scan.txt` |
| ปฏิเสธการกู้คืนทับ Production | ✅ | `tools/backup/src/pksa-backup.ps1` + CI |
| SHA-256 ของไฟล์ที่ดาวน์โหลด | `b93bf10f…84208919` ตรงกับไฟล์ใน `release/v1.0.1` | ตรวจซ้ำ 8 ธ.ค. 2569 |

> สถานะปัจจุบัน: เครื่องมือ ✅ พร้อม · **สำรอง Production จริง 🔴 ยังไม่มีหลักฐาน** จนกว่าจะได้รับหลักฐานข้อ 1–3 ข้างต้น

รายละเอียดเต็มอยู่ใน [BACKUP_GUIDE.md](BACKUP_GUIDE.md)

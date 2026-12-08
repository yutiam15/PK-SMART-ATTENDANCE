# สิ่งที่เจ้าของโครงการต้องทำเอง — PK Smart Attendance v1.0.1 (ฉบับสุดท้าย)

> **ทำตามลำดับ** เพราะบางข้อต้องเสร็จก่อนข้อถัดไป ข้อที่มีเครื่องหมาย 📤 ให้ส่งผลกลับให้ผู้ตรวจ
>
> แต่ละข้อมีอยู่ในเอกสารนี้เพราะต้องใช้อย่างใดอย่างหนึ่งต่อไปนี้ ซึ่งผู้พัฒนาทำแทนไม่ได้:
> - สิทธิ์ของบัญชี Supabase หรือ GitHub ของท่าน
> - เครื่องคอมพิวเตอร์ของท่าน
> - โทรศัพท์จริง
> - การอยู่ที่สำนักงานจริง
> - การอนุมัติของผู้บริหาร
>
> งานอื่นทั้งหมด ผู้พัฒนาทำเสร็จแล้วและมีหลักฐานใน [FINAL_ACCEPTANCE_REPORT.md](FINAL_ACCEPTANCE_REPORT.md)

**ข้อห้ามตลอดทุกขั้น**
- ห้ามรัน SQL ชุดที่ 2 (ติดตั้ง) หรือชุดที่ 5 (ย้อนกลับ) ซ้ำ
- ห้ามลบ schema `backup_v100`
- ห้ามกด Reset database หรือปิด RLS
- ห้ามส่งไฟล์สำรอง รหัสผ่าน หรือคีย์ลับ ทาง LINE, อีเมล หรือ GitHub

---

## ส่วนที่ 1 — ทำได้ทันที (ก่อน Merge) · รวมประมาณ 30–40 นาที

### ข้อ 1. ปิดการสมัครสมาชิกเอง ✅ เสร็จแล้ว (ตรวจจากระบบจริง 8 ธ.ค. 2569: `disable_signup=true`)
**สาเหตุ:** ผลตรวจระบบจริงเมื่อ 5 ธ.ค. 2569 พบว่า Supabase ยังเปิดให้บุคคลภายนอกสมัครบัญชีเองได้ (`disable_signup=false`)

1. เปิด [Supabase → Authentication → Sign In / Providers](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/auth/providers)
2. ปิดสวิตช์ **Allow new users to sign up** แล้วกด **Save**

- **ผลที่ต้องได้:** สวิตช์เป็นสีเทา
- **ผลกระทบ:** การเชิญบุคลากรโดยผู้ดูแลระบบยังใช้ได้ตามปกติ

### ข้อ 2. ตั้งค่าลิงก์ในอีเมล (2 นาที)
1. เปิด [Authentication → URL Configuration](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/auth/url-configuration)
2. ตั้ง **Site URL** = `https://yutiam15.github.io/PK-SMART-ATTENDANCE/`
3. ใน **Redirect URLs** ให้มีรายการ `https://yutiam15.github.io/PK-SMART-ATTENDANCE/**` เพียงรายการเดียวสำหรับ github.io แล้วลบรายการอื่นที่ชี้ไป `yutiam15.github.io` แบบกว้าง เช่น `https://yutiam15.github.io/**`
4. กด **Save**

### ข้อ 3. ตั้งค่าเซิร์ฟเวอร์ส่งอีเมล (SMTP) ⚠️ ถ้าไม่ทำ จะเชิญบุคลากรและรีเซ็ตรหัสผ่านไม่ได้ (15 นาที)
**สาเหตุ:** บริการอีเมลในตัวของ Supabase ส่งได้เฉพาะอีเมลของสมาชิกทีม Supabase และส่งได้ไม่กี่ฉบับต่อชั่วโมง ([เอกสาร Supabase](https://supabase.com/docs/guides/auth/auth-smtp))

1. เปิด [Authentication → Emails → SMTP Settings](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/auth/smtp) แล้วเปิด **Enable Custom SMTP**
2. เลือกผู้ให้บริการที่หน่วยงานอนุญาต:
   - **ทางเลือก A (ฟรี):** Gmail ของหน่วยงาน + App Password
     - Host `smtp.gmail.com`
     - Port `587`
     - Username = อีเมล
     - Password = [App Password](https://myaccount.google.com/apppasswords) (ต้องเปิด 2-Step Verification ก่อน)
   - **ทางเลือก B:** ระบบอีเมลของหน่วยงาน (ขอค่า Host, Port, Username และ Password จากผู้ดูแลอีเมล)
3. **Sender name** = `PK Smart Attendance` แล้วกด **Save**
4. ทดสอบ: ที่หน้าเว็บกด **ลืมรหัสผ่าน** ด้วยอีเมลบัญชีทดสอบ แล้วต้องได้รับอีเมลภายใน 2 นาที

- รหัสผ่าน SMTP กรอกในหน้า Supabase เท่านั้น ห้ามส่งให้ผู้ใด

### ข้อ 4. ตั้งเครื่องมือสำรองฐานข้อมูลในเครื่อง Windows ของท่าน 📤 (15 นาที + รอ 1 วัน)
**สถานะปัจจุบัน:** 🔴 **BLOCKED** ยังไม่มีหลักฐานว่ามีไฟล์สำรองภายนอกจริง จึงยัง Merge ไม่ได้

1. ทำตาม [BACKUP_GUIDE.md ขั้นที่ 1–3](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/BACKUP_GUIDE.md)
2. ก่อนดับเบิลคลิก ให้ตรวจว่าไฟล์ไม่ถูกแก้ไขระหว่างทาง:
   - เปิด PowerShell ในโฟลเดอร์ที่เก็บไฟล์ แล้วพิมพ์ `Get-FileHash .\PKSA-Backup.cmd`
   - ค่าที่ได้ต้องเท่ากับ `B93BF10FAB203A708646332CC20479A61DA1BA2142639246B93703AD84208919`
3. **ผลที่ต้องได้:** ข้อความ `✔ ตั้งค่าเสร็จสมบูรณ์` จากนั้นเปิดเมนู **3 ตรวจไฟล์สำรองล่าสุด** ต้องขึ้น `✔ ไฟล์สำรองชุดนี้สมบูรณ์ ใช้กู้คืนได้`
4. **ส่งผล 📤**
   - ภาพหน้าจอสุดท้าย
   - ไฟล์ `C:\PKSA-Backup\logs\…-setup.log` (ไฟล์นี้ไม่มีรหัสผ่านหรือข้อมูลบุคลากร)
   - วันถัดไป ดับเบิลคลิก **PKSA-Backup** แล้วส่งภาพส่วนสถานะด้านบนของเมนู ซึ่งต้องแสดงว่ามีไฟล์สำรองชุดที่ 2

### ข้อ 5. รัน SQL ตรวจความพร้อม (อ่านอย่างเดียว) 📤 (3 นาที)
1. เปิด [SQL Editor](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/sql/new) แล้วกด **New query**
2. วางทั้งไฟล์ [`supabase/ops/check_go_live_readonly.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/check_go_live_readonly.sql) (ปุ่ม Copy raw file) แล้วกด **Run**
3. **ผลที่ต้องได้ในตอนนี้:**
   - G01–G03, G05–G07, G10–G12 = `PASS`
   - G04, G08, G13, G14 = `รอทำ` ได้ (จะทำในข้อถัดไป)
4. **หยุดถ้า:** มี `FAIL` แล้วส่งตารางผลทั้งหมด 📤

- ไฟล์นี้เป็นคำสั่ง SELECT คำสั่งเดียว ไม่แก้ไขข้อมูล และไม่แสดงอีเมลหรือชื่อบุคลากร

### ข้อ 6. ใส่กุญแจสำหรับ Deploy Edge Function (5 นาที)
1. สร้าง Token ที่ [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens) → **Generate new token** ตั้งชื่อ `github-edge-deploy` แล้วคัดลอก
2. เปิด [GitHub → Settings → Secrets → Actions](https://github.com/yutiam15/PK-SMART-ATTENDANCE/settings/secrets/actions) → **New repository secret**
   - Name = `SUPABASE_ACCESS_TOKEN`
   - Secret = ค่าที่คัดลอก แล้วกด **Add secret**

- Token นี้ใส่ที่หน้า GitHub นี้เท่านั้น

---

## ส่วนที่ 2 — อนุมัติและเผยแพร่ (ทำหลังส่วนที่ 1 เสร็จ และผู้ตรวจตอบว่า “ทำต่อได้”)

### ข้อ 7. อนุมัติ → สำรองข้อมูลล่าสุด → Merge (5 นาที)
1. ดับเบิลคลิกไอคอน **PKSA-Backup** บน Desktop → เมนู **2 สำรองข้อมูลตอนนี้** → รอจนขึ้น `✔`
2. เปิด [Pull Request #2](https://github.com/yutiam15/PK-SMART-ATTENDANCE/pull/2) (แก้ลิงก์เชิญ/รีเซ็ตรหัสผ่าน, MFA ตอนเข้าสู่ระบบ, ช่องโหว่ไลบรารี) → ตรวจว่า Checks เป็นสีเขียวทั้งหมด → **Merge pull request** → **Confirm merge**
   - **ผลที่ต้องได้:** PR #2 ขึ้น `Merged` สีม่วง
   - **ถ้าข้ามข้อนี้:** ผู้ที่ได้รับคำเชิญจะตั้งรหัสผ่านไม่ได้
3. เปิด [Pull Request #1](https://github.com/yutiam15/PK-SMART-ATTENDANCE/pull/1) → รอให้ Checks รันใหม่จนเป็นสีเขียวทั้งหมด → กด **Merge pull request** → **Confirm merge**
4. **ผลที่ต้องได้:** ประมาณ 10 นาทีต่อมา ที่ [Actions](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions) งาน **CI and Deploy** บน `main` ต้องเป็นสีเขียวทุกขั้น ได้แก่ test, build, deploy และ **smoke**
   - ขั้น smoke คือการตรวจเว็บจริงอัตโนมัติ: เวอร์ชัน 1.0.1, เชื่อม Supabase จริง, ไม่มีหน้า Demo และ anon อ่านข้อมูลไม่ได้
5. **หยุดถ้า:** smoke เป็นสีแดง ให้เปิดดูรายการ `FAIL` แล้วส่งลิงก์ให้ผู้ตรวจ 📤
   - ถ้า FAIL เฉพาะ A02 แปลว่าข้อ 1 ยังไม่ได้ทำ

### ข้อ 8. Deploy Edge Function (เชิญและระงับบัญชี) (3 นาที)
1. เปิด [Actions → Deploy Edge Function](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/workflows/deploy-edge-function.yml) → **Run workflow** → Branch `main` → พิมพ์ `DEPLOY` → **Run workflow**
2. **ผลที่ต้องได้:** สีเขียว และหน้า Summary แสดง `ไม่มี JWT → HTTP 401` และ `origin อื่น → HTTP 403`

### ข้อ 9. ตรวจหน้าเว็บจริง (2 นาที)
1. เปิด https://yutiam15.github.io/PK-SMART-ATTENDANCE/ แล้วดูท้ายหน้า ต้องแสดง **v1.0.1**
2. ถ้ายังเห็นแถบ DEMO หรือ v1.0.0 ให้รอ 10 นาที แล้วปิดแอปและเปิดใหม่ (GitHub เก็บ cache หน้าเว็บไว้ 10 นาที)

---

## ส่วนที่ 3 — ที่สำนักงาน และบนโทรศัพท์จริง (ก่อนนำข้อมูลเจ้าหน้าที่จริงเข้า)

### ข้อ 10. ผู้อำนวยการยืนยันพิกัดสำนักงาน (ยืนที่สำนักงาน 10 นาที) 📤
1. ใช้บัญชี DIR001 เปิดเมนู **ตั้งค่าระบบ** → ส่วน **สำนักงานและเขตพื้นที่ (Geofence)** → ตรวจหมุดบนแผนที่ว่าตรงอาคาร → กด **ยืนยันพิกัด**
2. จากนั้นรัน SQL ในข้อ 5 ซ้ำ ต้องได้ G04 = `PASS` และ G05 = `PASS`

### ข้อ 11. ตั้ง MFA ให้บัญชีสิทธิ์สูง (บัญชีละ 5 นาที)
1. ทำตาม [OWNER_RUNBOOK ขั้นที่ 10](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/OWNER_RUNBOOK.md#ขั้นที่-10--ตั้ง-mfa-เตรียมไว้-ยังไม่เปิดบังคับ) สำหรับ DIR001, ADM001 และผู้อนุมัติสำรอง โดยตั้งบัญชีละ 2 อุปกรณ์
2. รัน SQL ข้อ 5 ซ้ำ ต้องได้ G08 = `PASS`
3. หลังจากนั้นผู้อำนวยการจึงเปิด **บังคับ MFA** ได้ (G09)

### ข้อ 12. ทดสอบบนอุปกรณ์จริง (UAT) 📤 (ประมาณ 1 ชั่วโมง)
1. ใช้ **บัญชีทดสอบ** ทำตาม [UAT_DEVICES.md](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/UAT_DEVICES.md) บน Android, iPhone, แท็บเล็ต และโน้ตบุ๊ก
2. ภาคสนาม:
   - ลงเวลาในอาคาร 10 ครั้ง
   - ลงเวลาในจังหวัดแต่อยู่นอกสำนักงาน 1 ครั้ง
   - ลงเวลานอกจังหวัด 1 ครั้ง (ถ้ามีภารกิจ)
3. ส่งภาพตารางที่กรอกแล้ว 📤

### ข้อ 13. ผู้บริหารอนุมัติเอกสารนโยบาย (ก่อนนำข้อมูลจริงเข้า)
1. อนุมัติประกาศความเป็นส่วนตัว แล้วเปลี่ยนเลขฉบับในเมนู **ตั้งค่าระบบ** จาก `1.0.0-draft` เป็นฉบับจริง (G13)
2. อนุมัติระยะเวลาเก็บข้อมูล (G14)

### ข้อ 14. นำเข้าบุคลากรจริง
- ทำได้หลังข้อ 1–13 ผ่านทั้งหมด
- ADM001 ใช้เมนู **ตั้งค่าระบบ** → ส่วน **บุคลากรและสิทธิ์** → **ส่งคำเชิญ** ทีละคน
- แต่ละคนจะได้รับอีเมลเพื่อตั้งรหัสผ่านเอง

---

**ฉุกเฉิน:** ถ้าหลัง Merge ทั้งหน่วยงานลงเวลาไม่ได้ ให้ทำตาม [ROLLBACK_GUIDE.md ส่วนที่ 2](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/ROLLBACK_GUIDE.md) เพื่อย้อนเฉพาะหน้าเว็บ และ **ห้ามย้อนฐานข้อมูลเอง** จนกว่าผู้ตรวจจะแนะนำ

# คู่มือทดสอบระบบ OT บน Supabase โครงการทดสอบ (ฉบับปรับปรุงตามคำสั่ง 038/2569)

> ใช้กับ **โครงการทดสอบที่สร้างใหม่เท่านั้น** · ไม่แตะ Production · ข้อมูลสาธิตทั้งหมด
> ท่านไม่ต้องส่งรหัสผ่านหรือ Token ให้ใครทางแชต · ไม่มีค่าใช้จ่ายถ้าทำตามคู่มือ (Supabase Free + GitHub Actions ของ repository สาธารณะ)

## กฎเหล็ก

1. **เห็น `STOP` หรือ Error หรืองานเป็นสีแดง = หยุดทั้งหมด** ห้ามกดรันซ้ำ ห้ามข้ามขั้น — แคปหน้าจอแจ้ง Claude ก่อน
2. ถ้าหน้า Supabase แสดงค่าใช้จ่ายใด ๆ (ไม่ใช่ $0) **ให้หยุด** และขออนุมัติค่าใช้จ่ายแยก
3. ห้ามใส่ค่าของโครงการจริง (Production) ในขั้นใด ๆ

## สิ่งที่ท่านต้องทำ (4 ขั้น ประมาณ 15 นาที)

| ขั้น | ทำที่ | ทำอะไร |
|---|---|---|
| 1 | Supabase | สร้างโครงการทดสอบแบบ Free แล้วคัดลอกค่า 3 รายการ |
| 2 | GitHub Settings | สร้าง Environment `supabase-test` และวางค่า 3 รายการ |
| 3 | GitHub PR | อนุมัติให้ Merge PR ตัวเริ่มงาน (มีเฉพาะ workflow + สคริปต์ด่านตรวจ) — ขั้นนี้ต้องสั่งการเป็นลายลักษณ์อักษรก่อน |
| 4 | GitHub Actions | กด **Run workflow** ใส่ commit SHA และคำยืนยันที่ Claude แจ้ง |

### ขั้นที่ 1 — สร้างโครงการทดสอบ (Supabase)

1. https://supabase.com/dashboard → **New project**
2. Organization: ถ้าองค์กรเดิมเป็นแผนเสียเงิน ให้เลือก **New organization → Free**
3. ชื่อ `pksa-ot-test` · Region: Southeast Asia (Singapore) · กด **Generate a password**
4. ตรวจว่าค่าใช้จ่ายเป็น **$0** แล้วกดสร้าง รอจนเป็น Healthy
5. คัดลอก 3 ค่า (เก็บไว้ในหน้าต่างนี้ ห้ามส่งทางแชต)

| ค่า | ที่อยู่ในหน้า Supabase | ตัวอย่างรูปแบบ |
|---|---|---|
| Project ID | Project Settings → General | 20 ตัวอักษร a–z |
| สายเชื่อมต่อ | ปุ่ม **Connect** → **Session pooler** → URI แล้วแทน `[YOUR-PASSWORD]` ด้วยรหัสผ่านจากข้อ 3 | `postgresql://postgres.<Project ID>:…@aws-…pooler.supabase.com:5432/postgres` |
| Publishable key | Project Settings → API Keys → **Publishable key** (ห้ามใช้ Secret key) | `sb_publishable_…` |

### ขั้นที่ 2 — สร้าง Environment `supabase-test` (GitHub)

Repository `PK-SMART-ATTENDANCE` → **Settings → Environments → New environment** → ชื่อ `supabase-test`

1. **Deployment branches and tags** → เลือก **Selected branches and tags** → Add rule → `main`
   (ค่าใน Environment นี้ใช้ได้เฉพาะ workflow ที่อยู่บน main ซึ่งผ่านการตรวจแล้ว)
2. **Environment secrets** → Add secret: `SUPABASE_TEST_DB_URL` = สายเชื่อมต่อ
3. **Environment variables** → Add variable: `SUPABASE_TEST_REF` = Project ID · `SUPABASE_TEST_PUBLISHABLE_KEY` = Publishable key

ค่าเหล่านี้แยกจาก Production โดยสิ้นเชิง: Production ใช้ Repository variables/secrets คนละชื่อ และ workflow นี้ไม่อ้างถึงค่า Production ใด ๆ

### ขั้นที่ 3 — อนุมัติ Merge PR ตัวเริ่มงาน

GitHub เริ่ม workflow แบบกดปุ่มได้เฉพาะไฟล์ที่อยู่บน main จึงแยกไฟล์ workflow และสคริปต์ด่านตรวจไว้ใน PR เล็ก (ไม่มีโค้ดหน้าเว็บ/ฐานข้อมูล)

- **ข้อควรทราบ:** การ Merge เข้า main จะทำให้ CI and Deploy ทำงานตามปกติ คือ build และ deploy หน้าเว็บ **ฉบับเดิม** (ไม่มีโค้ดแอปเปลี่ยน) ซึ่งนับเป็นการ deploy Production จึงต้องอนุมัติเป็นลายลักษณ์อักษรก่อน
- Claude จะไม่ Merge เอง

### ขั้นที่ 4 — เริ่มทดสอบ

**Actions → OT test project → Run workflow** (branch: main)

| ช่อง | ใส่ |
|---|---|
| sha | commit SHA เต็ม 40 ตัวของ PR #25 ที่ Claude แจ้งในรายงาน |
| confirm | `RUN-OT-TEST-` ตามด้วย 7 ตัวแรกของ SHA |

รอ 10–15 นาที → ทุกงานเป็นสีเขียว → แจ้ง Claude ว่า "รันเสร็จแล้ว" · ถ้ามีงานสีแดง → หยุด แจ้ง Claude (ห้ามรันซ้ำเอง)

## ระบบป้องกันอะไรบ้าง

| ความเสี่ยง | มาตรการ |
|---|---|
| โค้ดจาก PR ที่ยังไม่ตรวจ เข้าถึงรหัสผ่านฐานข้อมูล | งานที่ถือ Secret (db-prepare, db-cleanup) ใช้ workflow/สคริปต์จาก main เท่านั้น และนำจาก PR มาเฉพาะไฟล์ SQL ผ่าน `git archive` ไม่รัน npm/Node ของ PR · งาน E2E ที่รันโค้ดจาก PR ไม่ผูก Environment จึงอ่าน Secret ใดไม่ได้ ได้เพียงคีย์สาธารณะกับรหัสผ่านชั่วคราวของบัญชีสาธิต |
| ผู้อื่นสั่งรัน | ตรวจว่าผู้สั่งและผู้กด Re-run เป็นเจ้าของ repository · ต้องพิมพ์คำยืนยันที่ผูกกับ SHA · SHA ต้องเป็น commit ล่าสุดของ PR #25 · ต้องสั่งจาก main |
| ต่อผิดโครงการ / ต่อ Production | Project ID ต้องตรงกับชื่อผู้ใช้ `postgres.<Project ID>` ใน Session pooler · ปฏิเสธค่า Production · ฐานข้อมูลต้องมีเครื่องหมายโครงการทดสอบที่สร้างได้เฉพาะในโครงการว่าง และต้องตรงกับ Project ID |
| Secret ผิด | เชื่อมต่อไม่ได้ = หยุดก่อนทำอะไร · ใส่ Secret key แทน Publishable key = หยุด |
| รหัสผ่านชั่วคราวหลุดลง log (log ของ repository สาธารณะทุกคนอ่านได้) | ไม่ส่งผ่าน job outputs: งาน E2E สร้างกุญแจใช้ครั้งเดียว → งานฐานข้อมูลเข้ารหัสรหัสผ่านด้วยกุญแจนั้น → งาน E2E ถอดรหัสและซ่อนค่าใน log ก่อนนำโค้ดจาก PR เข้าเครื่อง แล้วทำลายกุญแจ · ไฟล์ที่ส่งระหว่างงานเป็นข้อมูลเข้ารหัสเท่านั้น |
| บัญชีสาธิตค้างรหัสผ่าน | รหัสผ่านสุ่มใหม่ทุกครั้ง ไม่บันทึกที่ใด · งานล้างบัญชีรันเสมอ (แม้ E2E ล้ม) ลบรหัสผ่าน session token และ identity แล้วตรวจซ้ำ · ไม่สะอาด = งานสีแดง (CLEANUP_FAIL) |
| ติดตั้งค้างครึ่งทาง | ทุกไฟล์เป็นธุรกรรมเดียว ล้ม = ย้อนกลับทั้งไฟล์ · รอบถัดไปติดตั้งต่อจากไฟล์ที่ยังไม่สำเร็จ |
| ตรวจรับทิ้งข้อมูลทดสอบไว้ | ไฟล์ 5 ทำงานในธุรกรรมย่อยแล้วย้อนกลับเสมอ (รวมกรณีถูกยกเลิกกลางคัน) · รันซ้ำได้ |

## หลักฐานที่ได้

Artifact `ot-testproject-evidence` (OT-TESTPROJECT-EVIDENCE.md): commit SHA, ลิงก์ run, ผลแต่ละงาน, ตารางตรวจรับ 33 ข้อ, ผล E2E แต่ละขั้น, ผลล้างบัญชี และลายนิ้วมือ SHA-256 ของไฟล์ SQL · ไม่มีรหัสผ่าน Token หรือข้อมูลส่วนบุคคล

## หลังตรวจรับ (แนะนำ)

Supabase → Project Settings → Database → **Reset database password** หรือ Pause/ลบโครงการทดสอบ และลบ Environment `supabase-test` เมื่อไม่ใช้แล้ว

---

## ทางสำรอง: วาง SQL เองใน SQL Editor (ไม่ต้อง Merge ไม่ต้องตั้ง GitHub)

ได้เฉพาะการตรวจรับฐานข้อมูล (ไม่มี E2E ผ่านหน้าเว็บ)

1. ทำขั้นที่ 1 (สร้างโครงการ) · ไฟล์อยู่ที่ `supabase/testproject/` ของ branch `claude/ot-module` → ปุ่ม **Copy raw file**
2. **ทุกครั้งก่อนวาง ตรวจชื่อโครงการมุมซ้ายบนว่าเป็น `pksa-ot-test`**
3. ไฟล์ 1: Find/Replace `__TEST_PROJECT_REF__` → Project ID (**Replace all**) → Run → ต้องเห็น `OK: ไฟล์ 1 เสร็จ · โครงการทดสอบ <Project ID>` และ Project ID ตรงกับหน้า Dashboard
4. ไฟล์ 2, 3, 4: วางแล้ว Run ทีละไฟล์ → ต้องเห็น `OK: ไฟล์ N เสร็จ …` ก่อนไปไฟล์ถัดไป
5. ไฟล์ 5: Run → แถว 100 ต้องเป็น `สรุป PASS ผ่าน 33/33 ข้อ` → แคปหน้าจอส่ง Claude
6. Supabase ถาม "Potential issues" → เลือก **Run and enable RLS** (ไม่ใช่ Error) · นอกจากนั้น **STOP/Error = หยุดทั้งหมด**

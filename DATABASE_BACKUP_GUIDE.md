# DATABASE_BACKUP_GUIDE — คู่มือสำรองฐานข้อมูล

> Project `ldtzsacbkaoolyyvfyhw` · ห้ามลบ Project / ห้าม Reset ฐานข้อมูล · ไฟล์สำรองมีข้อมูลส่วนบุคคล ต้องเก็บในที่ที่หน่วยงานอนุญาตเท่านั้น

## วิธีที่ 1 — Snapshot ภายในฐานข้อมูล (ทำได้จากโทรศัพท์ · ใช้ก่อนอัปเกรดทุกครั้ง)
1. เปิด [SQL Editor](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/sql/new)
2. เปิดไฟล์ [`supabase/ops/v1.0.1_00_backup_snapshot.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/v1.0.1_00_backup_snapshot.sql) → ปุ่ม Copy raw file → วางใน SQL Editor → **Run**
3. ผลที่คาดหวัง: ตารางรายชื่อตาราง ทุกแถวคอลัมน์ `same` = `true` และมี `_functions`, `_policies`
4. ตรวจภายหลัง: `select * from backup_v100._meta;` → เห็นเวลาที่สำรอง
- สำเนาอยู่ใน schema `backup_v100` ซึ่ง **ไม่ถูกเปิดผ่าน API** (ตัดสิทธิ์ anon/authenticated) · สคริปต์ไม่เขียนทับสำเนาเดิม
- ข้อจำกัด: อยู่ในฐานข้อมูลเดียวกัน ถ้า Project เสียหายสำเนาก็เสียด้วย → ใช้ร่วมกับวิธีที่ 2 หรือ 3
- ลบสำเนาเมื่อไม่ใช้ (หลังใช้งาน 1.0.1 เสถียร และได้รับอนุมัติ): `drop schema backup_v100 cascade;`

## วิธีที่ 2 — Backup อัตโนมัติของ Supabase
[Database → Backups](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/database/backups/scheduled)
- แผน Pro ขึ้นไปมี Daily backup (ดาวน์โหลด/กู้คืนได้) · Point-in-Time Recovery เป็นบริการเสริม · แผน Free ไม่มีให้ดาวน์โหลด — ตรวจแผนของ Project ที่หน้านี้
- ก่อนอัปเกรด: จดเวลาของ Backup ล่าสุดไว้

## วิธีที่ 3 — ไฟล์สำรองนอกระบบ (คอมพิวเตอร์ของหน่วยงาน)
ต้องมี [Supabase CLI](https://supabase.com/docs/guides/cli) และรหัสผ่านฐานข้อมูล (ห้ามส่งรหัสผ่านทางแชท/อีเมล)
```bash
npx supabase login
```
```bash
npx supabase link --project-ref ldtzsacbkaoolyyvfyhw
```
```bash
npx supabase db dump --linked -f pksa_schema_$(date +%Y%m%d).sql
```
```bash
npx supabase db dump --linked --data-only -f pksa_data_$(date +%Y%m%d).sql
```
ผลที่คาดหวัง: ได้ไฟล์ `.sql` 2 ไฟล์ · เข้ารหัส/เก็บในที่ปลอดภัย · ห้าม commit เข้า Repository

## การกู้คืน
| สถานการณ์ | วิธี |
|---|---|
| ฟังก์ชัน/สิทธิ์หลังอัปเกรดผิดพลาด (ข้อมูลไม่เสียหาย) | `ROLLBACK_GUIDE.md` (ไม่ต้องกู้ข้อมูล) |
| ข้อมูลบางตารางเสียหาย | ติดต่อผู้พัฒนาเพื่อเขียนคำสั่งคืนจาก `backup_v100.<ตาราง>` เป็นรายกรณี (ห้าม truncate ตารางจริงเอง) |
| ทั้ง Project เสียหาย | กู้จาก Backup ของ Supabase (วิธีที่ 2) หรือไฟล์ (วิธีที่ 3) ตามคำแนะนำ Supabase |

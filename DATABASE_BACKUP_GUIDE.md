# DATABASE_BACKUP_GUIDE — คู่มือสำรองฐานข้อมูล

> Project `ldtzsacbkaoolyyvfyhw` · ห้ามลบ Project / ห้าม Reset ฐานข้อมูล · ไฟล์สำรองมีข้อมูลส่วนบุคคล ต้องเก็บในที่ที่หน่วยงานอนุญาตเท่านั้น

## วิธีที่ 1 — Snapshot ภายในฐานข้อมูล (ทำได้จากโทรศัพท์ · ใช้ก่อนอัปเกรดทุกครั้ง)
1. เปิด [SQL Editor](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/sql/new)
2. เปิดไฟล์ชุดที่ 1 [`supabase/ops/set1_backup_and_precheck.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set1_backup_and_precheck.sql) → ปุ่ม Copy raw file → วางใน SQL Editor → **Run** (สำรอง + ตรวจความพร้อมในครั้งเดียว)
3. ผลที่คาดหวัง: แถว 00 = `… ตาราง · … แถว · ไม่ตรง 0 · ถ่ายเมื่อ …` (ตรวจทุกแถวของทุกตารางว่าสำเนาเนื้อหาตรงกับข้อมูลจริง ไม่ใช่แค่จำนวน)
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
| แถวข้อมูลหาย (ลบโดยไม่ตั้งใจ) | 1) [`restore_1_preview.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/restore_1_preview.sql) อ่านอย่างเดียว → ดูคอลัมน์ “หาย” 2) เมื่อผู้ตรวจยืนยัน [`restore_2_missing_rows.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/restore_2_missing_rows.sql) → เพิ่มเฉพาะแถวที่หาย (เรียงตาม Foreign Key, ไม่แก้/ไม่ลบแถวที่มี, บันทึก Audit `DATA_RESTORE`) → ผล “หาย = 0” ทุกตาราง · ห้าม truncate ตารางจริงเอง |
| แถวถูกแก้ไขเนื้อหา (คอลัมน์ “ต่าง”) | ไม่กู้ทับอัตโนมัติ (อาจเป็นการแก้ไขปกติ) — ผู้ตรวจพิจารณารายกรณี |
| ทั้ง Project เสียหาย | กู้จาก Backup ของ Supabase (วิธีที่ 2) หรือไฟล์ (วิธีที่ 3) ตามคำแนะนำ Supabase |

## หลักฐานการทดสอบกู้คืน (ในเครื่อง ไม่ใช่ Production)
- `docs/test-evidence/v1.0.1/ops_sets_cycle.txt` — ลบแถวลงเวลา/Audit/พิกัด/การรับทราบ Privacy แบบ superuser แล้วกู้คืน: หาย = 0 และเนื้อหาตรงกับสำเนาทุกแถว
- `tests/integration/ops_sets.test.ts` — กู้ลงเวลา + คำขอแก้ไข + อนุมัติ + วันลา + Audit (รวมวงจร Foreign Key ลงเวลา↔คำขอแก้ไข) จากสำเนาที่มีโครงสร้างแบบ v1.0.0

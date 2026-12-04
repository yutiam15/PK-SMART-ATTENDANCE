# ROLLBACK_GUIDE — คู่มือย้อนกลับรุ่น 1.0.1 → 1.0.0

## เมื่อใดควรย้อนกลับ
- `v1.0.1_03_postcheck.sql` มีแถว `FAIL` ที่แก้ไม่ได้ทันที
- หลังอัปเกรด ผู้ใช้ลงเวลา/อนุมัติไม่ได้ทั้งหน่วยงาน
> ย้อนกลับแล้วช่องโหว่ SEC-001/005/015 จะกลับมา — ให้ถือเป็นมาตรการชั่วคราว และงดใช้รายงาน/บัญชีที่ถูกระงับจนกว่าจะติดตั้งใหม่

## ส่วนที่ 1 — ฐานข้อมูล
1. เปิด [SQL Editor](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/sql/new)
2. คัดลอกไฟล์ [`supabase/rollback/v1.0.1_to_v1.0.0.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/rollback/v1.0.1_to_v1.0.0.sql) → วาง → **Run**
3. ผลที่คาดหวัง: Success (ทำใน transaction เดียว ผิดพลาดจะไม่เปลี่ยนอะไร)
4. ตรวจ: รัน `supabase/ops/v1.0.1_01_precheck.sql` → แถว 07 = `UNCHANGED=19 · V1_0_0=22 · MISSING=8`

สิ่งที่ทำ: ลบ Trigger/Constraint/ฟังก์ชันใหม่ → คืนนโยบาย RLS และฟังก์ชันรุ่น 1.0.0 → คำนวณสรุปรายวันใหม่
สิ่งที่ **ไม่** ทำ: ไม่ลบข้อมูลการลงเวลา/Audit Log/สำนักงาน/บัญชี · คงคอลัมน์ใหม่ (`change_reason`, `review_flags`) และค่า enum `NOT_APPROVED` ไว้ (PostgreSQL ลบค่า enum ไม่ได้ และไม่กระทบรุ่น 1.0.0)
ทดสอบแล้วบนสำเนาฐานข้อมูลรุ่น 1.0.0 ภายในเครื่อง: `docs/test-evidence/v1.0.1/db_upgrade_cycle_local.txt`

## ส่วนที่ 2 — หน้าเว็บ
- ถ้ายังไม่ merge `release/v1.0.1` เข้า `main` → ไม่ต้องทำอะไร (Production ยังเป็น 1.0.0)
- ถ้า merge แล้ว: [GitHub → Pull requests](https://github.com/yutiam15/PK-SMART-ATTENDANCE/pulls) → เปิด PR ที่ merge แล้ว → ปุ่ม **Revert** → Merge PR ที่สร้างขึ้น → Actions จะ Deploy รุ่น 1.0.0 ใหม่ (เลข build ใหม่ ผู้ใช้จะเห็นแถบ “อัปเดตตอนนี้”)
- ⚠️ ถ้าย้อนฐานข้อมูลแต่หน้าเว็บยังเป็น 1.0.1: การบันทึก/ยืนยันพิกัดสำนักงานจะใช้ไม่ได้ (ชื่อพารามิเตอร์ต่างกัน) ส่วนการลงเวลา/อนุมัติยังใช้ได้ → ควรย้อนทั้งสองส่วน

## ติดตั้ง 1.0.1 อีกครั้ง
รัน `v1.0.1_02_apply.sql` แล้ว `v1.0.1_03_postcheck.sql` (ทดสอบวงจร ย้อนกลับ → ติดตั้งซ้ำ แล้ว ผ่าน P01–P12)

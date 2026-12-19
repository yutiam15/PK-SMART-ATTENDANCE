-- =====================================================================
-- PK Smart Attendance — ผู้อำนวยการลบรายชื่อบุคลากร / ลบพิกัดสำนักงาน (042) — ชุด 042-9: ย้อนกลับ (ใช้เมื่อพบปัญหาเท่านั้น)
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- ผลที่ต้องได้: 1 แถว "ย้อนกลับแล้ว" · ปิดการลบ (ถอด Trigger/ฟังก์ชัน) · เก็บตาราง director_removals และ backup_042 ไว้ · ข้อมูลที่ลบถาวรไปแล้วกู้จาก backup_042
-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-042-ops.py — ห้ามแก้ด้วยมือ · จากมือถือให้ใช้ไฟล์ใน mobile/ (บรรทัดเดียว)
-- =====================================================================
do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.office_locations') is null or to_regclass('public.organizations') is null then
    raise exception 'STOP: ไม่ใช่โปรเจกต์ PK Smart Attendance';
  end if;
  if to_regnamespace('field_audit') is null or to_regnamespace('gps_guard') is null then
    raise exception 'STOP: ยังไม่ได้ติดตั้งคำสั่ง 040/041 (ต้องติดตั้งก่อน)';
  end if;
end $$;

begin;
drop trigger if exists director_removals_guard on public.director_removals;
drop function if exists director_ops.before_removal();
drop schema if exists director_ops;
revoke insert on public.director_removals from authenticated;
commit;

select 'ย้อนกลับแล้ว' as "ผล",
  to_regnamespace('director_ops') is null as "ถอด_director_ops",
  to_regnamespace('backup_042') is not null as "สำเนา_backup_042_ยังอยู่";

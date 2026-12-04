do $$
begin
  if to_regnamespace('backup_v100') is null or to_regclass('backup_v100._meta') is null then
    raise exception 'STOP: ยังไม่มีสำเนา backup_v100 — ต้องรันชุดที่ 1 ก่อน (ไม่มีการเปลี่ยนแปลงใด ๆ)';
  end if;
  if to_regprocedure('app.fallback_day_status(uuid,uuid,date)') is not null then
    raise exception 'STOP: ฐานข้อมูลติดตั้ง v1.0.1 แล้ว — ไม่ต้องรันชุดที่ 2 ซ้ำ ให้รันชุดที่ 3 (ไม่มีการเปลี่ยนแปลงใด ๆ)';
  end if;
  if to_regclass('public.attendance_events') is null or to_regclass('public.profiles') is null then
    raise exception 'STOP: ไม่พบตารางของ PK Smart Attendance v1.0.0 — ตรวจว่าเลือกโปรเจกต์ถูกต้อง';
  end if;
end $$;

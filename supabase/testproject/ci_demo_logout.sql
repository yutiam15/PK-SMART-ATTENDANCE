-- CI เท่านั้น: ล้างรหัสผ่านชั่วคราวของบัญชีสาธิตหลังทดสอบ E2E (บัญชีกลับเป็นเข้าสู่ระบบไม่ได้)
begin;
do $guard$ declare v_real boolean; begin
  if to_regclass('pksa_testproject.identity') is null then
    raise exception 'STOP: ไม่พบเครื่องหมายยืนยันโครงการทดสอบ — ฐานข้อมูลนี้ไม่ได้ติดตั้งด้วยไฟล์ 1 (อาจเป็น Production) · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ';
  end if;
  if exists (select 1 from auth.users where email is null or email not like '%@demo.pksa.invalid') then
    raise exception 'STOP: พบบัญชีผู้ใช้ที่ไม่ใช่บัญชีสาธิต — โครงการนี้อาจเป็น Production · ไม่มีการเปลี่ยนแปลงใด · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ';
  end if;
  if to_regclass('public.organizations') is not null then
    execute 'select exists (select 1 from public.organizations where not is_demo)' into v_real;
    if v_real then raise exception 'STOP: พบข้อมูลหน่วยงานจริง — โครงการนี้อาจเป็น Production · ไม่มีการเปลี่ยนแปลงใด · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ'; end if;
  end if;

end $guard$;
update auth.users set encrypted_password = '', updated_at = now() where email like '%@demo.pksa.invalid';
select 'OK: ล้างรหัสผ่านบัญชีสาธิตแล้ว' as result;
commit;

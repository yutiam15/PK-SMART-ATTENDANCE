-- CI เท่านั้น (.github/workflows/ot-testproject.yml): ตั้งรหัสผ่านชั่วคราวให้บัญชีสาธิต 4 บัญชี เพื่อทดสอบ E2E ผ่านหน้าเว็บ
-- รหัสผ่านสุ่มใหม่ทุกครั้งใน CI (ไม่บันทึกที่ใด) · หลังทดสอบ ci_demo_logout.sql ล้างรหัสผ่านทิ้ง
-- ใช้: psql -v demo_pw=... -f ci_demo_login.sql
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
  if not (exists (select 1 from public.organizations where id = '10000000-0000-4000-a000-000000000001' and is_demo)) then raise exception 'STOP: ยังไม่ได้รันไฟล์ 4 · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ'; end if;
end $guard$;
-- ห้ามแสดงค่ารหัสผ่าน: คืน 0 แถว
select 1 where set_config('pksa.demo_pw', :'demo_pw', true) is null;
do $l$
declare pw text := current_setting('pksa.demo_pw');
begin
  if length(pw) < 20 then raise exception 'STOP: รหัสผ่านชั่วคราวสั้นเกินไป'; end if;
  update auth.users set encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf')),
    email_confirmed_at = coalesce(email_confirmed_at, now()), aud = 'authenticated', role = 'authenticated',
    instance_id = '00000000-0000-0000-0000-000000000000', raw_app_meta_data = '{"provider":"email","providers":["email"]}',
    raw_user_meta_data = coalesce(raw_user_meta_data, '{}'), confirmation_token = coalesce(confirmation_token, ''),
    recovery_token = coalesce(recovery_token, ''), email_change_token_new = coalesce(email_change_token_new, ''),
    email_change = coalesce(email_change, ''), created_at = coalesce(created_at, now()), updated_at = now()
   where email in ('director@demo.pksa.invalid', 'hr@demo.pksa.invalid', 'staff1@demo.pksa.invalid', 'staff2@demo.pksa.invalid');
  insert into auth.identities(provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
    from auth.users u where u.email in ('director@demo.pksa.invalid', 'hr@demo.pksa.invalid', 'staff1@demo.pksa.invalid', 'staff2@demo.pksa.invalid')
     and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email');
end $l$;
select 'OK: ตั้งรหัสผ่านชั่วคราว ' || count(*) || ' บัญชี' as result from auth.users where email in ('director@demo.pksa.invalid', 'hr@demo.pksa.invalid', 'staff1@demo.pksa.invalid', 'staff2@demo.pksa.invalid') and encrypted_password <> '';
commit;

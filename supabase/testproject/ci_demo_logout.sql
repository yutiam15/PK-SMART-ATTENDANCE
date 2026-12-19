-- CI เท่านั้น: ล้างบัญชีสาธิตหลังทดสอบ E2E แล้ว "ตรวจผล" — ไม่สะอาด = FAIL (exit ≠ 0)
-- ล้าง: รหัสผ่าน · session และ refresh token ที่ค้าง (ใช้ต่อไม่ได้) · identity ที่ CI สร้าง → บัญชีกลับเป็นเข้าสู่ระบบไม่ได้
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
do $c$
declare v_ids uuid[]; v_pw int; v_left int := 0; t text;
begin
  select array_agg(id) into v_ids from auth.users where email like '%@demo.pksa.invalid';
  update auth.users set encrypted_password = '', updated_at = now() where id = any(v_ids) and coalesce(encrypted_password, '') <> '';
  foreach t in array array['auth.refresh_tokens', 'auth.sessions', 'auth.identities'] loop
    if to_regclass(t) is not null then
      execute format('delete from %s where user_id%s = any($1)', t, case when t = 'auth.refresh_tokens' then '::uuid' else '' end) using v_ids;
    end if;
  end loop;
  -- ตรวจผล (อ่านจริงหลังล้าง)
  select count(*) into v_pw from auth.users where id = any(v_ids) and coalesce(encrypted_password, '') <> '';
  foreach t in array array['auth.refresh_tokens', 'auth.sessions', 'auth.identities'] loop
    if to_regclass(t) is not null then
      execute format('select %s + count(*)::int from %s where user_id%s = any($1)', v_left, t, case when t = 'auth.refresh_tokens' then '::uuid' else '' end) into v_left using v_ids;
    end if;
  end loop;
  if v_pw > 0 or v_left > 0 then
    raise exception 'CLEANUP_FAIL: ยังเหลือรหัสผ่าน % บัญชี และ session/token/identity % รายการ — ถือว่าไม่ผ่าน', v_pw, v_left;
  end if;
  perform set_config('pksa.cleanup', 'บัญชีสาธิต ' || coalesce(array_length(v_ids, 1), 0) || ' บัญชี: รหัสผ่านว่าง 0 ค้าง · session/token/identity 0 ค้าง', true);
end $c$;
select 'CLEANUP_OK: ' || current_setting('pksa.cleanup') as result;
commit;

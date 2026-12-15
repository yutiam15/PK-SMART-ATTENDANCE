-- PK Smart Attendance · ชุดติดตั้งบน Supabase โครงการทดสอบ ไฟล์ 5/5: ตรวจรับระบบ OT (ทดสอบแล้วย้อนกลับเอง)
-- สร้างโดย scripts/build-ot-testproject.py (คำสั่ง 037/2569) · ห้ามรันกับ Production
-- มีด่านหยุดอัตโนมัติ: ถ้าพบบัญชีผู้ใช้/หน่วยงานที่ไม่ใช่ข้อมูลสาธิต จะหยุดและไม่เปลี่ยนแปลงอะไร
-- ★ ถ้าผลเป็น STOP หรือ Error: หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แคปหน้าจอแจ้งผู้ดูแลระบบเพื่อตรวจสอบก่อน
-- ทั้งไฟล์เป็นธุรกรรมเดียว: ผิดพลาดตรงไหน = ย้อนกลับทั้งไฟล์ · หาก Supabase ถาม "Potential issues" ให้เลือก Run and enable RLS
-- สร้างข้อมูลทดสอบชั่วคราว (ข้อมูลสมมติ) ตรวจ 31 ข้อ แล้วย้อนกลับทั้งหมด · รันซ้ำได้ไม่จำกัด
-- ผลลัพธ์: ตาราง no / item / result / detail — ส่งภาพหน้าจอตารางนี้เป็นหลักฐานตรวจรับได้ (ไม่มีข้อมูลส่วนบุคคล)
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
create or replace function pg_temp.ot_acceptance() returns table(no int, item text, result text, detail text)
language plpgsql as $f$
declare
  v_out jsonb := '[]'; v_o public.ot_orders; v_e public.ot_events; v_r public.ot_reviews; v_rec record;
  v_slot uuid; v_slot2 uuid; v_n bigint; v_txt text[]; v_att bigint; v_before bigint;
begin
  select count(*) into v_att from public.attendance_events;
  select count(*) into v_before from public.ot_orders;
  v_out := v_out || jsonb_build_object('no', 0, 'item', 'ยืนยันตัวตนโครงการทดสอบ (เครื่องหมายที่ไฟล์ 1 สร้างในโครงการว่าง)', 'result', 'PASS',
    'detail', (select 'Project ID ' || project_ref || ' · สร้างเมื่อ ' || to_char(created_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') from pksa_testproject.identity));
  begin
  -- 1. โครงสร้าง: 6 ตาราง OT เปิด RLS · ระบบปิดเป็นค่าเริ่มต้น · ผู้ใช้แก้/ลบรายการลงเวลาและการรับรองไม่ได้ · anon เข้าไม่ได้
  begin


    select count(*) into v_n from pg_class c join pg_namespace s on s.oid = c.relnamespace
     where s.nspname = 'public' and c.relname in ('ot_settings','ot_orders','ot_slots','ot_members','ot_events','ot_reviews') and c.relrowsecurity;
    if not (v_n = 6) then raise exception 'ASSERT: RLS ไม่ครบ 6 ตาราง'; end if;
    if not ((select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where d.adrelid = 'public.ot_settings'::regclass and a.attname = 'enabled') = 'false') then raise exception 'ASSERT: ค่าเริ่มต้นไม่ใช่ปิด'; end if;
    if not (not has_table_privilege('authenticated','public.ot_events','update') and not has_table_privilege('authenticated','public.ot_events','delete')) then raise exception 'ASSERT: ot_events แก้/ลบได้'; end if;
    if not (not has_table_privilege('authenticated','public.ot_reviews','update') and not has_table_privilege('authenticated','public.ot_reviews','delete')) then raise exception 'ASSERT: ot_reviews แก้/ลบได้'; end if;
    if not (not has_table_privilege('anon','public.ot_events','select') and not has_table_privilege('anon','public.ot_records','select')) then raise exception 'ASSERT: anon อ่านได้'; end if;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 1, 'item', $i$โครงสร้าง: 6 ตาราง OT เปิด RLS · ระบบปิดเป็นค่าเริ่มต้น · ผู้ใช้แก้/ลบรายการลงเวลาและการรับรองไม่ได้ · anon เข้าไม่ได้$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 1, 'item', $i$โครงสร้าง: 6 ตาราง OT เปิด RLS · ระบบปิดเป็นค่าเริ่มต้น · ผู้ใช้แก้/ลบรายการลงเวลาและการรับรองไม่ได้ · anon เข้าไม่ได้$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 2. เตรียม: ตั้งระบบเป็นปิดชั่วคราว (ย้อนกลับเมื่อจบ) · ผู้ทดสอบยอมรับนโยบายความเป็นส่วนตัว
  begin

    delete from public.ot_settings where organization_id = '10000000-0000-4000-a000-000000000001';
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    perform public.acknowledge_privacy_notice('1.0.0-draft');
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000005", "role": "authenticated", "aal": "aal2"}', true);
    perform public.acknowledge_privacy_notice('1.0.0-draft');
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000002", "role": "authenticated", "aal": "aal2"}', true);
    perform public.acknowledge_privacy_notice('1.0.0-draft');
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 2, 'item', $i$เตรียม: ตั้งระบบเป็นปิดชั่วคราว (ย้อนกลับเมื่อจบ) · ผู้ทดสอบยอมรับนโยบายความเป็นส่วนตัว$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 2, 'item', $i$เตรียม: ตั้งระบบเป็นปิดชั่วคราว (ย้อนกลับเมื่อจบ) · ผู้ทดสอบยอมรับนโยบายความเป็นส่วนตัว$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 3. บุคลากรทั่วไปสร้างคำสั่ง OT (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_orders(organization_id, title) values ('10000000-0000-4000-a000-000000000001', 'สร้างเอง');
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 3, 'item', $i$บุคลากรทั่วไปสร้างคำสั่ง OT$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 3, 'item', $i$บุคลากรทั่วไปสร้างคำสั่ง OT$i$,
      'result', case when sqlerrm ~ $p$row-level security$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 4. ผอ. ปลอมชื่อผู้อนุมัติ (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000002", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_orders(organization_id, title, approved_by) values ('10000000-0000-4000-a000-000000000001', 'ปลอม', '00000000-0000-4000-a000-000000000004');
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 4, 'item', $i$ผอ. ปลอมชื่อผู้อนุมัติ$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 4, 'item', $i$ผอ. ปลอมชื่อผู้อนุมัติ$i$,
      'result', case when sqlerrm ~ $p$permission denied$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 5. ผอ. สร้างคำสั่ง + ช่วงเวลา + รายชื่อ · ผู้อนุมัติประทับจากเซิร์ฟเวอร์
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000002", "role": "authenticated", "aal": "aal2"}', true);

    insert into public.ot_orders(organization_id, title, order_ref) values ('10000000-0000-4000-a000-000000000001', 'ตรวจรับระบบ OT (ทดสอบ)', 'ทดสอบ 1/2569') returning * into v_o;
    if not (v_o.approved_by = '00000000-0000-4000-a000-000000000002' and v_o.status = 'ACTIVE') then raise exception 'ASSERT: ไม่ได้ประทับผู้อนุมัติ'; end if;
    insert into public.ot_slots(organization_id, order_id, start_at, end_at)
    values ('10000000-0000-4000-a000-000000000001', v_o.id, clock_timestamp() - interval '10 minutes', clock_timestamp() + interval '2 hours') returning id into v_slot;
    insert into public.ot_members(organization_id, order_id, user_id) values ('10000000-0000-4000-a000-000000000001', v_o.id, '00000000-0000-4000-a000-000000000004'), ('10000000-0000-4000-a000-000000000001', v_o.id, '00000000-0000-4000-a000-000000000002');
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 5, 'item', $i$ผอ. สร้างคำสั่ง + ช่วงเวลา + รายชื่อ · ผู้อนุมัติประทับจากเซิร์ฟเวอร์$i$, 'result', 'PASS', 'detail', 'คำสั่ง ' || v_o.order_ref);
  exception when others then
    v_out := v_out || jsonb_build_object('no', 5, 'item', $i$ผอ. สร้างคำสั่ง + ช่วงเวลา + รายชื่อ · ผู้อนุมัติประทับจากเซิร์ฟเวอร์$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 6. ลงเวลาขณะระบบยังปิด (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'START', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), null,
      gen_random_uuid()::text) returning * into v_e;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 6, 'item', $i$ลงเวลาขณะระบบยังปิด$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 6, 'item', $i$ลงเวลาขณะระบบยังปิด$i$,
      'result', case when sqlerrm ~ $p$OT_DISABLED$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 7. ผอ. เปิดใช้ระบบ OT
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000002", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_settings(organization_id, enabled) values ('10000000-0000-4000-a000-000000000001', true);
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 7, 'item', $i$ผอ. เปิดใช้ระบบ OT$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 7, 'item', $i$ผอ. เปิดใช้ระบบ OT$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 8. ผู้ไม่มีรายชื่อในคำสั่งลงเวลา (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000005", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'START', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), null,
      gen_random_uuid()::text) returning * into v_e;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 8, 'item', $i$ผู้ไม่มีรายชื่อในคำสั่งลงเวลา$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 8, 'item', $i$ผู้ไม่มีรายชื่อในคำสั่งลงเวลา$i$,
      'result', case when sqlerrm ~ $p$OT_NOT_APPROVED$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 9. ปลอมผู้ลงเวลา (ส่ง user_id ของคนอื่น) (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key, user_id)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'START', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), null,
      gen_random_uuid()::text, '00000000-0000-4000-a000-000000000005') returning * into v_e;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 9, 'item', $i$ปลอมผู้ลงเวลา (ส่ง user_id ของคนอื่น)$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 9, 'item', $i$ปลอมผู้ลงเวลา (ส่ง user_id ของคนอื่น)$i$,
      'result', case when sqlerrm ~ $p$permission denied$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 10. ปลอมเวลาเซิร์ฟเวอร์ (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key, server_timestamp)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'START', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), null,
      gen_random_uuid()::text, '2026-01-01T08:00:00Z') returning * into v_e;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 10, 'item', $i$ปลอมเวลาเซิร์ฟเวอร์$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 10, 'item', $i$ปลอมเวลาเซิร์ฟเวอร์$i$,
      'result', case when sqlerrm ~ $p$permission denied$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 11. พิกัดความแม่นยำต่ำ (500 ม.) (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'START', 14.9213, 100.3529, 500, clock_timestamp() - interval '5 seconds', clock_timestamp(), null,
      gen_random_uuid()::text) returning * into v_e;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 11, 'item', $i$พิกัดความแม่นยำต่ำ (500 ม.)$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 11, 'item', $i$พิกัดความแม่นยำต่ำ (500 ม.)$i$,
      'result', case when sqlerrm ~ $p$ACCURACY_TOO_LOW$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 12. บุคลากรเริ่มปฏิบัติงาน OT · เวลาและผู้ลงเวลามาจากเซิร์ฟเวอร์ · ตรวจพิกัด
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'START', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), null,
      gen_random_uuid()::text) returning * into v_e;
    if not (v_e.user_id = '00000000-0000-4000-a000-000000000004') then raise exception 'ASSERT: ผู้ลงเวลาไม่ถูกต้อง'; end if;
    if not (abs(extract(epoch from v_e.server_timestamp - clock_timestamp())) < 60) then raise exception 'ASSERT: เวลาเซิร์ฟเวอร์ไม่ถูกต้อง'; end if;
    if not (v_e.location_status = 'OFFICE') then raise exception 'ASSERT: สถานะพิกัดไม่ใช่ OFFICE'; end if;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 12, 'item', $i$บุคลากรเริ่มปฏิบัติงาน OT · เวลาและผู้ลงเวลามาจากเซิร์ฟเวอร์ · ตรวจพิกัด$i$, 'result', 'PASS', 'detail', 'พิกัด ' || v_e.location_status);
  exception when others then
    v_out := v_out || jsonb_build_object('no', 12, 'item', $i$บุคลากรเริ่มปฏิบัติงาน OT · เวลาและผู้ลงเวลามาจากเซิร์ฟเวอร์ · ตรวจพิกัด$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 13. ลงเวลาเริ่มซ้ำในช่วงเดียวกัน (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'START', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), null,
      gen_random_uuid()::text) returning * into v_e;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 13, 'item', $i$ลงเวลาเริ่มซ้ำในช่วงเดียวกัน$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 13, 'item', $i$ลงเวลาเริ่มซ้ำในช่วงเดียวกัน$i$,
      'result', case when sqlerrm ~ $p$duplicate key$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 14. สิ้นสุดโดยรายละเอียดงานสั้นเกินไป (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'END', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), 'สั้น',
      gen_random_uuid()::text) returning * into v_e;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 14, 'item', $i$สิ้นสุดโดยรายละเอียดงานสั้นเกินไป$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 14, 'item', $i$สิ้นสุดโดยรายละเอียดงานสั้นเกินไป$i$,
      'result', case when sqlerrm ~ $p$ot_events_detail_check$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 15. บุคลากรสิ้นสุดการปฏิบัติงานพร้อมรายละเอียดงาน
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'END', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), 'ตรวจทานร่างรายงาน (ข้อมูลทดสอบ)',
      gen_random_uuid()::text) returning * into v_e;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 15, 'item', $i$บุคลากรสิ้นสุดการปฏิบัติงานพร้อมรายละเอียดงาน$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 15, 'item', $i$บุคลากรสิ้นสุดการปฏิบัติงานพร้อมรายละเอียดงาน$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 16. บุคลากรแก้ไขรายการลงเวลา (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    update public.ot_events set work_detail = 'แก้ไขย้อนหลัง' where slot_id = v_slot;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 16, 'item', $i$บุคลากรแก้ไขรายการลงเวลา$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 16, 'item', $i$บุคลากรแก้ไขรายการลงเวลา$i$,
      'result', case when sqlerrm ~ $p$permission denied$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 17. ผู้ดูแลฐานข้อมูลลบรายการลงเวลา (ต้องถูกปฏิเสธ)
  begin

    delete from public.ot_events where slot_id = v_slot;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 17, 'item', $i$ผู้ดูแลฐานข้อมูลลบรายการลงเวลา$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 17, 'item', $i$ผู้ดูแลฐานข้อมูลลบรายการลงเวลา$i$,
      'result', case when sqlerrm ~ $p$IMMUTABLE_RECORD$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 18. ผอ. ลงเวลา OT ของตนเอง (เริ่ม–สิ้นสุด)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000002", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'START', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), null,
      gen_random_uuid()::text) returning * into v_e;
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key)
    values ('10000000-0000-4000-a000-000000000001', v_slot, 'END', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), 'ตรวจทานร่างรายงาน (ข้อมูลทดสอบ)',
      gen_random_uuid()::text) returning * into v_e;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 18, 'item', $i$ผอ. ลงเวลา OT ของตนเอง (เริ่ม–สิ้นสุด)$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 18, 'item', $i$ผอ. ลงเวลา OT ของตนเอง (เริ่ม–สิ้นสุด)$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 19. ผอ. รับรองรายการของตนเอง (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000002", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_reviews(organization_id, slot_id, user_id, decision, note)
    values ('10000000-0000-4000-a000-000000000001', v_slot, '00000000-0000-4000-a000-000000000002', 'CERTIFIED', null) returning * into v_r;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 19, 'item', $i$ผอ. รับรองรายการของตนเอง$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 19, 'item', $i$ผอ. รับรองรายการของตนเอง$i$,
      'result', case when sqlerrm ~ $p$row-level security$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 20. บุคลากรทั่วไปรับรองรายการของผู้อื่น (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000005", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_reviews(organization_id, slot_id, user_id, decision, note)
    values ('10000000-0000-4000-a000-000000000001', v_slot, '00000000-0000-4000-a000-000000000004', 'CERTIFIED', null) returning * into v_r;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 20, 'item', $i$บุคลากรทั่วไปรับรองรายการของผู้อื่น$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 20, 'item', $i$บุคลากรทั่วไปรับรองรายการของผู้อื่น$i$,
      'result', case when sqlerrm ~ $p$row-level security$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 21. ไม่รับรองโดยไม่ระบุเหตุผล (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000002", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_reviews(organization_id, slot_id, user_id, decision, note)
    values ('10000000-0000-4000-a000-000000000001', v_slot, '00000000-0000-4000-a000-000000000004', 'REJECTED', null) returning * into v_r;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 21, 'item', $i$ไม่รับรองโดยไม่ระบุเหตุผล$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 21, 'item', $i$ไม่รับรองโดยไม่ระบุเหตุผล$i$,
      'result', case when sqlerrm ~ $p$ot_reviews_reject_note$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 22. ผอ. รับรองรายการของบุคลากร · ผู้รับรองประทับจากเซิร์ฟเวอร์
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000002", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_reviews(organization_id, slot_id, user_id, decision, note)
    values ('10000000-0000-4000-a000-000000000001', v_slot, '00000000-0000-4000-a000-000000000004', 'CERTIFIED', null) returning * into v_r;
    if not (v_r.reviewed_by = '00000000-0000-4000-a000-000000000002') then raise exception 'ASSERT: ผู้รับรองไม่ถูกต้อง'; end if;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 22, 'item', $i$ผอ. รับรองรายการของบุคลากร · ผู้รับรองประทับจากเซิร์ฟเวอร์$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 22, 'item', $i$ผอ. รับรองรายการของบุคลากร · ผู้รับรองประทับจากเซิร์ฟเวอร์$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 23. ผู้ได้รับมอบหมาย (HR สมมติ) รับรองรายการของ ผอ.
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000003", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_reviews(organization_id, slot_id, user_id, decision, note)
    values ('10000000-0000-4000-a000-000000000001', v_slot, '00000000-0000-4000-a000-000000000002', 'CERTIFIED', null) returning * into v_r;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 23, 'item', $i$ผู้ได้รับมอบหมาย (HR สมมติ) รับรองรายการของ ผอ.$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 23, 'item', $i$ผู้ได้รับมอบหมาย (HR สมมติ) รับรองรายการของ ผอ.$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 24. ผลรวม: เจ้าของรายการเห็นสถานะรับรองแล้ว · บุคลากรอื่นมองไม่เห็นรายการของผู้อื่น
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);

    select * into v_rec from public.ot_records where slot_id = v_slot and user_id = '00000000-0000-4000-a000-000000000004';
    if not (v_rec.status = 'CERTIFIED' and v_rec.actual_minutes is not null) then raise exception 'ASSERT: สถานะไม่ใช่ CERTIFIED'; end if;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000005", "role": "authenticated", "aal": "aal2"}', true);
    select count(*) into v_n from public.ot_records where user_id = '00000000-0000-4000-a000-000000000004';
    if not (v_n = 0) then raise exception 'ASSERT: บุคลากรอื่นเห็นรายการ'; end if;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 24, 'item', $i$ผลรวม: เจ้าของรายการเห็นสถานะรับรองแล้ว · บุคลากรอื่นมองไม่เห็นรายการของผู้อื่น$i$, 'result', 'PASS', 'detail', 'สถานะ ' || v_rec.status);
  exception when others then
    v_out := v_out || jsonb_build_object('no', 24, 'item', $i$ผลรวม: เจ้าของรายการเห็นสถานะรับรองแล้ว · บุคลากรอื่นมองไม่เห็นรายการของผู้อื่น$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 25. Audit Log: บันทึกคำสั่ง/การลงเวลา/การรับรอง โดยไม่เก็บพิกัด
  begin


    select count(distinct entity_type) into v_n from public.audit_logs where entity_type in ('ot_orders','ot_events','ot_reviews','ot_settings');
    if not (v_n = 4) then raise exception 'ASSERT: Audit ไม่ครบ'; end if;
    if not (not exists (select 1 from public.audit_logs where entity_type = 'ot_events' and (details::text ~ 'latitude|longitude'))) then raise exception 'ASSERT: Audit เก็บพิกัด'; end if;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 25, 'item', $i$Audit Log: บันทึกคำสั่ง/การลงเวลา/การรับรอง โดยไม่เก็บพิกัด$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 25, 'item', $i$Audit Log: บันทึกคำสั่ง/การลงเวลา/การรับรอง โดยไม่เก็บพิกัด$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 26. คำนวณวันทำการ: อนุมัติ 15:00–20:00 ลงเวลา 15:10–20:30 → จริง 320 · ในช่วง 290 · ทับเวลาราชการ 80 · นอกเวลา 210 นาที
  begin


    select array_agg(format('%s/%s/%s/%s/%s', day_kind, actual_minutes, within_minutes, official_minutes, candidate_minutes) order by day) into v_txt
      from ot.day_pieces('10000000-0000-4000-a000-000000000001', '2026-12-16 15:00+07', '2026-12-16 20:00+07', '2026-12-16 15:10+07', '2026-12-16 20:30+07');
    if not (v_txt = array['WORKDAY/320/290/80/210']) then raise exception 'ASSERT: ผลคำนวณไม่ตรง'; end if;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 26, 'item', $i$คำนวณวันทำการ: อนุมัติ 15:00–20:00 ลงเวลา 15:10–20:30 → จริง 320 · ในช่วง 290 · ทับเวลาราชการ 80 · นอกเวลา 210 นาที$i$, 'result', 'PASS', 'detail', array_to_string(v_txt, ', '));
  exception when others then
    v_out := v_out || jsonb_build_object('no', 26, 'item', $i$คำนวณวันทำการ: อนุมัติ 15:00–20:00 ลงเวลา 15:10–20:30 → จริง 320 · ในช่วง 290 · ทับเวลาราชการ 80 · นอกเวลา 210 นาที$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 27. คำนวณข้ามวัน: ศุกร์ 22:00 → เสาร์ 02:00 แยกวันทำการ 120 และวันหยุด 120 นาที
  begin


    select array_agg(format('%s/%s/%s/%s/%s', day_kind, actual_minutes, within_minutes, official_minutes, candidate_minutes) order by day) into v_txt
      from ot.day_pieces('10000000-0000-4000-a000-000000000001', '2026-12-18 22:00+07', '2026-12-19 02:00+07', '2026-12-18 22:00+07', '2026-12-19 02:00+07');
    if not (v_txt = array['WORKDAY/120/120/0/120', 'HOLIDAY/120/120/0/120']) then raise exception 'ASSERT: ผลคำนวณไม่ตรง'; end if;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 27, 'item', $i$คำนวณข้ามวัน: ศุกร์ 22:00 → เสาร์ 02:00 แยกวันทำการ 120 และวันหยุด 120 นาที$i$, 'result', 'PASS', 'detail', array_to_string(v_txt, ', '));
  exception when others then
    v_out := v_out || jsonb_build_object('no', 27, 'item', $i$คำนวณข้ามวัน: ศุกร์ 22:00 → เสาร์ 02:00 แยกวันทำการ 120 และวันหยุด 120 นาที$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 28. ผอ. กำหนดวันสิ้นสุดการเปิดใช้ (เมื่อวาน) และเพิ่มช่วงเวลาใหม่
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000002", "role": "authenticated", "aal": "aal2"}', true);

    insert into public.ot_slots(organization_id, order_id, start_at, end_at)
    values ('10000000-0000-4000-a000-000000000001', v_o.id, clock_timestamp() - interval '5 minutes', clock_timestamp() + interval '1 hour') returning id into v_slot2;
    insert into public.ot_settings(organization_id, enabled, active_until) values ('10000000-0000-4000-a000-000000000001', true, current_date - 1)
    on conflict (organization_id) do update set active_until = excluded.active_until;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 28, 'item', $i$ผอ. กำหนดวันสิ้นสุดการเปิดใช้ (เมื่อวาน) และเพิ่มช่วงเวลาใหม่$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 28, 'item', $i$ผอ. กำหนดวันสิ้นสุดการเปิดใช้ (เมื่อวาน) และเพิ่มช่วงเวลาใหม่$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 29. ลงเวลาหลังวันสิ้นสุดการเปิดใช้ (ต้องถูกปฏิเสธ)
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);
    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key)
    values ('10000000-0000-4000-a000-000000000001', v_slot2, 'START', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), null,
      gen_random_uuid()::text) returning * into v_e;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 29, 'item', $i$ลงเวลาหลังวันสิ้นสุดการเปิดใช้$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 29, 'item', $i$ลงเวลาหลังวันสิ้นสุดการเปิดใช้$i$,
      'result', case when sqlerrm ~ $p$OT_DISABLED$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;
  -- 30. ประวัติเดิมยังอยู่หลังสิ้นสุดการเปิดใช้
  begin
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-000000000004", "role": "authenticated", "aal": "aal2"}', true);

    select count(*) into v_n from public.ot_records where user_id = '00000000-0000-4000-a000-000000000004' and slot_id = v_slot and status = 'CERTIFIED';
    if not (v_n = 1) then raise exception 'ASSERT: ประวัติหาย'; end if;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 30, 'item', $i$ประวัติเดิมยังอยู่หลังสิ้นสุดการเปิดใช้$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 30, 'item', $i$ประวัติเดิมยังอยู่หลังสิ้นสุดการเปิดใช้$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
  -- 31. การลงเวลาราชการปกติไม่ได้รับผลกระทบ (ไม่มีแถวใหม่ใน attendance_events)
  begin

    if not ((select count(*) from public.attendance_events) = v_att) then raise exception 'ASSERT: attendance_events เปลี่ยน'; end if;
    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
    v_out := v_out || jsonb_build_object('no', 31, 'item', $i$การลงเวลาราชการปกติไม่ได้รับผลกระทบ (ไม่มีแถวใหม่ใน attendance_events)$i$, 'result', 'PASS', 'detail', 'ผ่าน');
  exception when others then
    v_out := v_out || jsonb_build_object('no', 31, 'item', $i$การลงเวลาราชการปกติไม่ได้รับผลกระทบ (ไม่มีแถวใหม่ใน attendance_events)$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;
    raise exception 'OT_ACCEPTANCE_ROLLBACK';
  exception when others then
    if sqlerrm <> 'OT_ACCEPTANCE_ROLLBACK' then
      v_out := v_out || jsonb_build_object('no', 98, 'item', 'ข้อผิดพลาดที่ไม่คาดคิด', 'result', 'FAIL', 'detail', sqlerrm);
    end if;
  end;
  perform set_config('role', 'none', true);
  v_out := v_out || jsonb_build_object('no', 99, 'item', 'ย้อนกลับข้อมูลทดสอบทั้งหมด',
    'result', case when (select count(*) from public.ot_orders) = v_before then 'PASS' else 'FAIL' end,
    'detail', 'คำสั่ง OT ในฐานข้อมูล ' || (select count(*) from public.ot_orders) || ' รายการ (เท่าก่อนตรวจ)');
  return query select (x->>'no')::int, x->>'item', x->>'result', x->>'detail' from jsonb_array_elements(v_out) x
    union all
    select 100, 'สรุป', case when bool_and(x->>'result' = 'PASS') then 'PASS' else 'FAIL' end,
      'ผ่าน ' || count(*) filter (where x->>'result' = 'PASS') || '/' || count(*) || ' ข้อ' from jsonb_array_elements(v_out) x
    order by 1;
end $f$;
select * from pg_temp.ot_acceptance();

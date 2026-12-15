-- =====================================================================
-- ข้อเสนอ (ยังไม่อนุมัติให้ติดตั้ง Production) — ผลพิจารณา Revision 3 ข้อ 3
-- ฟังก์ชันให้ผู้อำนวยการ/HR (หรือ AI ที่ทำงานในนามผู้ใช้ที่ล็อกอินแล้ว) ดู "รายชื่อผู้ยังไม่ลงเวลา"
--
-- หลักการ
--  * ไม่เปิดสิทธิ์อ่านตารางใดแก่ anon/authenticated — RLS และ REVOKE เดิมคงไว้ทั้งหมด
--  * เรียกได้เฉพาะผู้ใช้ที่ยืนยันตัวตนแล้ว (JWT ของผู้ใช้เอง) และมีบทบาท HR_OFFICER หรือ DIRECTOR (app.is_staff_viewer)
--  * anon เรียกไม่ได้ (REVOKE) · ไม่ใช้ service_role · ไม่มีกุญแจลับใดใน Frontend/AI
--  * คืนข้อมูลน้อยที่สุด: รหัสบุคลากร ชื่อ-สกุล กลุ่มงาน (ไม่มีพิกัด อีเมล โทรศัพท์ ตำแหน่ง)
--  * จำกัดวันที่: วันนี้ย้อนหลังไม่เกิน 31 วัน ห้ามวันอนาคต · จำกัดจำนวนครั้ง 30 ครั้ง/ชั่วโมง/ผู้ใช้
--  * บันทึก audit_logs ทุกครั้ง ทั้งที่สำเร็จ (ABSENT_LIST_VIEW) และถูกปฏิเสธ (ABSENT_LIST_DENIED)
--  * ไฟล์นี้อยู่นอก supabase/migrations โดยเจตนา จึงไม่ถูกนำไปใช้กับฐานข้อมูลใดโดยอัตโนมัติ
-- =====================================================================

create or replace function public.get_absent_list(p_date date default null, p_work_group_id uuid default null, p_channel text default 'APP')
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid := app.current_org_id();
  v_tz text;
  v_today date;
  v_date date;
  v_channel text := upper(coalesce(p_channel, 'APP'));
  v_rows jsonb;
  v_count int;
begin
  if v_uid is null or v_org is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ต้องเข้าสู่ระบบก่อน');
  end if;
  if not coalesce(app.is_staff_viewer(), false) then
    perform app.audit(v_org, 'ABSENT_LIST_DENIED', 'attendance_day', coalesce(p_date::text, ''), jsonb_build_object('reason', 'ROLE'));
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'เฉพาะผู้อำนวยการหรือเจ้าหน้าที่บุคคล');
  end if;
  if v_channel not in ('APP', 'AI_ASSIST') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ช่องทางไม่ถูกต้อง');
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = v_org;
  v_today := (app.server_now() at time zone coalesce(v_tz, 'Asia/Bangkok'))::date;
  v_date := coalesce(p_date, v_today);
  if v_date > v_today or v_date < v_today - 31 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_RANGE', 'message', 'ดูได้เฉพาะวันนี้ย้อนหลังไม่เกิน 31 วัน');
  end if;
  if p_work_group_id is not null and not exists (select 1 from public.work_groups g where g.id = p_work_group_id and g.organization_id = v_org) then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบกลุ่มงาน');
  end if;
  if (select count(*) from public.audit_logs a
       where a.actor_id = v_uid and a.action = 'ABSENT_LIST_VIEW' and a.created_at > clock_timestamp() - interval '1 hour') >= 30 then
    perform app.audit(v_org, 'ABSENT_LIST_DENIED', 'attendance_day', v_date::text, jsonb_build_object('reason', 'RATE_LIMIT'));
    return jsonb_build_object('ok', false, 'code', 'RATE_LIMITED', 'message', 'เรียกดูบ่อยเกินไป กรุณารอสักครู่');
  end if;

  if not coalesce(app.is_working_day(v_org, v_date), true) then
    v_rows := '[]'::jsonb; v_count := 0;
  else
    with people as (
      select p.id, p.employee_code, p.first_name || ' ' || p.last_name as full_name, g.name as group_name
      from public.profiles p left join public.work_groups g on g.id = p.work_group_id
      where p.organization_id = v_org and p.status = 'ACTIVE'
        and (p_work_group_id is null or p.work_group_id = p_work_group_id)
    ), absent as (
      select pe.employee_code, pe.full_name, pe.group_name
      from people pe left join public.attendance_daily_summary s on s.user_id = pe.id and s.work_date = v_date
      where s.check_in_at is null
        and coalesce(s.attendance_status::text, app.fallback_day_status(v_org, pe.id, v_date)) = 'NOT_CHECKED_IN'
    )
    select coalesce(jsonb_agg(to_jsonb(a) order by a.group_name nulls last, a.full_name), '[]'::jsonb), count(*)
      into v_rows, v_count from absent a;
  end if;

  perform app.audit(v_org, 'ABSENT_LIST_VIEW', 'attendance_day', v_date::text,
    jsonb_build_object('work_group_id', p_work_group_id, 'count', v_count, 'channel', v_channel));
  return jsonb_build_object('ok', true, 'date', v_date, 'is_working_day', coalesce(app.is_working_day(v_org, v_date), true),
                            'count', v_count, 'rows', v_rows, 'generated_at', app.server_now());
end $$;

revoke execute on function public.get_absent_list(date, uuid, text) from public, anon, service_role;
grant execute on function public.get_absent_list(date, uuid, text) to authenticated;

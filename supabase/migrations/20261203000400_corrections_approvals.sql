-- =====================================================================
-- Migration 0400: คำขอแก้ไข / ลงเวลาด้วยเหตุจำเป็น และการอนุมัติ
-- ห้ามแก้ไขต้นฉบับ: การอนุมัติสร้างรายการใหม่ (source = CORRECTION) อ้างอิงคำขอ
-- =====================================================================

create or replace function public.submit_correction_request(
  p_work_date            date,
  p_request_type         text,
  p_requested_event_type text,
  p_requested_time       timestamptz,
  p_requested_work_type  text,
  p_requested_work_detail text,
  p_reason               text,
  p_evidence_note        text,
  p_target_event_id      uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_p      public.profiles;
  v_s      public.system_settings;
  v_tz     text;
  v_now    timestamptz := app.server_now();
  v_today  date;
  v_target public.attendance_events;
  v_id     uuid;
  v_rt     public.correction_type;
  v_et     public.attendance_event_type;
  v_wt     public.work_type;
begin
  select * into v_p from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if v_p.id is null then return jsonb_build_object('ok', false, 'code', 'ACCOUNT_INACTIVE', 'message', 'บัญชีไม่อยู่ในสถานะใช้งาน'); end if;
  select * into v_s from public.system_settings where organization_id = v_p.organization_id;
  select timezone into v_tz from public.organizations where id = v_p.organization_id;
  v_today := (v_now at time zone v_tz)::date;

  begin
    v_rt := p_request_type::public.correction_type;
    v_et := p_requested_event_type::public.attendance_event_type;
    v_wt := p_requested_work_type::public.work_type;
  exception when invalid_text_representation then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อมูลประเภทคำขอไม่ถูกต้อง');
  end;
  if p_work_date is null or p_work_date > v_today then
    return jsonb_build_object('ok', false, 'code', 'INVALID_DATE', 'message', 'ไม่สามารถยื่นคำขอสำหรับวันในอนาคต');
  end if;
  if p_work_date < v_today - v_s.correction_window_days then
    return jsonb_build_object('ok', false, 'code', 'OUT_OF_WINDOW', 'message', format('ยื่นคำขอย้อนหลังได้ไม่เกิน %s วัน', v_s.correction_window_days));
  end if;
  if p_requested_time is null or p_requested_time > v_now or (p_requested_time at time zone v_tz)::date <> p_work_date then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TIME', 'message', 'เวลาที่ขอต้องอยู่ในวันที่ระบุและไม่เป็นเวลาในอนาคต');
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then
    return jsonb_build_object('ok', false, 'code', 'REASON_REQUIRED', 'message', 'กรุณาระบุเหตุผลอย่างน้อย 10 ตัวอักษร');
  end if;
  if v_wt <> 'OFFICE' and v_wt <> 'LEAVE' and length(btrim(coalesce(p_requested_work_detail, ''))) < 5 then
    return jsonb_build_object('ok', false, 'code', 'WORK_DETAIL_REQUIRED', 'message', 'กรุณาระบุรายละเอียดภารกิจ');
  end if;
  if length(p_requested_work_detail) > 500 or length(p_reason) > 1000 or length(p_evidence_note) > 500 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ข้อความยาวเกินกำหนด');
  end if;

  if p_target_event_id is not null then
    select * into v_target from public.attendance_events where id = p_target_event_id and user_id = v_p.id;
    if v_target.id is null or v_target.work_date <> p_work_date or v_target.event_type <> v_et then
      return jsonb_build_object('ok', false, 'code', 'INVALID_TARGET', 'message', 'ไม่พบรายการเดิมที่ต้องการแก้ไข');
    end if;
  end if;

  begin
    insert into public.correction_requests (
      organization_id, user_id, work_date, request_type, target_event_id, original_data, requested_event_type,
      requested_time, requested_work_type, requested_work_detail, reason, evidence_note, submitted_at)
    values (v_p.organization_id, v_p.id, p_work_date, v_rt, v_target.id,
      case when v_target.id is null then null else app.event_json(v_target) end,
      v_et, p_requested_time, v_wt, nullif(btrim(coalesce(p_requested_work_detail, '')), ''), btrim(p_reason),
      nullif(btrim(coalesce(p_evidence_note, '')), ''), v_now)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'code', 'DUPLICATE_PENDING', 'message', 'มีคำขอที่รอพิจารณาสำหรับวันและประเภทนี้อยู่แล้ว');
  end;

  perform app.audit(v_p.organization_id, 'CORRECTION_SUBMITTED', 'correction_requests', v_id::text,
    jsonb_build_object('work_date', p_work_date, 'type', v_rt, 'event_type', v_et));
  return jsonb_build_object('ok', true, 'code', 'SUBMITTED', 'message', 'ส่งคำขอเรียบร้อย รอผู้มีอำนาจพิจารณา', 'id', v_id);
end $$;

create or replace function public.cancel_correction_request(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_r public.correction_requests;
begin
  select * into v_r from public.correction_requests where id = p_id and user_id = auth.uid() and status = 'PENDING' for update;
  if v_r.id is null then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบคำขอที่ยกเลิกได้'); end if;
  update public.correction_requests set status = 'CANCELLED' where id = p_id;
  perform app.audit(v_r.organization_id, 'CORRECTION_CANCELLED', 'correction_requests', p_id::text, '{}');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.decide_correction_request(p_id uuid, p_decision text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_r   public.correction_requests;
  v_dec public.decision;
  v_now timestamptz := app.server_now();
  v_ev  public.attendance_events;
begin
  begin v_dec := p_decision::public.decision;
  exception when invalid_text_representation then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ผลการพิจารณาไม่ถูกต้อง');
  end;
  select * into v_r from public.correction_requests where id = p_id for update;
  if v_r.id is null or v_r.organization_id is distinct from app.current_org_id() then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบคำขอ');
  end if;
  if v_r.user_id = auth.uid() then
    return jsonb_build_object('ok', false, 'code', 'SELF_APPROVAL_FORBIDDEN', 'message', 'ไม่สามารถพิจารณาคำขอของตนเองได้ ต้องให้ผู้มีอำนาจอนุมัติสำรองพิจารณา');
  end if;
  if not app.can_approve_for(v_r.user_id) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ท่านไม่มีอำนาจพิจารณาคำขอนี้');
  end if;
  if v_r.status <> 'PENDING' then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_DECIDED', 'message', 'คำขอนี้ได้รับการพิจารณาแล้ว');
  end if;
  if v_dec = 'REJECTED' and length(btrim(coalesce(p_reason, ''))) < 5 then
    return jsonb_build_object('ok', false, 'code', 'REASON_REQUIRED', 'message', 'กรุณาระบุเหตุผลที่ไม่อนุมัติ');
  end if;

  if v_dec = 'APPROVED' then
    insert into public.attendance_events (
      reference_no, organization_id, user_id, event_type, source, server_timestamp, effective_time, work_date,
      latitude, longitude, accuracy_meters, location, distance_from_office, nearest_office_id,
      location_status, work_type, work_detail, approval_status, attendance_flags, boundary_version, office_config_version,
      idempotency_key, correction_request_id)
    select app.next_reference(v_r.work_date), v_r.organization_id, v_r.user_id, v_r.requested_event_type, 'CORRECTION',
      v_now, v_r.requested_time, v_r.work_date,
      t.latitude, t.longitude, t.accuracy_meters, t.location, t.distance_from_office, t.nearest_office_id,
      coalesce(t.location_status, 'LOCATION_UNAVAILABLE'), v_r.requested_work_type, v_r.requested_work_detail,
      'APPROVED', array['CORRECTED', 'REQ_' || v_r.request_type::text], t.boundary_version, t.office_config_version,
      'corr-' || v_r.id::text, v_r.id
    from (select 1) x left join public.attendance_events t on t.id = v_r.target_event_id
    returning * into v_ev;
  end if;

  update public.correction_requests
     set status = v_dec::text::public.request_status, decided_by = auth.uid(), decided_at = v_now,
         decision_reason = nullif(btrim(coalesce(p_reason, '')), ''), resulting_event_id = v_ev.id
   where id = p_id;

  insert into public.approval_records(organization_id, subject_type, subject_id, subject_user_id, decision, reason, decided_by, decided_at)
  values (v_r.organization_id, 'CORRECTION_REQUEST', v_r.id, v_r.user_id, v_dec, nullif(btrim(coalesce(p_reason, '')), ''), auth.uid(), v_now);

  perform app.recompute_daily_summary(v_r.user_id, v_r.work_date);
  perform app.audit(v_r.organization_id, 'CORRECTION_' || v_dec::text, 'correction_requests', v_r.id::text,
    jsonb_build_object('resulting_event_id', v_ev.id, 'reference_no', v_ev.reference_no, 'reason', p_reason));
  return jsonb_build_object('ok', true, 'code', v_dec, 'reference_no', v_ev.reference_no);
end $$;

-- พิจารณารายการลงเวลาที่ "รอพิจารณา" (เช่น นอกจังหวัด/พิกัดไม่แน่นอน) — ไม่แก้ event เดิม บันทึกใน approval_records
create or replace function public.decide_attendance_event(p_event_id uuid, p_decision text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_e public.attendance_events; v_dec public.decision;
begin
  begin v_dec := p_decision::public.decision;
  exception when invalid_text_representation then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'ผลการพิจารณาไม่ถูกต้อง');
  end;
  select * into v_e from public.attendance_events where id = p_event_id;
  if v_e.id is null or v_e.organization_id is distinct from app.current_org_id() then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'ไม่พบรายการ');
  end if;
  if v_e.user_id = auth.uid() then
    return jsonb_build_object('ok', false, 'code', 'SELF_APPROVAL_FORBIDDEN', 'message', 'ไม่สามารถพิจารณารายการของตนเองได้');
  end if;
  if not app.can_approve_for(v_e.user_id) then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHORIZED', 'message', 'ท่านไม่มีอำนาจพิจารณารายการนี้');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pksa-appr:' || v_e.id::text, 0));
  if app.effective_approval(v_e) <> 'PENDING' then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_DECIDED', 'message', 'รายการนี้ได้รับการพิจารณาแล้ว');
  end if;
  if v_dec = 'REJECTED' and length(btrim(coalesce(p_reason, ''))) < 5 then
    return jsonb_build_object('ok', false, 'code', 'REASON_REQUIRED', 'message', 'กรุณาระบุเหตุผลที่ไม่อนุมัติ');
  end if;
  insert into public.approval_records(organization_id, subject_type, subject_id, subject_user_id, decision, reason, decided_by, decided_at)
  values (v_e.organization_id, 'ATTENDANCE_EVENT', v_e.id, v_e.user_id, v_dec, nullif(btrim(coalesce(p_reason, '')), ''), auth.uid(), app.server_now());
  perform app.recompute_daily_summary(v_e.user_id, v_e.work_date);
  perform app.audit(v_e.organization_id, 'ATTENDANCE_' || v_dec::text, 'attendance_events', v_e.id::text,
    jsonb_build_object('reference_no', v_e.reference_no, 'reason', p_reason));
  return jsonb_build_object('ok', true, 'code', v_dec);
end $$;

-- รายการรอพิจารณาที่ผู้เรียกมีอำนาจ
create or replace function public.list_pending_approvals() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(app.event_json(e) || jsonb_build_object('user_name', p.first_name || ' ' || p.last_name,
               'outside_reason', e.outside_reason, 'approval_ref', e.approval_ref) order by e.server_timestamp)
      from public.attendance_events e join public.profiles p on p.id = e.user_id
      where e.organization_id = app.current_org_id() and app.effective_approval(e) = 'PENDING' and app.can_approve_for(e.user_id)), '[]'),
    'corrections', coalesce((
      select jsonb_agg(to_jsonb(c) || jsonb_build_object('user_name', p.first_name || ' ' || p.last_name) order by c.submitted_at)
      from public.correction_requests c join public.profiles p on p.id = c.user_id
      where c.organization_id = app.current_org_id() and c.status = 'PENDING' and app.can_approve_for(c.user_id)), '[]'))
$$;

revoke execute on function public.submit_correction_request(date, text, text, timestamptz, text, text, text, text, uuid) from public, anon;
revoke execute on function public.cancel_correction_request(uuid) from public, anon;
revoke execute on function public.decide_correction_request(uuid, text, text) from public, anon;
revoke execute on function public.decide_attendance_event(uuid, text, text) from public, anon;
revoke execute on function public.list_pending_approvals() from public, anon;
grant execute on function public.submit_correction_request(date, text, text, timestamptz, text, text, text, text, uuid) to authenticated;
grant execute on function public.cancel_correction_request(uuid) to authenticated;
grant execute on function public.decide_correction_request(uuid, text, text) to authenticated;
grant execute on function public.decide_attendance_event(uuid, text, text) to authenticated;
grant execute on function public.list_pending_approvals() to authenticated;

-- =====================================================================
-- Migration 0200: Helper functions, immutability, audit triggers, RLS
-- หลักการ: สิทธิ์บังคับที่ฐานข้อมูล (RLS + SECURITY DEFINER RPC) ไม่ใช่ที่หน้าเว็บ
-- =====================================================================

-- เวลาเซิร์ฟเวอร์ (จุดเดียว เพื่อให้ทดสอบได้) — ใน production คือ clock_timestamp()
create or replace function app.server_now() returns timestamptz
language sql volatile set search_path = '' as $$ select clock_timestamp() $$;

create or replace function app.current_profile() returns public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p where p.id = auth.uid()
$$;

-- องค์กรของผู้ใช้ที่ "ใช้งานได้" เท่านั้น (บัญชีถูกระงับ = null → RLS ไม่คืนข้อมูล)
create or replace function app.current_org_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.organization_id from public.profiles p
  where p.id = auth.uid() and p.status = 'ACTIVE'
$$;

-- ตรวจ role (ผู้ใช้ต้อง ACTIVE · role ระดับสิทธิ์สูงอาจบังคับ MFA aal2)
create or replace function app.has_role(p_role public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.user_roles r
    join public.profiles p on p.id = r.user_id and p.status = 'ACTIVE' and p.organization_id = r.organization_id
    left join public.system_settings s on s.organization_id = p.organization_id
    where r.user_id = auth.uid() and r.role = p_role
      and (
        p_role in ('EMPLOYEE', 'HR_OFFICER')
        or coalesce(s.require_mfa_for_privileged, false) = false
        or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      )
  )
$$;

create or replace function app.is_staff_viewer() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_role('HR_OFFICER') or app.has_role('DIRECTOR')
$$;

-- ผู้มีอำนาจอนุมัติ: DIRECTOR หรือผู้อนุมัติสำรองที่กำหนด · ห้ามอนุมัติของตนเอง · SYSTEM_ADMIN อย่างเดียวไม่มีสิทธิ์
create or replace function app.can_approve_for(p_subject_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
     and auth.uid() <> p_subject_user
     and exists (select 1 from public.profiles t where t.id = p_subject_user and t.organization_id = app.current_org_id())
     and (
       app.has_role('DIRECTOR')
       or exists (select 1 from public.system_settings s
                  where s.organization_id = app.current_org_id() and s.backup_approver_id = auth.uid())
     )
$$;

create or replace function app.audit(p_org uuid, p_action text, p_entity_type text, p_entity_id text, p_details jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_logs(organization_id, actor_id, action, entity_type, entity_id, details)
  values (p_org, auth.uid(), p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb))
$$;

-- ---------------------------------------------------------------------
-- Append-only enforcement
-- ---------------------------------------------------------------------
create or replace function app.block_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_setting('pk.retention_purge', true) = 'on' and tg_table_name = 'attendance_events' and tg_op = 'UPDATE' then
    return new;  -- อนุญาตเฉพาะกระบวนการ retention (app.run_retention_purge)
  end if;
  raise exception 'IMMUTABLE_RECORD: % on % is not allowed', tg_op, tg_table_name using errcode = '42501';
end $$;

create trigger attendance_events_immutable before update or delete on public.attendance_events
  for each row execute function app.block_mutation();
create trigger audit_logs_immutable before update or delete on public.audit_logs
  for each row execute function app.block_mutation();
create trigger approval_records_immutable before update or delete on public.approval_records
  for each row execute function app.block_mutation();

-- ---------------------------------------------------------------------
-- Generic audit trigger (ตารางตั้งค่า/สิทธิ์/ปฏิทิน)
-- ---------------------------------------------------------------------
create or replace function app.audit_row_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
begin
  v_row := v_row - 'location' - 'boundary' - 'geom' - 'boundary_line';
  v_old := v_old - 'location' - 'boundary' - 'geom' - 'boundary_line';
  insert into public.audit_logs(organization_id, actor_id, action, entity_type, entity_id, details)
  values ((v_row ->> 'organization_id')::uuid, auth.uid(), tg_op, tg_table_name,
          coalesce(v_row ->> 'id', v_row ->> 'organization_id'),
          jsonb_build_object('new', case when tg_op = 'DELETE' then null else v_row end, 'old', coalesce(v_old, case when tg_op = 'DELETE' then v_row end)));
  return coalesce(new, old);
end $$;

create trigger audit_user_roles after insert or update or delete on public.user_roles for each row execute function app.audit_row_change();
create trigger audit_profiles after insert or update or delete on public.profiles for each row execute function app.audit_row_change();
create trigger audit_office_locations after insert or update or delete on public.office_locations for each row execute function app.audit_row_change();
create trigger audit_system_settings after insert or update or delete on public.system_settings for each row execute function app.audit_row_change();
create trigger audit_holidays after insert or update or delete on public.holidays for each row execute function app.audit_row_change();
create trigger audit_leave_records after insert or update or delete on public.leave_records for each row execute function app.audit_row_change();
create trigger audit_work_assignments after insert or update or delete on public.work_assignments for each row execute function app.audit_row_change();
create trigger audit_work_groups after insert or update or delete on public.work_groups for each row execute function app.audit_row_change();

-- ป้องกันผู้ใช้แก้ role/สถานะของตนเองแม้ผ่านช่องทางใด ๆ (ยกเว้น service_role/postgres)
create or replace function app.guard_self_privilege() returns trigger
language plpgsql set search_path = '' as $$
declare v_target uuid := coalesce(new.user_id, old.user_id);
begin
  if auth.uid() is not null and auth.uid() = v_target then
    raise exception 'SELF_ROLE_CHANGE_FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger user_roles_guard_self before insert or update or delete on public.user_roles
  for each row execute function app.guard_self_privilege();

create or replace function app.guard_profile_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and auth.uid() = new.id
     and (new.status is distinct from old.status or new.organization_id is distinct from old.organization_id) then
    raise exception 'SELF_STATUS_CHANGE_FORBIDDEN' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger profiles_guard_update before update on public.profiles
  for each row execute function app.guard_profile_update();

-- ---------------------------------------------------------------------
-- Grants: ปิดทั้งหมดก่อน แล้วเปิดเฉพาะ SELECT (RLS กรอง) + ตารางที่ HR เขียนได้
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;

grant select on all tables in schema public to authenticated;
revoke select on public.attendance_attempts from authenticated;
grant insert, update, delete on public.holidays, public.leave_records, public.work_assignments to authenticated;
grant insert, update on public.work_groups to authenticated;

revoke execute on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Row Level Security — เปิดทุกตาราง
-- ---------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.work_groups enable row level security;
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.office_locations enable row level security;
alter table public.province_boundaries enable row level security;
alter table public.system_settings enable row level security;
alter table public.holidays enable row level security;
alter table public.leave_records enable row level security;
alter table public.work_assignments enable row level security;
alter table public.attendance_events enable row level security;
alter table public.attendance_attempts enable row level security;
alter table public.attendance_daily_summary enable row level security;
alter table public.correction_requests enable row level security;
alter table public.approval_records enable row level security;
alter table public.audit_logs enable row level security;
alter table public.privacy_notice_acknowledgements enable row level security;

create policy org_read on public.organizations for select to authenticated
  using (id = app.current_org_id());

create policy wg_read on public.work_groups for select to authenticated
  using (organization_id = app.current_org_id());
create policy wg_write on public.work_groups for insert to authenticated
  with check (organization_id = app.current_org_id() and (app.has_role('SYSTEM_ADMIN') or app.has_role('HR_OFFICER')));
create policy wg_update on public.work_groups for update to authenticated
  using (organization_id = app.current_org_id() and (app.has_role('SYSTEM_ADMIN') or app.has_role('HR_OFFICER')))
  with check (organization_id = app.current_org_id());

create policy profiles_self on public.profiles for select to authenticated
  using (id = auth.uid());
create policy profiles_org on public.profiles for select to authenticated
  using (organization_id = app.current_org_id()
         and (app.is_staff_viewer() or app.has_role('SYSTEM_ADMIN')));

create policy roles_self on public.user_roles for select to authenticated
  using (user_id = auth.uid());
create policy roles_org on public.user_roles for select to authenticated
  using (organization_id = app.current_org_id() and (app.is_staff_viewer() or app.has_role('SYSTEM_ADMIN')));

create policy office_read on public.office_locations for select to authenticated
  using (organization_id = app.current_org_id());

create policy boundary_read on public.province_boundaries for select to authenticated
  using (app.current_org_id() is not null);

create policy settings_read on public.system_settings for select to authenticated
  using (organization_id = app.current_org_id());

create policy holidays_read on public.holidays for select to authenticated
  using (organization_id = app.current_org_id());
create policy holidays_ins on public.holidays for insert to authenticated
  with check (organization_id = app.current_org_id() and (app.has_role('HR_OFFICER') or app.has_role('SYSTEM_ADMIN')));
create policy holidays_upd on public.holidays for update to authenticated
  using (organization_id = app.current_org_id() and (app.has_role('HR_OFFICER') or app.has_role('SYSTEM_ADMIN')))
  with check (organization_id = app.current_org_id());
create policy holidays_del on public.holidays for delete to authenticated
  using (organization_id = app.current_org_id() and (app.has_role('HR_OFFICER') or app.has_role('SYSTEM_ADMIN')));

create policy leave_read on public.leave_records for select to authenticated
  using (user_id = auth.uid() or (organization_id = app.current_org_id() and app.is_staff_viewer()));
create policy leave_ins on public.leave_records for insert to authenticated
  with check (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid());
create policy leave_upd on public.leave_records for update to authenticated
  using (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid())
  with check (organization_id = app.current_org_id() and user_id <> auth.uid());
create policy leave_del on public.leave_records for delete to authenticated
  using (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid());

create policy assign_read on public.work_assignments for select to authenticated
  using (user_id = auth.uid() or (organization_id = app.current_org_id() and app.is_staff_viewer()));
create policy assign_ins on public.work_assignments for insert to authenticated
  with check (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid()
              and (approved_by is null or approved_by = auth.uid()));
create policy assign_upd on public.work_assignments for update to authenticated
  using (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid())
  with check (organization_id = app.current_org_id() and user_id <> auth.uid() and (approved_by is null or approved_by = auth.uid()));
create policy assign_del on public.work_assignments for delete to authenticated
  using (organization_id = app.current_org_id() and app.has_role('HR_OFFICER') and user_id <> auth.uid());

-- ข้อมูลลงเวลา: เจ้าของเห็นของตน · HR/Director เห็นในหน่วยงาน · SYSTEM_ADMIN (ด้านเทคนิค) ไม่เห็นพิกัดบุคลากร
create policy events_self on public.attendance_events for select to authenticated
  using (user_id = auth.uid() and app.current_org_id() is not null);
create policy events_org on public.attendance_events for select to authenticated
  using (organization_id = app.current_org_id() and app.is_staff_viewer());

create policy summary_self on public.attendance_daily_summary for select to authenticated
  using (user_id = auth.uid() and app.current_org_id() is not null);
create policy summary_org on public.attendance_daily_summary for select to authenticated
  using (organization_id = app.current_org_id() and app.is_staff_viewer());

create policy corr_self on public.correction_requests for select to authenticated
  using (user_id = auth.uid() and app.current_org_id() is not null);
create policy corr_org on public.correction_requests for select to authenticated
  using (organization_id = app.current_org_id() and (app.is_staff_viewer() or app.can_approve_for(user_id)));

create policy appr_self on public.approval_records for select to authenticated
  using (subject_user_id = auth.uid() and app.current_org_id() is not null);
create policy appr_org on public.approval_records for select to authenticated
  using (organization_id = app.current_org_id() and app.is_staff_viewer());

create policy audit_read on public.audit_logs for select to authenticated
  using (organization_id = app.current_org_id() and (app.has_role('SYSTEM_ADMIN') or app.has_role('DIRECTOR')));

create policy ack_self on public.privacy_notice_acknowledgements for select to authenticated
  using (user_id = auth.uid());
create policy ack_org on public.privacy_notice_acknowledgements for select to authenticated
  using (organization_id = app.current_org_id() and app.is_staff_viewer());
-- attendance_attempts: ไม่มี policy สำหรับ authenticated = อ่าน/เขียนไม่ได้

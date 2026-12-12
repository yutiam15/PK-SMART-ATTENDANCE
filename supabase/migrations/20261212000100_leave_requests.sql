-- ใบลาออนไลน์: เจ้าหน้าที่ยื่นใบลาของตนเอง → ผู้อำนวยการ (DIRECTOR) อนุมัติ/ไม่อนุมัติ
-- เมื่ออนุมัติ ผู้อำนวยการบันทึกวันลาลง leave_records (source = 'REQUEST', อ้าง request_id) ได้เฉพาะตามใบลาที่อนุมัติแล้วเท่านั้น
-- ไม่เพิ่ม/ไม่แก้ฟังก์ชันฐานข้อมูล (ใช้ RLS + constraint + สิทธิ์รายคอลัมน์) · รันซ้ำได้ · ไม่แตะข้อมูลเดิม

create table if not exists public.leave_requests (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  user_id         uuid not null default auth.uid(),
  leave_type      text not null check (leave_type in (
    'SICK', 'PERSONAL', 'VACATION', 'MATERNITY', 'ORDINATION', 'OTHER',
    'PATERNITY', 'CHILDCARE', 'MILITARY', 'STUDY', 'INTERNATIONAL', 'FOLLOW_SPOUSE', 'REHABILITATION', 'SICK_NECESSARY')),
  start_date      date not null,
  end_date        date not null,
  days            numeric(5,1) not null,
  reason          text not null check (length(btrim(reason)) between 1 and 500),
  contact         text check (length(contact) <= 200),
  status          text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  decided_by      uuid references public.profiles(id),
  decided_at      timestamptz,
  decision_note   text check (length(decision_note) <= 500),
  created_at      timestamptz not null default now(),
  check (end_date >= start_date),
  check (days > 0 and days * 2 = trunc(days * 2) and days <= end_date - start_date + 1),
  check (end_date - start_date <= 400),
  -- อนุมัติ/ไม่อนุมัติ ต้องมีผู้พิจารณาและเวลา · รอพิจารณา/ยกเลิก ต้องไม่มี
  constraint leave_requests_decision_check check (
    (status in ('APPROVED', 'REJECTED') and decided_by is not null and decided_at is not null)
    or (status in ('PENDING', 'CANCELLED') and decided_by is null and decided_at is null and decision_note is null)),
  constraint leave_requests_not_self_decided check (decided_by is null or decided_by <> user_id),
  foreign key (organization_id, user_id) references public.profiles(organization_id, id)
);
create index if not exists leave_requests_org_status_idx on public.leave_requests(organization_id, status, start_date);
create index if not exists leave_requests_user_idx on public.leave_requests(user_id, start_date);

alter table public.leave_requests enable row level security;

-- สิทธิ์ขั้นต่ำ: ไม่มี DELETE (เก็บประวัติ) · INSERT/UPDATE เฉพาะคอลัมน์ที่จำเป็น
revoke all on public.leave_requests from anon, authenticated;
grant select on public.leave_requests to authenticated;
grant insert (organization_id, leave_type, start_date, end_date, days, reason, contact) on public.leave_requests to authenticated;
grant update (status, decided_by, decided_at, decision_note) on public.leave_requests to authenticated;

-- อ่าน: ของตนเอง หรือ ผอ./เจ้าหน้าที่บุคคลในหน่วยงานเดียวกัน
drop policy if exists lreq_read on public.leave_requests;
create policy lreq_read on public.leave_requests for select to authenticated
  using ((user_id = auth.uid() and app.current_org_id() is not null)
         or (organization_id = app.current_org_id() and app.is_staff_viewer()));

-- ยื่น: เฉพาะของตนเอง ในหน่วยงานของตน สถานะเริ่มต้นรอพิจารณา
drop policy if exists lreq_ins on public.leave_requests;
create policy lreq_ins on public.leave_requests for insert to authenticated
  with check (organization_id = app.current_org_id() and user_id = auth.uid() and status = 'PENDING');

-- ผู้ยื่นยกเลิกใบลาที่ยังรอพิจารณา
drop policy if exists lreq_cancel on public.leave_requests;
create policy lreq_cancel on public.leave_requests for update to authenticated
  using (user_id = auth.uid() and status = 'PENDING' and organization_id = app.current_org_id())
  with check (user_id = auth.uid() and status = 'CANCELLED');

-- ผู้อำนวยการพิจารณาใบลาที่รอพิจารณาของผู้อื่น · ผู้พิจารณาต้องเป็นตนเอง · เวลาต้องเป็นปัจจุบัน
drop policy if exists lreq_decide on public.leave_requests;
create policy lreq_decide on public.leave_requests for update to authenticated
  using (organization_id = app.current_org_id() and app.has_role('DIRECTOR') and user_id <> auth.uid() and status = 'PENDING')
  with check (organization_id = app.current_org_id() and user_id <> auth.uid()
              and status in ('APPROVED', 'REJECTED') and decided_by = auth.uid()
              and decided_at between now() - interval '10 minutes' and now() + interval '10 minutes');

drop trigger if exists audit_leave_requests on public.leave_requests;
create trigger audit_leave_requests after insert or update or delete on public.leave_requests
  for each row execute function app.audit_row_change();

-- ผูกวันลากับใบลา (1 ใบลา = 1 รายการวันลา)
alter table public.leave_records add column if not exists request_id uuid references public.leave_requests(id);
create unique index if not exists leave_records_request_unique on public.leave_records(request_id) where request_id is not null;
alter table public.leave_records drop constraint if exists leave_records_source_check;
alter table public.leave_records add constraint leave_records_source_check check (source in ('MANUAL', 'IMPORT', 'REQUEST'));
alter table public.leave_records drop constraint if exists leave_records_request_source_check;
alter table public.leave_records add constraint leave_records_request_source_check check ((source = 'REQUEST') = (request_id is not null));

-- เพิ่มสิทธิ์บันทึกวันลา: เจ้าหน้าที่บุคคลเหมือนเดิม หรือ ผอ. เฉพาะตามใบลาที่อนุมัติแล้ว (ข้อมูลต้องตรงกับใบลาทุกช่อง)
drop policy if exists leave_ins on public.leave_records;
create policy leave_ins on public.leave_records for insert to authenticated
  with check (organization_id = app.current_org_id() and user_id <> auth.uid()
    and (app.has_role('HR_OFFICER')
         or (app.has_role('DIRECTOR') and source = 'REQUEST' and exists (
               select 1 from public.leave_requests r
                where r.id = request_id and r.status = 'APPROVED' and r.decided_by = auth.uid()
                  and r.organization_id = leave_records.organization_id and r.user_id = leave_records.user_id
                  and r.leave_type = leave_records.leave_type and r.start_date = leave_records.start_date
                  and r.end_date = leave_records.end_date and r.days = leave_records.days))));

-- =====================================================================
-- PK Smart Attendance — ผู้อำนวยการลบรายชื่อบุคลากร / ลบพิกัดสำนักงาน (042) — ชุด 042-2: ติดตั้ง
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → ส่ง "ตารางผล" ให้ผู้ตรวจ (ไม่มีชื่อ/อีเมล/พิกัด)
-- ผลที่ต้องได้: 1 แถว "ติดตั้งสำเร็จ — รันชุด 042-3 ต่อ" · รันซ้ำได้ (ไม่สร้างซ้ำ) · ระบบอาจเตือน destructive ให้กด Run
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

do $$
begin
  if to_regnamespace('backup_042') is null then
    raise exception 'STOP: ยังไม่ได้รันชุด 042-1 (ต้องมีสำเนา backup_042 ก่อน)';
  end if;
end $$;

begin;
-- =====================================================================
-- ผู้อำนวยการลบรายชื่อบุคลากร และลบพิกัดสำนักงานที่ไม่ถูกต้อง (สั่งการ 18 ธ.ค. 2569)
--
-- หลักการ: ไม่ลบข้อมูลการลงเวลาจริง
--  * ลบถาวร  — เฉพาะรายการที่ยังไม่มีข้อมูลใดอ้างถึง (เช่น เพิ่มผิด ยังไม่เคยใช้งาน)
--               ตรวจโดย Foreign Key ของฐานข้อมูลเอง (ทุกตารางที่อ้างถึงเป็น ON DELETE RESTRICT)
--  * นำออก   — ถ้ามีข้อมูลอ้างถึงแล้ว: เก็บแถวไว้เพื่อประวัติ แต่ซ่อนจากรายชื่อ/แผนที่
--               บุคลากร: สถานะ DISABLED (เข้าใช้งานไม่ได้ ไม่นับใน Dashboard/รายงาน)
--               สำนักงาน: สิ้นสุดวันที่มีผล (ไม่ใช้ตรวจพื้นที่วันต่อไป)
--  * ทุกครั้งบันทึกในตาราง director_removals + Audit Log (ข้อมูลเดิมครบ)
--  * ห้ามลบตนเอง · ห้ามลบ DIR001 · ต้องเหลือผู้อำนวยการ/ผู้ดูแลระบบ และพิกัดสำนักงานที่ใช้งานอยู่อย่างน้อย 1
--
-- รูปแบบเดียวกับคำสั่ง 040/041: ไม่เพิ่ม/แก้ฟังก์ชันใน schema public/app (ชุดตรวจ v1.0.1 ตรวจ md5 48 ตัว)
-- หน้าเว็บ INSERT คำสั่งลงตาราง public.director_removals → Trigger (schema director_ops) ตรวจสิทธิ์และดำเนินการ
-- =====================================================================

create schema if not exists director_ops;
revoke all on schema director_ops from public;

alter table public.profiles add column if not exists removed_at timestamptz;
alter table public.profiles add column if not exists removed_by uuid;
alter table public.profiles add column if not exists removed_reason text check (length(removed_reason) <= 500);
alter table public.office_locations add column if not exists removed_at timestamptz;
alter table public.office_locations add column if not exists removed_by uuid;
alter table public.office_locations add column if not exists removed_reason text check (length(removed_reason) <= 500);

create table if not exists public.director_removals (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  target_kind     text not null check (target_kind in ('PERSON', 'OFFICE')),
  target_id       uuid not null,
  reason          text not null check (length(reason) between 5 and 500),
  result_mode     text check (result_mode in ('DELETED', 'HIDDEN')),
  result_message  text,
  target_snapshot jsonb not null default '{}'::jsonb,
  created_by      uuid not null,
  created_at      timestamptz not null default now()
);
create index if not exists director_removals_org_time_idx on public.director_removals(organization_id, created_at desc);

alter table public.director_removals enable row level security;
revoke all on public.director_removals from public, anon, authenticated;
grant select on public.director_removals to authenticated;
grant insert (organization_id, target_kind, target_id, reason) on public.director_removals to authenticated;

drop policy if exists dir_rm_read on public.director_removals;
create policy dir_rm_read on public.director_removals for select to authenticated
  using (organization_id = app.current_org_id() and (app.has_role('DIRECTOR') or app.has_role('SYSTEM_ADMIN')));
drop policy if exists dir_rm_ins on public.director_removals;
create policy dir_rm_ins on public.director_removals for insert to authenticated
  with check (organization_id = app.current_org_id() and app.has_role('DIRECTOR'));

-- บันทึกเป็นแบบเพิ่มอย่างเดียว (แก้/ลบไม่ได้)
drop trigger if exists director_removals_immutable on public.director_removals;
create trigger director_removals_immutable before update or delete on public.director_removals
  for each row execute function app.block_mutation();

-- ---------------------------------------------------------------------
-- Trigger: ตรวจสิทธิ์และดำเนินการลบ
-- ---------------------------------------------------------------------
create or replace function director_ops.before_removal() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := app.current_org_id();
  v_p public.profiles;
  v_o public.office_locations;
  v_roles text[];
  v_role text;
  v_mode text;
  v_today date;
begin
  if auth.uid() is null or v_org is null or not app.has_role('DIRECTOR') then
    raise exception 'RM_NOT_AUTHORIZED: การลบรายชื่อ/พิกัดสำนักงานเป็นอำนาจของผู้อำนวยการ' using errcode = '42501';
  end if;
  if new.organization_id is distinct from v_org then
    raise exception 'RM_NOT_AUTHORIZED: ไม่ใช่หน่วยงานของท่าน' using errcode = '42501';
  end if;
  new.reason := btrim(coalesce(new.reason, ''));
  if length(new.reason) < 5 or length(new.reason) > 500 then
    raise exception 'RM_REASON_REQUIRED: กรุณาระบุเหตุผลการลบอย่างน้อย 5 ตัวอักษร' using errcode = 'P0001';
  end if;
  new.id := gen_random_uuid();
  new.created_by := auth.uid();
  new.created_at := now();

  if new.target_kind = 'PERSON' then
    if new.target_id = auth.uid() then
      raise exception 'RM_SELF: ไม่สามารถลบรายชื่อของตนเองได้' using errcode = 'P0001';
    end if;
    select * into v_p from public.profiles where id = new.target_id and organization_id = v_org for update;
    if v_p.id is null then
      raise exception 'RM_NOT_FOUND: ไม่พบรายชื่อในหน่วยงาน' using errcode = 'P0001';
    end if;
    if v_p.removed_at is not null then
      raise exception 'RM_ALREADY_REMOVED: รายชื่อนี้ถูกนำออกแล้ว' using errcode = 'P0001';
    end if;
    if upper(v_p.employee_code) = 'DIR001' then
      raise exception 'RM_PROTECTED: บัญชีผู้อำนวยการหลัก (DIR001) ลบไม่ได้' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.system_settings s where s.organization_id = v_org and s.backup_approver_id = v_p.id) then
      raise exception 'RM_BACKUP_APPROVER: บุคคลนี้เป็นผู้อนุมัติสำรอง — กรุณาเปลี่ยนผู้อนุมัติสำรองในการตั้งค่าก่อน' using errcode = 'P0001';
    end if;
    select coalesce(array_agg(r.role::text order by r.role::text), '{}') into v_roles from public.user_roles r where r.user_id = v_p.id;
    foreach v_role in array v_roles loop
      if v_role in ('DIRECTOR', 'SYSTEM_ADMIN') and not exists (
           select 1 from public.user_roles r join public.profiles p on p.id = r.user_id
            where r.organization_id = v_org and r.role::text = v_role and r.user_id <> v_p.id
              and p.status = 'ACTIVE' and p.removed_at is null) then
        raise exception 'RM_LAST_PRIVILEGED: ต้องมี%อย่างน้อย 1 คน — ไม่สามารถลบได้',
          case v_role when 'DIRECTOR' then 'ผู้อำนวยการ' else 'ผู้ดูแลระบบ' end using errcode = 'P0001';
      end if;
    end loop;
    new.target_snapshot := jsonb_build_object('employee_code', v_p.employee_code, 'first_name', v_p.first_name, 'last_name', v_p.last_name,
                                              'email', v_p.email, 'position', v_p.position, 'status', v_p.status, 'roles', to_jsonb(v_roles));
    begin
      delete from public.user_roles where user_id = v_p.id;
      delete from public.profiles where id = v_p.id;
      delete from auth.users where id = v_p.id;
      v_mode := 'DELETED';
    exception when foreign_key_violation or insufficient_privilege then
      v_mode := 'HIDDEN';   -- มีข้อมูลอ้างถึงแล้ว (เช่น ลงเวลา/ใบลา) → ย้อนการลบ แล้วนำออกจากรายชื่อแทน
    end;
    if v_mode = 'HIDDEN' then
      update public.profiles set status = 'DISABLED', removed_at = now(), removed_by = auth.uid(), removed_reason = new.reason
       where id = v_p.id;
    end if;
    new.result_message := case v_mode
      when 'DELETED' then format('ลบรายชื่อ %s %s ออกจากระบบแล้ว', v_p.first_name, v_p.last_name)
      else format('นำ %s %s ออกจากรายชื่อแล้ว (มีประวัติในระบบ จึงเก็บประวัติไว้และปิดการใช้งานบัญชี)', v_p.first_name, v_p.last_name) end;
    perform app.audit(v_org, 'PERSON_REMOVED_BY_DIRECTOR', 'profiles', v_p.id::text,
                      new.target_snapshot || jsonb_build_object('mode', v_mode, 'reason', new.reason));

  elsif new.target_kind = 'OFFICE' then
    select * into v_o from public.office_locations where id = new.target_id and organization_id = v_org;
    if v_o.id is null then
      raise exception 'RM_NOT_FOUND: ไม่พบพิกัดสำนักงาน' using errcode = 'P0001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('pksa-office:' || v_org::text || ':' || v_o.office_code, 0));
    select * into v_o from public.office_locations where id = new.target_id for update;
    if v_o.removed_at is not null then
      raise exception 'RM_ALREADY_REMOVED: พิกัดนี้ถูกลบแล้ว' using errcode = 'P0001';
    end if;
    select (app.server_now() at time zone o.timezone)::date into v_today from public.organizations o where o.id = v_org;
    if v_o.is_confirmed and v_o.effective_from <= v_today and (v_o.effective_to is null or v_o.effective_to >= v_today)
       and not exists (
         select 1 from public.office_locations o
          where o.organization_id = v_org and o.id <> v_o.id and o.is_confirmed and o.removed_at is null
            and o.effective_from <= v_today and (o.effective_to is null or o.effective_to >= v_today)) then
      raise exception 'RM_LAST_ACTIVE_OFFICE: ต้องเหลือพิกัดสำนักงานที่ใช้งานอยู่อย่างน้อย 1 รายการ — ลบรายการนี้ไม่ได้' using errcode = 'P0001';
    end if;
    new.target_snapshot := jsonb_build_object('office_code', v_o.office_code, 'version', v_o.version, 'name', v_o.name,
      'latitude', v_o.latitude, 'longitude', v_o.longitude, 'radius_m', v_o.radius_m, 'is_confirmed', v_o.is_confirmed,
      'effective_from', v_o.effective_from, 'effective_to', v_o.effective_to);
    begin
      delete from public.office_locations where id = v_o.id;
      v_mode := 'DELETED';
    exception when foreign_key_violation then
      v_mode := 'HIDDEN';   -- มีการลงเวลาอ้างถึงพิกัดนี้แล้ว → เก็บไว้เพื่อประวัติ แต่สิ้นสุดการใช้งานและซ่อน
    end;
    if v_mode = 'HIDDEN' then
      update public.office_locations
         set removed_at = now(), removed_by = auth.uid(), removed_reason = new.reason,
             effective_to = case when effective_to is not null and effective_to < v_today then effective_to
                                 else greatest(effective_from, v_today - 1) end
       where id = v_o.id;
    end if;
    new.result_message := case v_mode
      when 'DELETED' then format('ลบพิกัด %s v%s แล้ว', v_o.office_code, v_o.version)
      else format('ลบพิกัด %s v%s ออกจากรายการแล้ว (มีการลงเวลาอ้างถึง จึงเก็บประวัติไว้และเลิกใช้ตรวจพื้นที่)', v_o.office_code, v_o.version) end;
    perform app.audit(v_org, 'OFFICE_REMOVED_BY_DIRECTOR', 'office_locations', v_o.id::text,
                      new.target_snapshot || jsonb_build_object('mode', v_mode, 'reason', new.reason));
  else
    raise exception 'RM_INVALID: ประเภทรายการไม่ถูกต้อง' using errcode = 'P0001';
  end if;

  new.result_mode := v_mode;
  return new;
end $$;
revoke all on function director_ops.before_removal() from public;

drop trigger if exists director_removals_guard on public.director_removals;
create trigger director_removals_guard before insert on public.director_removals
  for each row execute function director_ops.before_removal();

commit;

select 'ติดตั้งสำเร็จ — รันชุด 042-3 ต่อ' as "ผล",
  (select count(*) from pg_trigger where tgname in ('director_removals_guard', 'director_removals_immutable') and not tgisinternal) as "trigger_042";

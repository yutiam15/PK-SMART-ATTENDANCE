-- ฐานข้อมูลจำลองขนาดเล็กสำหรับทดสอบเครื่องมือสำรองข้อมูลบน Windows runner (ข้อมูลสมมติ)
-- เลียนแบบลักษณะสำคัญของ Supabase/PK Smart Attendance: role anon/authenticated/service_role, schema auth/app/public/backup_v100,
-- RLS + Policy, Trigger, SECURITY DEFINER + search_path, การ revoke สิทธิ์, enum, sequence/identity, FK ไป auth.users, ข้อความภาษาไทย
-- ใช้: psql -d <db> -v kind=src|tgt -f windows_fixture.sql
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users(id uuid primary key, email text, encrypted_password text, created_at timestamptz default now());
create table if not exists auth.identities(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id), provider text);
create table if not exists auth.mfa_factors(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id), status text, secret text);
create table if not exists auth.sessions(id uuid primary key, user_id uuid references auth.users(id));
-- แบบ Supabase: วัตถุที่สร้างใหม่ใน public ได้สิทธิ์อัตโนมัติแก่ anon/authenticated/service_role
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
\if :{?kind}
\else
\set kind src
\endif
select :'kind' = 'src' as is_src \gset
\if :is_src
insert into auth.users(id, email, encrypted_password) values
  ('00000000-0000-4000-a000-000000000001', 'director@demo.invalid', '$2a$10$abcdefghijklmnopqrstuu'),
  ('00000000-0000-4000-a000-000000000002', 'staff@demo.invalid', null);
insert into auth.identities(user_id, provider) select id, 'email' from auth.users;
insert into auth.mfa_factors(user_id, status, secret) values ('00000000-0000-4000-a000-000000000001', 'verified', 'SIMULATED');
insert into auth.sessions values ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-a000-000000000001');
create schema app;
create type public.app_role as enum ('EMPLOYEE', 'DIRECTOR', 'SYSTEM_ADMIN');
create table public.profiles(id uuid primary key references auth.users(id), employee_code text unique not null, full_name text not null,
  role public.app_role not null default 'EMPLOYEE', updated_at timestamptz);
create table public.audit_logs(id bigint generated always as identity primary key, action text not null, detail jsonb, at timestamptz default now());
create function app.touch() returns trigger language plpgsql security definer set search_path = '' as $f$
begin new.updated_at := now(); insert into public.audit_logs(action, detail) values ('TOUCH', jsonb_build_object('id', new.id)); return new; end $f$;
create trigger profiles_touch before update on public.profiles for each row execute function app.touch();
create function public.get_my_name() returns text language sql stable security definer set search_path = '' as $f$ select 'ทดสอบ' $f$;
alter table public.profiles enable row level security;
alter table public.audit_logs enable row level security;
alter table public.audit_logs force row level security;
create policy profiles_self on public.profiles for select to authenticated using (id = '00000000-0000-4000-a000-000000000001');
insert into public.profiles(id, employee_code, full_name, role) values
  ('00000000-0000-4000-a000-000000000001', 'DIR001', 'ผู้อำนวยการ ทดสอบ', 'DIRECTOR'),
  ('00000000-0000-4000-a000-000000000002', 'EMP001', 'เจ้าหน้าที่ "ทดสอบ" \ ขึ้นบรรทัด', 'EMPLOYEE');
update public.profiles set full_name = full_name || ' (แก้ไข)' where employee_code = 'EMP001';
revoke all on all functions in schema app, public from public, anon, authenticated;
grant execute on function public.get_my_name() to authenticated;
revoke all on public.audit_logs from anon, authenticated;
grant select on public.profiles to authenticated;
revoke insert, update, delete on public.profiles from anon, authenticated;
create schema backup_v100;
create table backup_v100.profiles as table public.profiles;
revoke all on schema backup_v100 from public;
\endif

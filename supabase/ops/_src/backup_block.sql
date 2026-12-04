do $$
declare t record; n int := 0;
begin
  if to_regnamespace('backup_v100') is not null then
    raise notice 'มีสำเนา backup_v100 อยู่แล้ว — ข้ามการสำรอง (ไม่เขียนทับสำเนาเดิม) · ดูผลตรวจแถว 00';
    return;
  end if;
  execute 'create schema backup_v100';
  for t in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
           where s.nspname = 'public' and c.relkind in ('r','p') and c.relname <> 'spatial_ref_sys' order by 1 loop
    execute format('create table backup_v100.%I as table public.%I', t.relname, t.relname);
    n := n + 1;
  end loop;
  create table backup_v100._functions as
    select n.nspname as schema, p.proname as name, pg_get_function_identity_arguments(p.oid) as args,
           pg_get_functiondef(p.oid) as definition, md5(p.prosrc) as fingerprint
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','app') and p.prokind = 'f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
  create table backup_v100._policies as select * from pg_policies where schemaname = 'public';
  create table backup_v100._grants as
    select routine_schema, routine_name, grantee, privilege_type from information_schema.role_routine_grants
    where routine_schema in ('public','app');
  create table backup_v100._meta as select now() as taken_at, n as tables_copied, version() as pg_version;
  execute 'revoke all on schema backup_v100 from public';
  execute 'revoke all on all tables in schema backup_v100 from public';
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema backup_v100 from anon, authenticated';
    execute 'revoke all on all tables in schema backup_v100 from anon, authenticated';
  end if;
end $$;

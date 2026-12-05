-- บัญชีรายการสำรองข้อมูล (manifest) — อ่านอย่างเดียว · ผลเป็น JSON 1 แถว
-- ใช้ทั้งตอนสำรอง (ภายใน snapshot เดียวกับ pg_dump) และตอนตรวจหลังกู้คืน เพื่อเทียบกันทุกหมวด
-- ข้อมูลตารางเก็บเฉพาะ "จำนวนแถว" และ "ค่า md5 ของทุกแถว" — ไม่เก็บเนื้อหาข้อมูลในไฟล์นี้
with sch(n) as (values ('public'), ('app'), ('backup_v100')),
rel as (
  select c.oid, n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.relacl, c.relowner,
         format('%I.%I', n.nspname, c.relname) as k
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in (select n from sch) and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
),
tbl as (
  select r.k, (xpath('/row/n/text()', x))[1]::text::bigint as n, (xpath('/row/h/text()', x))[1]::text as h
  from rel r, lateral query_to_xml(format(
    'select count(*) n, md5(coalesce(string_agg(t::text, E''\n'' order by t::text collate "C"), '''')) h from %s t', r.oid::regclass), false, true, '') x
  where r.relkind in ('r', 'p')
),
au as (
  select c.oid, c.relname, has_table_privilege(c.oid, 'SELECT') as can_read,
         exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'id' and not a.attisdropped) as has_id
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'auth' and c.relkind in ('r', 'p')
),
auth_t as (
  select au.relname as k, au.can_read,
         case when au.can_read then (xpath('/row/n/text()', x))[1]::text::bigint end as n,
         case when au.can_read and au.has_id then (xpath('/row/h/text()', x))[1]::text end as h
  from au left join lateral query_to_xml(case when au.can_read then format(
    'select count(*) n %s from %s t',
    case when au.has_id then ', md5(coalesce(string_agg(t.id::text, '','' order by t.id::text collate "C"), '''')) h' else '' end,
    au.oid::regclass) else 'select 1 where false' end, false, true, '') x on true
),
fn as (
  select p.oid, n.nspname, format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) as k, p.prokind, p.proacl, p.proowner,
         md5(regexp_replace(p.prosrc, E'\r\n?', E'\n', 'g')) as md5,
         concat_ws('; ', 'secdef=' || p.prosecdef, 'config=' || coalesce(array_to_string(p.proconfig, ','), ''), 'vol=' || p.provolatile::text,
           'lang=' || l.lanname, 'owner=' || pg_get_userbyid(p.proowner)) as sec
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
  where n.nspname in (select n from sch)
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
),
acl_obj as (
  select case when r.relkind = 'S' then 'SEQUENCE' else 'TABLE' end as t, r.k as o, r.relacl as acl, r.relowner as own,
         case when r.relkind = 'S' then 's' else 'r' end::"char" as d from rel r
  union all select case when f.prokind = 'p' then 'PROCEDURE' else 'FUNCTION' end, f.k, f.proacl, f.proowner, 'f'::"char" from fn f where f.prokind in ('f', 'p', 'w')
  union all select 'SCHEMA', format('%I', n.nspname), n.nspacl, n.nspowner, 'n'::"char" from pg_namespace n where n.nspname in (select n from sch)
),
acl as (
  select o.t, o.o, coalesce(jsonb_agg(jsonb_build_object('g', case a.grantee when 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,
           'p', a.privilege_type, 'o', a.is_grantable)
           order by case a.grantee when 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end, a.privilege_type) filter (where a.grantee is not null), '[]') as e
  from acl_obj o left join lateral aclexplode(coalesce(o.acl, acldefault(o.d, o.own))) a on true
  group by o.t, o.o
)
select jsonb_pretty(jsonb_build_object(
  'format', 'pksa-backup-manifest/1',
  'server_version', current_setting('server_version'),
  'database', current_database(),
  'user', current_user,
  'taken_at', to_char(clock_timestamp() at time zone 'Asia/Bangkok', 'YYYY-MM-DD"T"HH24:MI:SS"+07:00"'),
  'schemas', (select jsonb_agg(n order by n) from sch where exists (select 1 from pg_namespace where nspname = sch.n)),
  'tables', (select coalesce(jsonb_object_agg(k, jsonb_build_object('rows', n, 'md5', h)), '{}') from tbl),
  'auth', (select coalesce(jsonb_object_agg(k, jsonb_build_object('rows', n, 'id_md5', h, 'readable', can_read)), '{}') from auth_t),
  'functions', (select coalesce(jsonb_object_agg(k, jsonb_build_object('md5', md5, 'sec', sec)), '{}') from fn),
  'policies', (select coalesce(jsonb_object_agg(format('%I.%I.%s', schemaname, tablename, policyname),
      md5(concat_ws('|', permissive, roles::text, cmd, qual, with_check))), '{}') from pg_policies where schemaname in (select n from sch)),
  'rls', (select coalesce(jsonb_object_agg(k, relrowsecurity::text || '/' || relforcerowsecurity::text), '{}') from rel where relkind in ('r', 'p')),
  'triggers', (select coalesce(jsonb_object_agg(format('%s.%I', r.k, t.tgname), md5(pg_get_triggerdef(t.oid))), '{}')
      from pg_trigger t join rel r on r.oid = t.tgrelid where not t.tgisinternal),
  'constraints', (select coalesce(jsonb_object_agg(format('%I.%s', n.nspname, coalesce(c.conrelid::regclass::text, '') || ':' || c.conname),
      md5(c.contype::text || pg_get_constraintdef(c.oid))), '{}')
      from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname in (select n from sch)),
  'indexes', (select coalesce(jsonb_object_agg(format('%I.%I', n.nspname, c.relname), md5(pg_get_indexdef(c.oid))), '{}')
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('i', 'I') and n.nspname in (select n from sch)),
  'views', (select coalesce(jsonb_object_agg(k, md5(pg_get_viewdef(oid))), '{}') from rel where relkind in ('v', 'm')),
  'types', (select coalesce(jsonb_object_agg(format('%I.%I', n.nspname, t.typname),
      t.typtype::text || ':' || coalesce((select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid), '')), '{}')
      from pg_type t join pg_namespace n on n.oid = t.typnamespace
      where n.nspname in (select n from sch) and t.typtype in ('e', 'd', 'c') and (t.typtype <> 'c' or exists (select 1 from pg_class c where c.oid = t.typrelid and c.relkind = 'c'))),
  'sequences', (select coalesce(jsonb_object_agg(format('%I.%I', schemaname, sequencename), coalesce(last_value::text, 'null')), '{}')
      from pg_sequences where schemaname in (select n from sch)),
  'extensions', (select coalesce(jsonb_object_agg(e.extname, e.extversion || '@' || n.nspname), '{}') from pg_extension e join pg_namespace n on n.oid = e.extnamespace),
  'acl', (select coalesce(jsonb_agg(jsonb_build_object('t', t, 'o', o, 'e', e) order by t, o), '[]') from acl)
));

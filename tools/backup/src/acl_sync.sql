-- ปรับสิทธิ์ (GRANT/REVOKE) ของฐานข้อมูลที่กู้คืน ให้ตรงกับสำเนาทุกวัตถุ — ใช้เฉพาะฐานปลายทางของการกู้คืน
-- เหตุผล: Supabase ให้สิทธิ์อัตโนมัติ (default privileges) แก่ anon/authenticated/service_role กับวัตถุที่สร้างใหม่
--         ถ้าไม่ปรับ ฟังก์ชันที่ v1.0.1 ปิดสิทธิ์ไว้จะถูกเปิดให้ anon โดยไม่ตั้งใจ
-- ต้องตั้งค่า pksa.acl (JSON จาก manifest.acl) ก่อนรัน
do $pksa$
declare
  r record; g text; e jsonb; n_rev int := 0; n_grant int := 0;
begin
  -- 1) ถอนสิทธิ์ทุกผู้รับที่ไม่ใช่เจ้าของ ในสาม schema ของระบบ
  create temp table pksa_obj on commit drop as
    with sch(n) as (values ('public'), ('app'), ('backup_v100'))
    select case when c.relkind = 'S' then 'SEQUENCE' else 'TABLE' end as t, format('%I.%I', n.nspname, c.relname) as o,
           c.relacl as acl, c.relowner as own, case when c.relkind = 'S' then 's' else 'r' end::"char" as d
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in (select n from sch) and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and not exists (select 1 from pg_depend x where x.classid = 'pg_class'::regclass and x.objid = c.oid and x.deptype = 'e')
    union all
    select case when p.prokind = 'p' then 'PROCEDURE' else 'FUNCTION' end, format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)),
           p.proacl, p.proowner, 'f'::"char"
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in (select n from sch) and p.prokind in ('f', 'p', 'w')
      and not exists (select 1 from pg_depend x where x.classid = 'pg_proc'::regclass and x.objid = p.oid and x.deptype = 'e')
    union all
    select 'SCHEMA', format('%I', n.nspname), n.nspacl, n.nspowner, 'n'::"char" from pg_namespace n where n.nspname in (select n from sch);
  for r in select * from pksa_obj
  loop
    execute format('revoke all on %s %s from public', r.t, r.o);
    for g in select distinct quote_ident(pg_get_userbyid(a.grantee)) from aclexplode(coalesce(r.acl, acldefault(r.d, r.own))) a
             where a.grantee <> 0 and a.grantee <> r.own loop
      execute format('revoke all on %s %s from %s', r.t, r.o, g);
      n_rev := n_rev + 1;
    end loop;
  end loop;

  -- 2) ให้สิทธิ์ตามสำเนาทุกรายการ (ยกเว้นสิทธิ์ของเจ้าของวัตถุเอง ซึ่งมีอยู่แล้ว)
  for r in select x->>'t' as t, x->>'o' as o, x->'e' as e from jsonb_array_elements(current_setting('pksa.acl')::jsonb) x loop
    for e in select * from jsonb_array_elements(r.e) loop
      g := e->>'g';
      if g <> 'PUBLIC' and not exists (select 1 from pg_roles where rolname = g) then
        raise exception 'STOP: ฐานปลายทางไม่มี role "%" (ต้องเป็น Supabase Project)', g;
      end if;
      if not exists (select 1 from pksa_obj o where o.t = r.t and o.o = r.o) then
        raise exception 'STOP: ฐานปลายทางไม่มีวัตถุ % %', r.t, r.o;
      end if;
      continue when g = (select pg_get_userbyid(o.own) from pksa_obj o where o.t = r.t and o.o = r.o);
      execute format('grant %s on %s %s to %s%s', e->>'p', r.t, r.o,
                     case when g = 'PUBLIC' then 'public' else quote_ident(g) end,
                     case when (e->>'o')::boolean then ' with grant option' else '' end);
      n_grant := n_grant + 1;
    end loop;
  end loop;
  raise notice 'ACL: ถอน % รายการ · ให้สิทธิ์ตามสำเนา % รายการ', n_rev, n_grant;
end
$pksa$;

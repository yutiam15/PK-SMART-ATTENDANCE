do $$
declare
  r record; pass int; v_n bigint; v_total bigint; v_sql text; v_fk text; v_cols text; v_pk text; v_ident boolean;
  v_err text; v_round int; v_cycle uuid[] := '{}';
begin
  if to_regclass('backup_v100._meta') is null then raise exception 'STOP: ไม่พบสำเนา backup_v100'; end if;
  create temp table _restore_log(relname text, pass int, inserted bigint, error text) on commit drop;
  for v_round in 1..2 loop
    for pass in 1..6 loop
      v_total := 0;
      for r in select c.relname, c.oid as boid, to_regclass('public.' || quote_ident(c.relname)) as loid
               from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'backup_v100' and c.relkind = 'r' and c.relname not like '\_%'
                 and to_regclass('public.' || quote_ident(c.relname)) is not null
               order by c.relname loop
        -- คอลัมน์ที่มีทั้งในสำเนาและในระบบ (ยกเว้นคอลัมน์ GENERATED)
        select string_agg(quote_ident(a.attname), ',' order by a.attnum),
               bool_or(l.attidentity = 'a')
          into v_cols, v_ident
        from pg_attribute a join pg_attribute l on l.attrelid = r.loid and l.attname = a.attname and not l.attisdropped and l.attgenerated = ''
        where a.attrelid = r.boid and a.attnum > 0 and not a.attisdropped;
        select string_agg(format('l.%1$I = b.%1$I', a.attname), ' and ' order by k.ord) into v_pk
        from pg_index i cross join lateral unnest(i.indkey) with ordinality k(attnum, ord)
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
        where i.indrelid = r.loid and i.indisprimary;
        continue when v_pk is null;
        -- เงื่อนไข Foreign Key: แถวที่อ้างถึงต้องมีอยู่แล้วในระบบ (หรือค่าเป็น null)
        select string_agg(format('(%s or exists (select 1 from %s f where %s))',
                 (select string_agg(format('b.%I is null', a.attname), ' or ') from unnest(fk.conkey) ck join pg_attribute a on a.attrelid = fk.conrelid and a.attnum = ck),
                 fk.confrelid::regclass,
                 (select string_agg(format('f.%I = b.%I', fa.attname, ca.attname), ' and ')
                    from unnest(fk.conkey, fk.confkey) u(ck, fk2)
                    join pg_attribute ca on ca.attrelid = fk.conrelid and ca.attnum = u.ck
                    join pg_attribute fa on fa.attrelid = fk.confrelid and fa.attnum = u.fk2)), ' and ')
          into v_fk
        from pg_constraint fk where fk.conrelid = r.loid and fk.contype = 'f';
        v_sql := format('insert into public.%1$I (%2$s) %5$s select %6$s from backup_v100.%1$I b where not exists (select 1 from public.%1$I l where %3$s) and %4$s on conflict do nothing',
                        r.relname, v_cols, v_pk, coalesce(v_fk, 'true'),
                        case when v_ident then 'overriding system value' else '' end,
                        (select string_agg('b.' || x, ',') from unnest(string_to_array(v_cols, ',')) x));
        begin
          execute v_sql;
          get diagnostics v_n = row_count;
          if v_n > 0 then insert into _restore_log values (r.relname, pass, v_n, null); v_total := v_total + v_n; end if;
        exception when others then
          get stacked diagnostics v_err = message_text;
          insert into _restore_log values (r.relname, pass, 0, v_err);
        end;
      end loop;
      exit when v_total = 0;
    end loop;
    exit when v_round = 2;
    -- ตัดวงจร Foreign Key (attendance_events ↔ correction_requests): เพิ่มคำขอแก้ไขที่หายโดยเว้น resulting_event_id ไว้ก่อน
    -- แล้วเติมค่ากลับหลังจากรายการลงเวลาที่อ้างถึงถูกกู้แล้ว (เฉพาะแถวที่กู้ในรอบนี้เท่านั้น)
    if to_regclass('backup_v100.correction_requests') is not null then
      begin
        -- เฉพาะคอลัมน์ที่มีทั้งในสำเนาและในระบบ (คอลัมน์ใหม่ของ v1.0.1 ใช้ค่า default)
        select string_agg(quote_ident(a.attname), ',' order by a.attnum),
               string_agg(case when a.attname = 'resulting_event_id' then 'null' else 'b.' || quote_ident(a.attname) end, ',' order by a.attnum)
          into v_cols, v_sql
        from pg_attribute a join pg_attribute l on l.attrelid = 'public.correction_requests'::regclass and l.attname = a.attname and not l.attisdropped and l.attgenerated = ''
        where a.attrelid = 'backup_v100.correction_requests'::regclass and a.attnum > 0 and not a.attisdropped;
        execute format('with ins as (insert into public.correction_requests (%s) select %s from backup_v100.correction_requests b
            where not exists (select 1 from public.correction_requests l where l.id = b.id)
              and (b.target_event_id is null or exists (select 1 from public.attendance_events e where e.id = b.target_event_id))
            on conflict do nothing returning id) select coalesce(array_agg(id), %L) from ins', v_cols, v_sql, '{}')
          into v_cycle;
        if cardinality(v_cycle) > 0 then insert into _restore_log values ('correction_requests', 0, cardinality(v_cycle), null); end if;
      exception when others then
        get stacked diagnostics v_err = message_text;
        insert into _restore_log values ('correction_requests', 0, 0, v_err);
      end;
    end if;
  end loop;
  if cardinality(v_cycle) > 0 then
    update public.correction_requests c set resulting_event_id = b.resulting_event_id
    from backup_v100.correction_requests b
    where c.id = b.id and c.id = any(v_cycle) and c.resulting_event_id is null
      and exists (select 1 from public.attendance_events e where e.id = b.resulting_event_id);
  end if;
  -- ปรับลำดับเลข identity ให้เกินค่าที่กู้คืน (ป้องกันเลขชนกันในอนาคต)
  for r in select c.relname, a.attname from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and a.attidentity in ('a','d') loop
    execute format('select setval(pg_get_serial_sequence(%L, %L), greatest((select coalesce(max(%I), 0) from public.%I), (select last_value from %s)))',
                   'public.' || quote_ident(r.relname), r.attname, r.attname, r.relname, pg_get_serial_sequence('public.' || quote_ident(r.relname), r.attname));
  end loop;
  insert into public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, details)
  select null, null, 'DATA_RESTORE', 'backup_v100', null,
         jsonb_build_object('inserted', coalesce((select jsonb_object_agg(relname, n) from (select relname, sum(inserted) n from _restore_log group by relname) s), '{}'::jsonb),
                            'errors', coalesce((select jsonb_agg(distinct relname) from _restore_log where error is not null), '[]'::jsonb));
  raise notice 'กู้คืน: %', coalesce((select string_agg(relname||'='||n, ', ') from (select relname, sum(inserted) n from _restore_log group by relname) s), 'ไม่มีแถวต้องกู้');
end $$;

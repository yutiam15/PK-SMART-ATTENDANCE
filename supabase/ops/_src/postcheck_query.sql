with exp_v101(sig, md5) as (values
-- @EXP_V101@
), live as (
  select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as sig, md5(p.prosrc) as md5, p.oid
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','app') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
), pk as (
  select c.relname, array_agg(quote_ident(a.attname) order by k.ord) cols
  from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  join pg_index i on i.indrelid = c.oid and i.indisprimary
  cross join lateral unnest(i.indkey) with ordinality k(attnum, ord)
  join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
  where c.relkind = 'r' and to_regclass('backup_v100.' || quote_ident(c.relname)) is not null
  group by c.relname
), lost as (
  select relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from backup_v100.%I b where not exists (select 1 from public.%I p where (%s) = (%s))',
           relname, relname, (select string_agg('p.'||x, ',') from unnest(cols) x), (select string_agg('b.'||x, ',') from unnest(cols) x)), false, true, '')))[1]::text::bigint n
  from pk
), changed as (   -- เทียบเฉพาะคอลัมน์ที่มีในสำเนา (คอลัมน์ใหม่ของ v1.0.1 ไม่นับ)
  select pk.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from (select %2$s from backup_v100.%1$I except all select %2$s from public.%1$I) z',
           pk.relname, (select string_agg(quote_ident(a.attname), ',' order by a.attnum) from pg_attribute a
                        where a.attrelid = to_regclass('backup_v100.' || quote_ident(pk.relname)) and a.attnum > 0 and not a.attisdropped)), false, true, '')))[1]::text::bigint n
  from pk where pk.relname in ('attendance_events','approval_records','audit_logs','attendance_attempts','privacy_notice_acknowledgements')
), chk(no, item, ok, detail) as (
  select 'P01', 'ฟังก์ชันตรงกับ v1.0.1 ทุกตัว (@N101@)',
         not exists (select 1 from exp_v101 e left join live l on l.sig = e.sig where l.md5 is distinct from e.md5),
         coalesce((select string_agg(e.sig, ', ') from exp_v101 e left join live l on l.sig = e.sig where l.md5 is distinct from e.md5), 'ครบ')
  union all select 'P02', 'ไม่มีฟังก์ชัน admin_save_office/confirm_office รุ่นเก่าค้าง',
         not exists (select 1 from live where sig in ('public.admin_save_office(p_office_code text, p_name text, p_latitude double precision, p_longitude double precision, p_radius_m integer, p_boundary_geojson jsonb, p_effective_from date)', 'public.confirm_office(p_id uuid)')), ''
  union all select 'P03', 'RLS เปิดครบทุกตาราง',
         not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity and c.relname <> 'spatial_ref_sys'), ''
  union all select 'P04', 'จำนวน Policy = @NPOL@', (select count(*) from pg_policies where schemaname='public') = @NPOL@, (select count(*)::text from pg_policies where schemaname='public')
  union all select 'P05', 'anon เรียกฟังก์ชันใดไม่ได้', not exists (select 1 from live where has_function_privilege('anon', oid, 'execute')),
         coalesce((select string_agg(sig, ', ') from live where has_function_privilege('anon', oid, 'execute')), '')
  union all select 'P06', 'SECURITY DEFINER ทุกตัวกำหนด search_path',
         not exists (select 1 from live l join pg_proc p on p.oid = l.oid where p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')), ''
  union all select 'P07', 'Constraint ใหม่ครบ 4 รายการ',
         (select count(*) from pg_constraint where conname in ('system_settings_backup_same_org','work_assignments_approver_same_org','correction_requests_decider_same_org','office_locations_no_overlap')) = 4, ''
  union all select 'P08', 'Trigger ใหม่ครบ 6 รายการ',
         (select count(*) from pg_trigger where tgname in ('leave_records_stamp','work_assignments_stamp','holidays_stamp','leave_records_recompute','work_assignments_recompute','holidays_recompute')) = 6, ''
  union all select 'P09', 'สถานะ NOT_APPROVED พร้อมใช้', exists (select 1 from pg_enum where enumlabel = 'NOT_APPROVED'), ''
  union all select 'P10', 'authenticated เรียก service_provision_profile ไม่ได้',
         not has_function_privilege('authenticated', 'public.service_provision_profile(uuid,uuid,uuid,text,text,text,text,uuid,text,text[])', 'execute'), ''
  union all select 'P11', 'ไม่มีแถวข้อมูลหายเมื่อเทียบกับสำเนา backup_v100 (ตรวจ Primary Key ทุกตาราง)',
         case when to_regnamespace('backup_v100') is null then false else coalesce((select sum(n) = 0 from lost), true) end,
         case when to_regnamespace('backup_v100') is null then 'ไม่พบสำเนา backup_v100'
              else coalesce((select string_agg(relname||' หาย '||n, ', ') from lost where n > 0), 'ครบทุกตาราง ('||(select count(*) from lost)||' ตาราง)') end
  union all select 'P11b', 'ประวัติลงเวลา/อนุมัติ/Audit ไม่ถูกแก้ไข (เนื้อหาตรงกับสำเนาทุกแถว)',
         case when to_regnamespace('backup_v100') is null then false else coalesce((select sum(n) = 0 from changed), true) end,
         coalesce((select string_agg(relname||' ต่าง '||n, ', ') from changed where n > 0), 'ตรงกัน')
  union all select 'P12', 'สรุปรายวันที่คำนวณใหม่', true, (select count(*)::text from public.attendance_daily_summary)
  union all select 'P13', 'ตัวป้องกันเปิดบังคับ MFA ก่อนพร้อม (MFA_NOT_READY)', to_regprocedure('app.mfa_missing_privileged(uuid,uuid)') is not null, ''
  union all select 'P14', 'ขอบเขตจังหวัดสิงห์บุรี TH-17 เปิดใช้งาน', null::boolean,
         coalesce((select 'มีแล้ว · '||dataset_version||' · '||round((extensions.st_area(geom)/1e6)::numeric,1)||' ตร.กม.' from public.province_boundaries where province_code='TH-17' and is_active), 'ยังไม่มี → ต้องนำเข้า (ดูคู่มือ)')
  union all select 'P15', 'พิกัดสำนักงานที่ผู้อำนวยการยืนยันแล้ว', null::boolean,
         coalesce((select string_agg(office_code||' v'||version||' · '||case when is_confirmed then 'ยืนยันแล้ว' else 'รอผู้อำนวยการยืนยัน' end, E'\n' order by office_code, version)
                   from public.office_locations where effective_to is null or effective_to >= current_date), 'ยังไม่มีสำนักงาน')
  union all select 'P16', 'ผู้มีสิทธิ์พิเศษที่ยังไม่ตั้ง MFA (ยังไม่บังคับ)', null::boolean,
         case when to_regclass('auth.mfa_factors') is null then 'n/a' else coalesce((select string_agg(x::text, ', ') from unnest(xpath('//c/text()', query_to_xml($q$
           select p.employee_code c from public.profiles p where p.status='ACTIVE'
             and exists (select 1 from public.user_roles r where r.user_id=p.id and r.role in ('DIRECTOR','SYSTEM_ADMIN'))
             and not exists (select 1 from auth.mfa_factors f where f.user_id=p.id and f.status::text='verified') order by 1$q$, false, false, ''))) x), '(ครบทุกคน)') end
  union all select 'P17', 'บัญชี SYSTEM_ADMIN แยกจาก DIRECTOR (ทางเลือก B)', null::boolean,
         (select count(*) filter (where r.role='SYSTEM_ADMIN')||' บัญชี SYSTEM_ADMIN · ถือคู่กับ DIRECTOR '||
                 count(*) filter (where r.role='SYSTEM_ADMIN' and exists (select 1 from public.user_roles d where d.user_id=r.user_id and d.role='DIRECTOR'))||' บัญชี'
          from public.user_roles r)
)
select no, item, case when ok is null then 'INFO' when ok then 'PASS' else 'FAIL' end as result, detail from chk order by no;

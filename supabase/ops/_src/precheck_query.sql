with exp_v100(sig, md5) as (values
-- @EXP_V100@
), exp_v101(sig, md5) as (values
-- @EXP_V101@
), live as (
  select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as sig, md5(regexp_replace(p.prosrc, E'\r\n?', E'\n', 'g')) as md5, p.oid  -- ปรับขึ้นบรรทัดเป็น LF (ดู P01 ในชุดที่ 3)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','app') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
), fn as (
  select coalesce(l.sig, a.sig, b.sig) as sig,
         case when l.sig is null then 'MISSING'
              when a.md5 = l.md5 and b.md5 = l.md5 then 'UNCHANGED'
              when b.md5 = l.md5 then 'V1_0_1'
              when a.md5 = l.md5 then 'V1_0_0'
              when a.sig is null and b.sig is null then 'EXTRA'
              else 'DIFFERENT' end as st
  from live l full join exp_v100 a on a.sig = l.sig full join exp_v101 b on b.sig = coalesce(l.sig, a.sig)
)
select '00' as no, 'สำรองข้อมูล' as section, 'สำเนา backup_v100: ตาราง / แถว / แถวที่ไม่ตรงข้อมูลจริง (คาด 0) / เวลา' as item,
       case when to_regnamespace('backup_v100') is null then 'ไม่พบสำเนา! (ห้ามทำชุดที่ 2)'
       else (select count(*)||' ตาราง · '||sum(b)||' แถว · ไม่ตรง '||sum(d)||' · ถ่ายเมื่อ '||(select to_char(taken_at at time zone 'Asia/Bangkok','YYYY-MM-DD HH24:MI')||' น.' from backup_v100._meta)
             from (select (xpath('/row/b/text()', x))[1]::text::bigint b, (xpath('/row/d/text()', x))[1]::text::bigint d
                   from (select query_to_xml(format('select (select count(*) from backup_v100.%1$I) b, (select count(*) from (select t::text from backup_v100.%1$I t except all select u::text from public.%1$I u) z) d', c.relname), false, true, '') x
                         from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='backup_v100' and c.relkind='r' and c.relname not like '\_%'
                           and to_regclass('public.'||quote_ident(c.relname)) is not null) q) t) end as result
union all select '01', 'ฐานข้อมูล' as section, 'PostgreSQL / PostGIS' as item,
       current_setting('server_version') || ' / ' || coalesce((select extversion from pg_extension where extname='postgis'), 'ไม่มี PostGIS') as result
union all select '02', 'ฐานข้อมูล', 'btree_gist พร้อมติดตั้ง (ใช้ใน v1.0.1)',
       coalesce((select 'ติดตั้งแล้ว '||extversion from pg_extension where extname='btree_gist'),
                (select 'มีให้ติดตั้ง '||default_version from pg_available_extensions where name='btree_gist'), 'ไม่พบ')
union all select '03', 'โครงสร้าง', 'จำนวนตาราง public (คาด 17)', (select count(*)::text from pg_tables where schemaname='public' and tablename <> 'spatial_ref_sys')
union all select '04', 'โครงสร้าง', 'ตารางที่ยังไม่เปิด RLS (คาด ว่าง)',
       coalesce((select string_agg(c.relname, ', ') from pg_class c join pg_namespace n on n.oid=c.relnamespace
                 where n.nspname='public' and c.relkind='r' and not c.relrowsecurity and c.relname <> 'spatial_ref_sys'), '(ว่าง)')
union all select '05', 'โครงสร้าง', 'จำนวน RLS Policy (v1.0.0 = 34)', (select count(*)::text from pg_policies where schemaname='public')
union all select '06', 'โครงสร้าง', 'ประวัติ migration (supabase_migrations)',
       case when to_regclass('supabase_migrations.schema_migrations') is null then 'ไม่มีตารางประวัติ (นำเข้าผ่าน SQL Editor)'
            else (select string_agg(x::text, ', ') from unnest(xpath('//version/text()', query_to_xml('select version from supabase_migrations.schema_migrations order by 1', false, false, ''))) x) end
union all select '07', 'ฟังก์ชัน', 'สรุปเทียบกับ Repository (ถ้าเป็น v1.0.0 ตรง: @V100_SUMMARY@)',
       (select string_agg(st || '=' || n, ' · ' order by st) from (select st, count(*) n from fn group by st) t)
union all select '08', 'ฟังก์ชัน', 'ฟังก์ชันที่ต่างจาก Repository (DIFFERENT) / ขาด (MISSING) / มีเพิ่ม (EXTRA)',
       coalesce((select string_agg(st||': '||sig, E'\n' order by st, sig) from fn
                 where st = 'DIFFERENT' or st = 'EXTRA'
                    or (st = 'MISSING' and sig in (select sig from exp_v100))), '(ไม่มี — ตรงกับ Repository)')
union all select '09', 'ฟังก์ชัน', 'ฟังก์ชันที่ anon เรียกได้ (คาด ว่าง)',
       coalesce((select string_agg(sig, ', ') from live where has_function_privilege('anon', oid, 'execute')), '(ว่าง)')
union all select '10', 'หน่วยงาน', 'หน่วยงาน (รหัส · demo · จำนวนบุคลากร ACTIVE/ทั้งหมด)',
       coalesce((select string_agg(o.code||' · demo='||o.is_demo||' · '||
                 (select count(*) from public.profiles p where p.organization_id=o.id and p.status='ACTIVE')||'/'||
                 (select count(*) from public.profiles p where p.organization_id=o.id), E'\n') from public.organizations o), '(ไม่มี)')
union all select '11', 'บัญชี', 'DIR001 (สถานะ · สิทธิ์)',
       coalesce((select string_agg(p.status||' · '||coalesce((select string_agg(r.role::text, ',' order by r.role) from public.user_roles r where r.user_id=p.id), 'ไม่มีสิทธิ์')
                 ||' · org='||(select code from public.organizations where id=p.organization_id), E'\n') from public.profiles p where p.employee_code='DIR001'), 'ไม่พบ DIR001')
union all select '12', 'บัญชี', 'จำนวนผู้มีสิทธิ์ SYSTEM_ADMIN / DIRECTOR / HR_OFFICER',
       (select count(*) filter (where role='SYSTEM_ADMIN')||' / '||count(*) filter (where role='DIRECTOR')||' / '||count(*) filter (where role='HR_OFFICER') from public.user_roles)
union all select '13', 'บัญชี', 'บัญชี Auth ทั้งหมด / ที่ตั้ง MFA แล้ว',
       (select count(*)::text from auth.users) || ' / ' ||
       case when to_regclass('auth.mfa_factors') is null then 'n/a'
            else (select string_agg(x::text,'') from unnest(xpath('//c/text()', query_to_xml('select count(distinct user_id) c from auth.mfa_factors where status = ''verified''', false, false, ''))) x) end
union all select '14', 'สำนักงาน', 'พิกัดสำนักงาน (รหัส v# · lat,lng · รัศมี · ยืนยัน · มีผล)',
       coalesce((select string_agg(office_code||' v'||version||' · '||latitude||','||longitude||' · '||radius_m||' ม. · confirmed='||is_confirmed
                 ||' · '||effective_from||'→'||coalesce(effective_to::text,'ปัจจุบัน'), E'\n' order by office_code, version) from public.office_locations), '(ไม่มี)')
union all select '15', 'ขอบเขตจังหวัด', 'TH-17 ที่เปิดใช้งาน',
       coalesce((select dataset_version||' · '||license||' · valid='||extensions.st_isvalid(geom::extensions.geometry)
                 ||' · พื้นที่ '||round((extensions.st_area(geom)/1e6)::numeric,1)||' ตร.กม.' from public.province_boundaries where province_code='TH-17' and is_active), 'ยังไม่มี → ต้องนำเข้า')
union all select '16', 'ขอบเขตจังหวัด', 'พิกัดสำนักงานอยู่ในขอบเขต TH-17 หรือไม่',
       coalesce((select string_agg(o.office_code||' v'||o.version||': '||case when extensions.st_covers(b.geom, o.location) then 'อยู่ในจังหวัด' else 'อยู่นอกจังหวัด!' end
                 ||' (ห่างเส้นเขต '||round(extensions.st_distance(b.boundary_line, o.location)::numeric)||' ม.)', E'\n')
                 from public.office_locations o join public.province_boundaries b on b.province_code='TH-17' and b.is_active), 'ตรวจไม่ได้ (ไม่มีขอบเขตหรือสำนักงาน)')
union all select '17', 'ค่าตั้ง', 'system_settings',
       coalesce((select string_agg('org='||(select code from public.organizations where id=s.organization_id)||' · เข้า '||work_start||' · เลิก '||work_end
                 ||' · ผ่อนผัน '||grace_minutes||' นาที · ความแม่นยำ '||accuracy_threshold_m||' ม. · MFA='||require_mfa_for_privileged
                 ||' · ผู้อนุมัติสำรอง='||case when backup_approver_id is null then 'ยังไม่กำหนด' else 'กำหนดแล้ว' end
                 ||' · notice='||privacy_notice_version||' · retention='||coalesce(retention_days::text,'ยังไม่กำหนด')||'/'||retention_policy_approved, E'\n')
                 from public.system_settings s), 'ไม่มีค่าตั้ง!')
union all select '18', 'ข้อมูล', 'จำนวนรายการ (events / corrections / approvals / audit / summary)',
       (select count(*) from public.attendance_events)||' / '||(select count(*) from public.correction_requests)||' / '||
       (select count(*) from public.approval_records)||' / '||(select count(*) from public.audit_logs)||' / '||(select count(*) from public.attendance_daily_summary)
union all select '19', 'ความพร้อม v1.0.1', 'ข้อมูลที่ขัดกับ constraint ใหม่ (คาด 0 / 0 / 0)',
       (select count(*) from public.system_settings s join public.profiles p on p.id=s.backup_approver_id where p.organization_id<>s.organization_id)||' / '||
       (select count(*) from public.office_locations a join public.office_locations b on a.organization_id=b.organization_id and a.office_code=b.office_code and a.id<b.id
          where a.is_confirmed and b.is_confirmed and daterange(a.effective_from,a.effective_to,'[]') && daterange(b.effective_from,b.effective_to,'[]'))||' / '||
       (select count(*) from public.work_assignments w join public.profiles p on p.id=w.approved_by where p.organization_id<>w.organization_id)
union all select '20', 'MFA (เตรียมไว้ ยังไม่บังคับ)', 'ผู้มีสิทธิ์พิเศษที่ยังไม่ตั้ง MFA (รหัสบุคลากร)',
       case when to_regclass('auth.mfa_factors') is null then 'n/a'
       else coalesce((select string_agg(x::text, ', ') from unnest(xpath('//c/text()', query_to_xml($q$
         select p.employee_code c from public.profiles p where p.status='ACTIVE'
           and exists (select 1 from public.user_roles r where r.user_id=p.id and r.role in ('DIRECTOR','SYSTEM_ADMIN'))
           and not exists (select 1 from auth.mfa_factors f where f.user_id=p.id and f.status::text='verified') order by 1$q$, false, false, ''))) x), '(ครบทุกคน)') end
order by 1;

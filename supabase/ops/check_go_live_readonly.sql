-- =====================================================================
-- PK Smart Attendance v1.0.1 — ตรวจความพร้อมเปิดใช้งานนำร่อง (อ่านอย่างเดียว 100%)
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run → คัดลอกตารางผลทั้งหมดส่งให้ผู้ตรวจ
-- ไฟล์นี้เป็นคำสั่ง SELECT คำสั่งเดียว: ไม่สร้าง ไม่แก้ ไม่ลบข้อมูลใด ๆ · รันซ้ำได้ทุกเมื่อ
-- ผล: PASS = พร้อม · รอทำ = ยังเป็นงานของเจ้าของโครงการ (ไม่ใช่ข้อผิดพลาดของระบบ) · FAIL = ต้องแจ้งผู้ตรวจ · INFO = ข้อมูลประกอบ
-- ไม่แสดงอีเมล ชื่อ หรือข้อมูลส่วนบุคคล — แสดงเฉพาะรหัสบุคลากรของบัญชีผู้บริหาร/ผู้ดูแลระบบและจำนวน
-- =====================================================================
with
org as (select id from public.organizations order by created_at limit 1),
st as (select s.* from public.system_settings s join org on org.id = s.organization_id),
prov as (select b.* from public.province_boundaries b join st on b.province_code = st.home_province_code where b.is_active),
prov_m as (select extensions.st_area(geom) / 1e6 as km2, extensions.st_isvalid(geom::extensions.geometry) as ok, dataset_version from prov),
pts(name, lng, lat, expect_inside) as (values
  ('ศาลากลางจังหวัดสิงห์บุรี', 100.4020, 14.8936, true), ('อ.อินทร์บุรี', 100.3297, 15.0083, true),
  ('อ.ท่าช้าง', 100.4167, 14.7708, true), ('อ.พรหมบุรี', 100.4561, 14.8222, true),
  ('ตัวเมืองอ่างทอง', 100.4551, 14.5896, false), ('ตัวเมืองชัยนาท', 100.1250, 15.1860, false), ('ตัวเมืองลพบุรี', 100.6534, 14.7995, false)),
pts_r as (select p.name, p.expect_inside,
  coalesce((select extensions.st_covers(prov.geom, extensions.st_setsrid(extensions.st_makepoint(p.lng, p.lat), 4326)::extensions.geography) from prov), false) as inside from pts p),
office as (select o.* from public.office_locations o join org on org.id = o.organization_id
           where o.effective_from <= current_date and (o.effective_to is null or o.effective_to >= current_date)),
priv as (select p.employee_code, p.status, array_agg(r.role::text order by r.role::text) as roles, p.id
         from public.profiles p join public.user_roles r on r.user_id = p.id
         where r.role::text in ('DIRECTOR', 'SYSTEM_ADMIN') group by p.id, p.employee_code, p.status),
mfa as (select (xpath('//n/text()', x))[1]::text::int as n
        from (select query_to_xml(case when to_regclass('auth.mfa_factors') is null then 'select -1 as n' else
          'select count(distinct f.user_id) as n from auth.mfa_factors f join public.user_roles r on r.user_id = f.user_id
           where f.status::text = ''verified'' and r.role::text in (''DIRECTOR'', ''SYSTEM_ADMIN'')' end, false, true, '') x) q),
rls as (select count(*) filter (where not c.relrowsecurity) as off, count(*) as n
        from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p')),
anon as (select count(*) as n from information_schema.role_table_grants where grantee = 'anon' and table_schema in ('public', 'app', 'backup_v100')),
bk as (select count(*) as n, coalesce(sum(c.reltuples) filter (where c.reltuples > 0), 0)::bigint as est
       from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'backup_v100' and c.relkind = 'r'),
res(code, item, result, detail) as (
  select 'G01', 'ขอบเขตจังหวัดที่ใช้งาน (' || coalesce((select home_province_code from st), '?') || ')',
         case when (select count(*) from prov) = 1 then 'PASS' else 'FAIL' end,
         coalesce((select dataset_version from prov_m), 'ไม่พบขอบเขตที่ is_active — ต้องนำเข้า supabase/seed/10_boundary_TH-17.sql')
  union all select 'G02', 'รูปทรงขอบเขตถูกต้อง และพื้นที่สมเหตุสมผล (สิงห์บุรีราว 822 ตร.กม.)',
         case when (select ok and km2 between 780 and 900 from prov_m) then 'PASS' else 'FAIL' end,
         coalesce((select format('พื้นที่ %s ตร.กม. · valid=%s', round(km2::numeric, 1), ok) from prov_m), '–')
  union all select 'G03', 'ทดสอบพิกัดอ้างอิง: ในจังหวัด 4 จุด ต้องอยู่ใน · จังหวัดข้างเคียง 3 จุด ต้องอยู่นอก',
         case when (select bool_and(inside = expect_inside) from pts_r) then 'PASS' else 'FAIL' end,
         (select string_agg(name || case when inside = expect_inside then ' ✔' else ' ✘' end, ' · ') from pts_r)
  union all select 'G04', 'พิกัดสำนักงานที่ใช้อยู่ ได้รับการยืนยันโดยผู้อำนวยการ',
         case when not exists (select 1 from office) then 'FAIL' when bool_and(is_confirmed) then 'PASS' else 'รอทำ' end,
         coalesce(string_agg(format('%s v%s รัศมี %s ม. ยืนยัน=%s', office_code, version, radius_m, is_confirmed), ' · '), 'ไม่มีสำนักงานที่มีผลวันนี้')
         from office
  union all select 'G05', 'สำนักงานอยู่ภายในขอบเขตจังหวัด',
         case when not exists (select 1 from office) or not exists (select 1 from prov) then 'FAIL'
              when bool_and(extensions.st_covers((select geom from prov), o.location)) then 'PASS' else 'FAIL' end,
         coalesce(string_agg(o.office_code || case when extensions.st_covers((select geom from prov), o.location) then ' อยู่ในจังหวัด' else ' อยู่นอกจังหวัด!' end, ' · '), '–')
         from office o
  union all select 'G06', 'ผู้อำนวยการ (DIR001) มีบทบาท DIRECTOR และใช้งานอยู่',
         case when exists (select 1 from priv where employee_code = 'DIR001' and status::text = 'ACTIVE' and 'DIRECTOR' = any(roles)) then 'PASS' else 'FAIL' end,
         coalesce((select array_to_string(roles, ',') || ' · ' || status from priv where employee_code = 'DIR001'), 'ไม่พบ DIR001')
  union all select 'G07', 'ผู้ดูแลระบบแยกบัญชี (ADM001) มีบทบาท SYSTEM_ADMIN และใช้งานอยู่',
         case when exists (select 1 from priv where employee_code = 'ADM001' and status::text = 'ACTIVE' and 'SYSTEM_ADMIN' = any(roles)) then 'PASS' else 'FAIL' end,
         coalesce((select array_to_string(roles, ',') || ' · ' || status from priv where employee_code = 'ADM001'), 'ไม่พบ ADM001')
  union all select 'G08', 'บัญชีผู้บริหาร/ผู้ดูแลระบบที่ยืนยัน MFA แล้ว',
         case when (select n from mfa) < 0 then 'INFO' when (select n from mfa) >= (select count(*) from priv where status::text = 'ACTIVE') then 'PASS' else 'รอทำ' end,
         format('%s จาก %s บัญชี', (select n from mfa), (select count(*) from priv where status::text = 'ACTIVE'))
  union all select 'G09', 'บังคับ MFA สำหรับบัญชีสิทธิ์สูง (เปิดหลัง G08 ครบเท่านั้น)', 'INFO',
         coalesce((select case when require_mfa_for_privileged then 'เปิดบังคับแล้ว' else 'ยังไม่บังคับ' end from st), '–')
  union all select 'G10', 'RLS เปิดครบทุกตารางใน public',
         case when (select off from rls) = 0 then 'PASS' else 'FAIL' end, format('ปิด %s จาก %s ตาราง', (select off from rls), (select n from rls))
  union all select 'G11', 'anon ไม่มีสิทธิ์ตารางใน public/app/backup_v100',
         case when (select n from anon) = 0 then 'PASS' else 'FAIL' end, format('%s รายการ', (select n from anon))
  union all select 'G12', 'สำเนาภายใน backup_v100 ยังอยู่ (ห้ามลบ)',
         case when (select n from bk) > 0 then 'PASS' else 'FAIL' end, format('%s ตาราง · ประมาณ %s แถว', (select n from bk), (select est from bk))
  union all select 'G13', 'ประกาศความเป็นส่วนตัวเป็นฉบับอนุมัติ (ไม่ใช่ draft)',
         case when (select privacy_notice_version from st) ilike '%draft%' then 'รอทำ' else 'PASS' end, coalesce((select privacy_notice_version from st), '–')
  union all select 'G14', 'ระยะเวลาเก็บข้อมูลได้รับอนุมัติ',
         case when (select retention_policy_approved from st) then 'PASS' else 'รอทำ' end, coalesce((select retention_days::text || ' วัน' from st), 'ยังไม่กำหนด')
  union all select 'G15', 'เกณฑ์ความแม่นยำ GPS / อายุพิกัด', 'INFO',
         coalesce((select format('ยอมรับความคลาดเคลื่อน ≤ %s ม. · พิกัดอายุ ≤ %s วินาที', accuracy_threshold_m, max_position_age_s) from st), '–')
  union all select 'G16', 'จำนวนบุคลากร (ใช้งาน / ทั้งหมด)', 'INFO',
         (select format('%s / %s', count(*) filter (where status::text = 'ACTIVE'), count(*)) from public.profiles)
)
select code as "รหัส", item as "รายการ", result as "ผล", detail as "รายละเอียด" from res order by code;

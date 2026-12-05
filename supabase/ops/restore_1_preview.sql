-- ไฟล์นี้สร้างอัตโนมัติด้วย scripts/build-ops-sets.py — ห้ามแก้ด้วยมือ (แก้ที่ supabase/ops/_src แล้วสร้างใหม่)
-- =====================================================================
-- PK Smart Attendance — กู้ข้อมูลขั้นที่ 1: ดูตัวอย่าง (อ่านอย่างเดียว ไม่แก้ไขอะไร)
-- ใช้เมื่อ: สงสัยว่าข้อมูลหายหลังอัปเกรด/ย้อนกลับ · เปรียบเทียบตารางปัจจุบันกับสำเนา backup_v100 (ชุดที่ 1)
-- วิธีใช้: SQL Editor → New query → วางทั้งไฟล์ → Run → คัดลอกผลส่งกลับ
-- คอลัมน์: สำเนา = แถวในสำเนา · ปัจจุบัน = แถวในระบบ · หาย = แถวในสำเนาที่ไม่มี Primary Key ในระบบ (กู้ได้ด้วยขั้นที่ 2)
--          ต่าง = แถวในสำเนาที่เนื้อหาไม่ตรงกับระบบ (รวมแถวที่หาย + แถวที่ถูกแก้ภายหลัง ซึ่งอาจเป็นการแก้ปกติ)
-- =====================================================================
with t as (
  select c.relname,
         (select string_agg(quote_ident(a.attname), ',' order by a.attnum) from pg_attribute a
           where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
             and exists (select 1 from pg_attribute l where l.attrelid = to_regclass('public.' || quote_ident(c.relname)) and l.attname = a.attname and not l.attisdropped)) cols,
         (select string_agg(format('l.%1$I = b.%1$I', a.attname), ' and ' order by k.ord)
            from pg_index i cross join lateral unnest(i.indkey) with ordinality k(attnum, ord)
            join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
           where i.indrelid = to_regclass('public.' || quote_ident(c.relname)) and i.indisprimary) pkcond
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'backup_v100' and c.relkind = 'r' and c.relname not like '\_%'
    and to_regclass('public.' || quote_ident(c.relname)) is not null
), x as (
  select relname, query_to_xml(format(
    'select (select count(*) from backup_v100.%1$I) b, (select count(*) from public.%1$I) l,
            (select count(*) from backup_v100.%1$I b where not exists (select 1 from public.%1$I l where %3$s)) m,
            (select count(*) from (select %2$s from backup_v100.%1$I except all select %2$s from public.%1$I) z) d',
    relname, cols, coalesce(pkcond, 'false')), false, true, '') v
  from t
)
select relname as ตาราง,
       (xpath('/row/b/text()', v))[1]::text::bigint as สำเนา,
       (xpath('/row/l/text()', v))[1]::text::bigint as ปัจจุบัน,
       (xpath('/row/m/text()', v))[1]::text::bigint as หาย,
       (xpath('/row/d/text()', v))[1]::text::bigint as ต่าง,
       case when (xpath('/row/m/text()', v))[1]::text::bigint > 0 then 'กู้ได้ (ขั้นที่ 2)'
            when (xpath('/row/d/text()', v))[1]::text::bigint > 0 then 'มีการแก้ไขภายหลัง (ตรวจด้วยตนเอง ไม่กู้ทับ)'
            else 'ครบ' end as สถานะ
from x
union all
select '(สำเนาถ่ายเมื่อ)', null, null, null, null,
       coalesce((select to_char(taken_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') from backup_v100._meta), 'ไม่พบสำเนา backup_v100')
order by 1;

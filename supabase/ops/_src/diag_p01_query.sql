-- วิธีใช้: SQL Editor → New query → วางทั้งไฟล์ → Run → Export → Copy as CSV ส่งให้ผู้ตรวจ (ใช้ได้ทั้งก่อนและหลังแก้ไข)
-- อ่านอย่างเดียว (SELECT ล้วน) · ไม่แก้ไขข้อมูล/ฟังก์ชัน · ไม่แสดงข้อมูลบุคลากร
-- คอลัมน์ ลำดับ: 1 = ต้องตรวจทันที (เนื้อหาต่าง/ขาด/เกิน/ความปลอดภัยไม่ตรง) · 2 = ต่างเฉพาะรูปแบบข้อความ · 3 = ตรงทุกไบต์
-- คอลัมน์ ผลจำแนก:
--   ตรงทุกไบต์            = source ตรงกับ Repository ทุกตัวอักษร
--   ต่างเฉพาะขึ้นบรรทัด     = ต่างเพียง CRLF/CR กับ LF (เกิดจากการคัดลอกข้อความ) — ตรรกะเหมือนเดิม
--   ต่างเฉพาะช่องว่างท้ายบรรทัด / ต่างเฉพาะรูปแบบ Unicode / ต่างเฉพาะช่องว่าง = การจัดรูปแบบข้อความ — ต้องให้ผู้ตรวจยืนยัน
--   เนื้อหาต่าง            = ตรรกะต่างจริง → ดู บรรทัดแรกที่ต่าง และ ข้อความบรรทัดนั้น
--   ไม่พบ / ไม่อยู่ใน Repository = ฟังก์ชันขาด/เกิน
-- คอลัมน์ ความปลอดภัย: SECURITY DEFINER, search_path, เจ้าของ, volatility, ภาษา และสิทธิ์ EXECUTE ของ PUBLIC/anon/authenticated
--   ต้องเป็น "ตรง" ทุกแถว (service_role แสดงเป็นข้อมูลประกอบ เพราะ Supabase ให้สิทธิ์อัตโนมัติ)
with exp(sig, md5, md5_trail, md5_nfc, md5_nfkc, md5_ws, len, nlines, line_md5, secdef, cfg, vol, lang, owner, acl) as (values
-- @EXP_DIAG@
), live as (
  select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as sig, p.prosrc as src,
         p.prosecdef as secdef, coalesce(array_to_string(p.proconfig, ','), '') as cfg, p.provolatile::text as vol,
         l.lanname as lang, pg_get_userbyid(p.proowner) as owner,
         coalesce((select string_agg(g, ',' order by g) from (
            select case a.grantee when 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end g
            from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE') x
          where g in ('PUBLIC', 'anon', 'authenticated')), '') as acl,
         coalesce((select 'service_role' from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   where a.privilege_type = 'EXECUTE' and pg_get_userbyid(a.grantee) = 'service_role' limit 1), '') as svc
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
  where n.nspname in ('public', 'app') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
), j as (
  select coalesce(e.sig, l.sig) as fsig, e.*, l.src, l.secdef as l_secdef, l.cfg as l_cfg, l.vol as l_vol, l.lang as l_lang,
         l.owner as l_owner, l.acl as l_acl, l.svc, l.sig is not null as found, e.sig is not null as expected,
         regexp_replace(l.src, E'\r\n?', E'\n', 'g') as lf
  from exp e full join live l on l.sig = e.sig
), c as (
  select j.*,
    case when not found then 'ไม่พบ'
         when not expected then 'ไม่อยู่ใน Repository'
         when md5(src) = j.md5 then 'ตรงทุกไบต์'
         when md5(lf) = j.md5 then 'ต่างเฉพาะขึ้นบรรทัด (CRLF)'
         when md5(regexp_replace(lf, E'[ \t]+(\n|$)', E'\\1', 'g')) = j.md5_trail then 'ต่างเฉพาะช่องว่างท้ายบรรทัด'
         when md5(normalize(lf, NFC)) = j.md5_nfc or md5(normalize(lf, NFKC)) = j.md5_nfkc then 'ต่างเฉพาะรูปแบบ Unicode'
         when md5(regexp_replace(normalize(lf, NFKC), '\s+', '', 'g')) = j.md5_ws then 'ต่างเฉพาะช่องว่าง/ย่อหน้า (ตรวจข้อความในเครื่องหมายคำพูด)'
         else 'เนื้อหาต่าง' end as cls
  from j
), d as (
  select c.*,
    case when cls <> 'เนื้อหาต่าง' then null else (
      select min(k) from unnest(string_to_array(lf, E'\n')) with ordinality as t(line, k)
      where left(md5(line), 8) is distinct from (string_to_array(c.line_md5, ' '))[k]) end as diff_line,
    case when not found or not expected then '-'
              else coalesce(nullif(concat_ws(' · ',
                case when l_secdef is distinct from secdef then 'SECURITY DEFINER ' || l_secdef || '≠' || secdef end,
                case when l_cfg is distinct from cfg then 'config [' || l_cfg || ']≠[' || cfg || ']' end,
                case when l_vol is distinct from vol then 'volatility ' || l_vol || '≠' || vol end,
                case when l_lang is distinct from lang then 'ภาษา ' || l_lang || '≠' || lang end,
                case when l_owner is distinct from owner then 'เจ้าของ ' || l_owner || '≠' || owner end,
                case when l_acl is distinct from acl then 'EXECUTE [' || l_acl || ']≠[' || acl || ']' end), ''), 'ตรง') end as sec
  from c
)
select case when sec not in ('ตรง') or cls in ('เนื้อหาต่าง', 'ไม่พบ', 'ไม่อยู่ใน Repository') then '1' when cls like 'ต่างเฉพาะ%' then '2' else '3' end as ลำดับ,
       fsig as ฟังก์ชัน,
       cls as ผลจำแนก,
       md5 as hash_ที่คาด, md5(src) as hash_จริง,
       len || ' / ' || length(src) as ความยาว_คาด_จริง,
       (length(src) - length(replace(src, E'\r', ''))) as จำนวน_CR,
       case when cls = 'เนื้อหาต่าง' then diff_line::text || ' / ' || nlines else '' end as บรรทัดแรกที่ต่าง,
       case when cls = 'เนื้อหาต่าง' then left((string_to_array(lf, E'\n'))[diff_line], 160) else '' end as ข้อความบรรทัดนั้น,
       sec as ความปลอดภัย,
       svc as ข้อมูลประกอบ
from d
order by 1, 2;

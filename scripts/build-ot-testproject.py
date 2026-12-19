#!/usr/bin/env python3
"""สร้างชุด SQL ติดตั้งและตรวจรับระบบ OT บน "Supabase โครงการทดสอบ" (ไม่ใช่ Production) · คำสั่ง 037/2569

ผลลัพธ์: supabase/testproject/1_…sql ถึง 5_…sql — เจ้าของโครงการวางทีละไฟล์ใน SQL Editor ของโครงการทดสอบ
ทุกไฟล์ขึ้นต้นด้วยด่านหยุดอัตโนมัติ: พบบัญชีผู้ใช้หรือหน่วยงานที่ไม่ใช่ข้อมูลสาธิต (= อาจเป็น Production) → หยุดและย้อนกลับ
ไฟล์ 5 (ตรวจรับ) สร้างข้อมูลทดสอบชั่วคราวแล้วย้อนกลับทั้งหมดเอง แสดงผลเป็นตาราง PASS/FAIL"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MIG = ROOT / 'supabase/migrations'
OUT = ROOT / 'supabase/testproject'
DEMO = '@demo.pksa.invalid'
REF = '__TEST_PROJECT_REF__'          # เจ้าของโครงการ/CI แทนที่ด้วย Project ID ของโครงการทดสอบ (ไฟล์ 1 เท่านั้น)
PROD_REF = 'ldtzsacbkaoolyyvfyhw'       # Production (เปิดเผยอยู่แล้วใน URL หน้าเว็บ) — ห้ามติดตั้ง
HALT = ' · หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แล้วแจ้งผู้ดูแลระบบ'
MARK = 'pksa_testproject.identity'
ORG = '10000000-0000-4000-a000-000000000001'
U = {'admin': '00000000-0000-4000-a000-000000000001', 'director': '00000000-0000-4000-a000-000000000002',
     'hr': '00000000-0000-4000-a000-000000000003', 'staff1': '00000000-0000-4000-a000-000000000004',
     'staff2': '00000000-0000-4000-a000-000000000005', 'staff3': '00000000-0000-4000-a000-000000000006',
     'other': '00000000-0000-4000-a000-000000000099'}
EMAIL = {'admin': 'admin', 'director': 'director', 'hr': 'hr', 'staff1': 'staff1', 'staff2': 'staff2', 'staff3': 'staff3', 'other': 'other-org'}


def strip(sql: str) -> str:
    return '\n'.join(l for l in sql.splitlines() if l.strip() and not l.lstrip().startswith('--'))


def mig(names):
    return '\n'.join(f'-- ▼ migration {n}\n' + strip((MIG / n).read_text()) for n in names)


def guard(extra: str, marker: bool = True) -> str:
    mk = (f"""  if to_regclass('{MARK}') is null then
    raise exception 'STOP: ไม่พบเครื่องหมายยืนยันโครงการทดสอบ — ฐานข้อมูลนี้ไม่ได้ติดตั้งด้วยไฟล์ 1 (อาจเป็น Production){HALT}';
  end if;
""" if marker else '')
    return f"""do $guard$ declare v_real boolean; begin
{mk}  if exists (select 1 from auth.users where email is null or email not like '%{DEMO}') then
    raise exception 'STOP: พบบัญชีผู้ใช้ที่ไม่ใช่บัญชีสาธิต — โครงการนี้อาจเป็น Production · ไม่มีการเปลี่ยนแปลงใด{HALT}';
  end if;
  if to_regclass('public.organizations') is not null then
    execute 'select exists (select 1 from public.organizations where not is_demo)' into v_real;
    if v_real then raise exception 'STOP: พบข้อมูลหน่วยงานจริง — โครงการนี้อาจเป็น Production · ไม่มีการเปลี่ยนแปลงใด{HALT}'; end if;
  end if;
{extra}
end $guard$;"""


def header(no: int, title: str) -> str:
    return f"""-- PK Smart Attendance · ชุดติดตั้งบน Supabase โครงการทดสอบ ไฟล์ {no}/5: {title}
-- สร้างโดย scripts/build-ot-testproject.py (คำสั่ง 037/2569) · ห้ามรันกับ Production
-- มีด่านหยุดอัตโนมัติ: ถ้าพบบัญชีผู้ใช้/หน่วยงานที่ไม่ใช่ข้อมูลสาธิต จะหยุดและไม่เปลี่ยนแปลงอะไร
-- ★ ถ้าผลเป็น STOP หรือ Error: หยุดการติดตั้งทั้งหมด ห้ามรันไฟล์ถัดไป แคปหน้าจอแจ้งผู้ดูแลระบบเพื่อตรวจสอบก่อน
-- ทั้งไฟล์เป็นธุรกรรมเดียว: ผิดพลาดตรงไหน = ย้อนกลับทั้งไฟล์ · หาก Supabase ถาม "Potential issues" ให้เลือก Run and enable RLS
"""


def need(cond: str, msg: str) -> str:
    return f"  if not ({cond}) then raise exception '{msg}{HALT}'; end if;"


PARTS = [
    ('1_schema_base.sql', 'โครงสร้างหลัก v1.0.0', [
        need(f"'{REF}' ~ '^[a-z]{{20}}$'", f'STOP: ยังไม่ได้ใส่ Project ID ของโครงการทดสอบ (แทนคำว่า {REF} ในไฟล์นี้)'),
        need(f"'{REF}' <> '{PROD_REF}'", 'STOP: Project ID ที่ใส่เป็นของ Production'),
        need(f"to_regclass('{MARK}') is null", 'STOP: โครงการนี้ติดตั้งไฟล์ 1 ไปแล้ว'),
        need("to_regclass('public.organizations') is null", 'STOP: โครงการนี้มีตารางของระบบอยู่แล้ว — ไฟล์ 1 ใช้กับโครงการใหม่ที่ว่างเท่านั้น'),
    ], ['20261203000100_core_schema.sql', '20261203000200_security_rls.sql', '20261203000300_attendance_rpc.sql',
        '20261203000400_corrections_approvals.sql', '20261203000500_admin_reports_privacy.sql', '20261204000100_v1_0_1_enum.sql']),
    ('2_schema_v101_leave.sql', 'ปรับปรุงความปลอดภัย v1.0.1 และระบบลา', [
        need("to_regclass('public.organizations') is not null", 'STOP: ยังไม่ได้รันไฟล์ 1'),
        need("to_regclass('public.leave_requests') is null", 'STOP: โครงการนี้ติดตั้งไฟล์ 2 ไปแล้ว'),
    ], ['20261204000200_security_hardening_v1_0_1.sql', '20261209000100_service_role_grants.sql', '20261210000100_admin_update_email.sql',
        '20261211000100_leave_days_types.sql', '20261212000100_leave_requests.sql']),
    ('3_schema_device_kiosk_ot.sql', 'ผูกอุปกรณ์ เครื่องกลาง และระบบ OT', [
        need("to_regclass('public.leave_requests') is not null", 'STOP: ยังไม่ได้รันไฟล์ 2'),
        need("to_regnamespace('ot') is null", 'STOP: โครงการนี้ติดตั้งไฟล์ 3 ไปแล้ว'),
    ], ['20261213000100_device_binding.sql', '20261214000100_kiosk.sql', '20261220000100_overtime.sql']),
]


REF_NOTE = f"""-- ★ ก่อนรัน: ใช้ Find/Replace แทนคำว่า {REF} (กด Replace all ให้ครบทุกแห่ง) ด้วย Project ID ของโครงการทดสอบ
--   (20 ตัวอักษร จาก URL หน้า Dashboard: supabase.com/dashboard/project/<Project ID>) · ใส่ของ Production = หยุดเอง
"""
MARKER_SQL = f"""-- เครื่องหมายยืนยันตัวตนโครงการทดสอบ: สร้างได้เฉพาะในโครงการว่าง · ไฟล์ 2–5 และ CI ต้องพบเครื่องหมายนี้ (Production ไม่มี)
create schema pksa_testproject;
revoke all on schema pksa_testproject from public;
create table {MARK} (
  project_ref text primary key check (project_ref ~ '^[a-z]{{20}}$' and project_ref <> '{PROD_REF}'),
  nonce uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now());
revoke all on {MARK} from public;
insert into {MARK}(project_ref) values ('{REF}');
"""


def ok_line(no: int) -> str:
    nxt = 'แล้วจึงรันไฟล์ ' + str(no + 1) if no < 4 else 'แล้วจึงรันไฟล์ 5 (ตรวจรับ)'
    return (f"select 'OK: ไฟล์ {no} เสร็จ · โครงการทดสอบ ' || project_ref || ' — ตรวจว่าตรงกับ Project ID ในหน้า Dashboard {nxt}' as result from {MARK};")


def demo_data() -> str:
    users = ',\n'.join(f" ('{U[k]}', '{EMAIL[k]}{DEMO}')" for k in U)
    seed = '\n'.join(strip((ROOT / 'supabase/seed' / n).read_text()) for n in ('00_demo_org.sql', '10_boundary_TH-17.sql'))
    g = guard('\n'.join([need("to_regnamespace('ot') is not null", 'STOP: ยังไม่ได้รันไฟล์ 3'),
                         need('not exists (select 1 from public.organizations)', 'STOP: โครงการนี้ติดตั้งไฟล์ 4 ไปแล้ว')]))
    return f"""{header(4, 'บัญชีและข้อมูลสาธิต (สมมติทั้งหมด)')}-- บัญชีสาธิตไม่มีรหัสผ่าน จึงเข้าสู่ระบบไม่ได้ (ใช้สำหรับตรวจรับฐานข้อมูลเท่านั้น)
begin;
{g}
insert into auth.users(id, email) values
{users}
on conflict do nothing;
{seed}
{ok_line(4)}
commit;
"""


# ---------------------------------------------------------------- ตรวจรับ (ไฟล์ 5)
def claims(user: str) -> str:
    return json.dumps({'sub': U[user], 'role': 'authenticated', 'aal': 'aal2'})


def as_user(user: str) -> str:
    return f"""    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', '{claims(user)}', true);"""


RESET = "    perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);"
STEPS: list[str] = []
NUM = [0]


def ok(item: str, user: str | None, body: str, detail: str = "'ผ่าน'"):
    NUM[0] += 1
    STEPS.append(f"""  -- {NUM[0]}. {item}
  begin
{as_user(user) if user else ''}
{body}
{RESET}
    v_out := v_out || jsonb_build_object('no', {NUM[0]}, 'item', $i${item}$i$, 'result', 'PASS', 'detail', {detail});
  exception when others then
    v_out := v_out || jsonb_build_object('no', {NUM[0]}, 'item', $i${item}$i$, 'result', 'FAIL', 'detail', sqlerrm);
  end;""")


def err(item: str, user: str | None, body: str, pattern: str):
    NUM[0] += 1
    STEPS.append(f"""  -- {NUM[0]}. {item} (ต้องถูกปฏิเสธ)
  begin
{as_user(user) if user else ''}
{body}
{RESET}
    v_out := v_out || jsonb_build_object('no', {NUM[0]}, 'item', $i${item}$i$, 'result', 'FAIL', 'detail', 'ไม่ถูกปฏิเสธ');
  exception when others then
    v_out := v_out || jsonb_build_object('no', {NUM[0]}, 'item', $i${item}$i$,
      'result', case when sqlerrm ~ $p${pattern}$p$ then 'PASS' else 'FAIL' end, 'detail', 'ถูกปฏิเสธ: ' || left(sqlerrm, 160));
  end;""")


def punch(slot: str, typ: str = 'START', detail: str = 'null', extra_cols: str = '', extra_vals: str = '', into: str = 'v_e') -> str:
    return f"""    insert into public.ot_events(organization_id, slot_id, event_type, latitude, longitude, accuracy_meters, position_timestamp,
      client_reported_time, work_detail, idempotency_key{extra_cols})
    values ('{ORG}', {slot}, '{typ}', 14.9213, 100.3529, 20, clock_timestamp() - interval '5 seconds', clock_timestamp(), {detail},
      gen_random_uuid()::text{extra_vals}) returning * into {into};"""


def assert_(cond: str, msg: str) -> str:
    return f"    if not ({cond}) then raise exception 'ASSERT: {msg}'; end if;"


def review(slot: str, user: str, decision: str, note: str = 'null') -> str:
    return f"""    insert into public.ot_reviews(organization_id, slot_id, user_id, decision, note)
    values ('{ORG}', {slot}, '{U[user]}', '{decision}', {note}) returning * into v_r;"""


OT_TABLES = "('ot_settings','ot_orders','ot_slots','ot_members','ot_events','ot_reviews')"
DETAIL = "'ตรวจทานร่างรายงาน (ข้อมูลทดสอบ)'"

ok('โครงสร้าง: 6 ตาราง OT เปิด RLS · ระบบปิดเป็นค่าเริ่มต้น · ผู้ใช้แก้/ลบรายการลงเวลาและการรับรองไม่ได้ · anon เข้าไม่ได้', None, f"""
    select count(*) into v_n from pg_class c join pg_namespace s on s.oid = c.relnamespace
     where s.nspname = 'public' and c.relname in {OT_TABLES} and c.relrowsecurity;
{assert_('v_n = 6', 'RLS ไม่ครบ 6 ตาราง')}
{assert_("(select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where d.adrelid = 'public.ot_settings'::regclass and a.attname = 'enabled') = 'false'", 'ค่าเริ่มต้นไม่ใช่ปิด')}
{assert_("not has_table_privilege('authenticated','public.ot_events','update') and not has_table_privilege('authenticated','public.ot_events','delete')", 'ot_events แก้/ลบได้')}
{assert_("not has_table_privilege('authenticated','public.ot_reviews','update') and not has_table_privilege('authenticated','public.ot_reviews','delete')", 'ot_reviews แก้/ลบได้')}
{assert_("not has_table_privilege('anon','public.ot_events','select') and not has_table_privilege('anon','public.ot_records','select')", 'anon อ่านได้')}""")
ok('เตรียม: ตั้งระบบเป็นปิดชั่วคราว (ย้อนกลับเมื่อจบ) · ผู้ทดสอบยอมรับนโยบายความเป็นส่วนตัว', None, f"    delete from public.ot_settings where organization_id = '{ORG}';\n" + '\n'.join(
    f"{as_user(u)}\n    perform public.acknowledge_privacy_notice('1.0.0-draft');\n{RESET}" for u in ('staff1', 'staff2', 'director')))
err('บุคลากรทั่วไปสร้างคำสั่ง OT', 'staff1', f"    insert into public.ot_orders(organization_id, title) values ('{ORG}', 'สร้างเอง');", 'row-level security')
err('ผอ. ปลอมชื่อผู้อนุมัติ', 'director', f"    insert into public.ot_orders(organization_id, title, approved_by) values ('{ORG}', 'ปลอม', '{U['staff1']}');", 'permission denied')
ok('ผอ. สร้างคำสั่ง + ช่วงเวลา + รายชื่อ · ผู้อนุมัติประทับจากเซิร์ฟเวอร์', 'director', f"""
    insert into public.ot_orders(organization_id, title, order_ref) values ('{ORG}', 'ตรวจรับระบบ OT (ทดสอบ)', 'ทดสอบ 1/2569') returning * into v_o;
{assert_(f"v_o.approved_by = '{U['director']}' and v_o.status = 'ACTIVE'", 'ไม่ได้ประทับผู้อนุมัติ')}
    insert into public.ot_slots(organization_id, order_id, start_at, end_at)
    values ('{ORG}', v_o.id, clock_timestamp() - interval '10 minutes', clock_timestamp() + interval '2 hours') returning id into v_slot;
    insert into public.ot_members(organization_id, order_id, user_id) values ('{ORG}', v_o.id, '{U['staff1']}'), ('{ORG}', v_o.id, '{U['director']}');""",
   "'คำสั่ง ' || v_o.order_ref")
err('ลงเวลาขณะระบบยังปิด', 'staff1', punch('v_slot'), 'OT_DISABLED')
ok('ผอ. เปิดใช้ระบบ OT', 'director', f"    insert into public.ot_settings(organization_id, enabled) values ('{ORG}', true);")
err('ผู้ไม่มีรายชื่อในคำสั่งลงเวลา', 'staff2', punch('v_slot'), 'OT_NOT_APPROVED')
err('ปลอมผู้ลงเวลา (ส่ง user_id ของคนอื่น)', 'staff1', punch('v_slot', extra_cols=', user_id', extra_vals=f", '{U['staff2']}'"), 'permission denied')
err('ปลอมเวลาเซิร์ฟเวอร์', 'staff1', punch('v_slot', extra_cols=', server_timestamp', extra_vals=", '2026-01-01T08:00:00Z'"), 'permission denied')
err('พิกัดความแม่นยำต่ำ (500 ม.)', 'staff1', punch('v_slot').replace(', 20, clock', ', 500, clock'), 'ACCURACY_TOO_LOW')
ok('บุคลากรเริ่มปฏิบัติงาน OT · เวลาและผู้ลงเวลามาจากเซิร์ฟเวอร์ · ตรวจพิกัด', 'staff1', f"""{punch('v_slot')}
{assert_(f"v_e.user_id = '{U['staff1']}'", 'ผู้ลงเวลาไม่ถูกต้อง')}
{assert_("abs(extract(epoch from v_e.server_timestamp - clock_timestamp())) < 60", 'เวลาเซิร์ฟเวอร์ไม่ถูกต้อง')}
{assert_("v_e.location_status = 'OFFICE'", 'สถานะพิกัดไม่ใช่ OFFICE')}""", "'พิกัด ' || v_e.location_status")
err('ลงเวลาเริ่มซ้ำในช่วงเดียวกัน', 'staff1', punch('v_slot'), 'duplicate key')
err('สิ้นสุดโดยรายละเอียดงานสั้นเกินไป', 'staff1', punch('v_slot', 'END', "'สั้น'"), 'ot_events_detail_check')
ok('บุคลากรสิ้นสุดการปฏิบัติงานพร้อมรายละเอียดงาน', 'staff1', punch('v_slot', 'END', DETAIL))
err('บุคลากรแก้ไขรายการลงเวลา', 'staff1', "    update public.ot_events set work_detail = 'แก้ไขย้อนหลัง' where slot_id = v_slot;", 'permission denied')
err('ผู้ดูแลฐานข้อมูลลบรายการลงเวลา', None, '    delete from public.ot_events where slot_id = v_slot;', 'IMMUTABLE_RECORD')
ok('ผอ. ลงเวลา OT ของตนเอง (เริ่ม–สิ้นสุด)', 'director', punch('v_slot') + '\n' + punch('v_slot', 'END', DETAIL))
err('ผอ. รับรองรายการของตนเอง', 'director', review('v_slot', 'director', 'CERTIFIED'), 'row-level security')
err('บุคลากรทั่วไปรับรองรายการของผู้อื่น', 'staff2', review('v_slot', 'staff1', 'CERTIFIED'), 'row-level security')
err('ไม่รับรองโดยไม่ระบุเหตุผล', 'director', review('v_slot', 'staff1', 'REJECTED'), 'ot_reviews_reject_note')
ok('ผอ. รับรองรายการของบุคลากร · ผู้รับรองประทับจากเซิร์ฟเวอร์', 'director', review('v_slot', 'staff1', 'CERTIFIED') + '\n' +
   assert_(f"v_r.reviewed_by = '{U['director']}'", 'ผู้รับรองไม่ถูกต้อง'))
ok('ผู้ได้รับมอบหมาย (HR สมมติ) รับรองรายการของ ผอ.', 'hr', review('v_slot', 'director', 'CERTIFIED'))
ok('ผลรวม: เจ้าของรายการเห็นสถานะรับรองแล้ว · บุคลากรอื่นมองไม่เห็นรายการของผู้อื่น', 'staff1', f"""
    select * into v_rec from public.ot_records where slot_id = v_slot and user_id = '{U['staff1']}';
{assert_("v_rec.status = 'CERTIFIED' and v_rec.actual_minutes is not null", 'สถานะไม่ใช่ CERTIFIED')}
{RESET}
{as_user('staff2')}
    select count(*) into v_n from public.ot_records where user_id = '{U['staff1']}';
{assert_('v_n = 0', 'บุคลากรอื่นเห็นรายการ')}""", "'สถานะ ' || v_rec.status")
ok('Audit Log: บันทึกคำสั่ง/การลงเวลา/การรับรอง โดยไม่เก็บพิกัด', None, f"""
    select count(distinct entity_type) into v_n from public.audit_logs where entity_type in ('ot_orders','ot_events','ot_reviews','ot_settings');
{assert_('v_n = 4', 'Audit ไม่ครบ')}
{assert_("not exists (select 1 from public.audit_logs where entity_type = 'ot_events' and (details::text ~ 'latitude|longitude'))", 'Audit เก็บพิกัด')}""")
ok('คำนวณวันทำการ: อนุมัติ 15:00–20:00 ลงเวลา 15:10–20:30 → จริง 320 · ในช่วง 290 · ทับเวลาราชการ 80 · นอกเวลา 210 นาที', None, f"""
    select array_agg(format('%s/%s/%s/%s/%s', day_kind, actual_minutes, within_minutes, official_minutes, candidate_minutes) order by day) into v_txt
      from ot.day_pieces('{ORG}', '2026-12-16 15:00+07', '2026-12-16 20:00+07', '2026-12-16 15:10+07', '2026-12-16 20:30+07');
{assert_("v_txt = array['WORKDAY/320/290/80/210']", 'ผลคำนวณไม่ตรง')}""", "array_to_string(v_txt, ', ')")
ok('คำนวณข้ามวัน: ศุกร์ 22:00 → เสาร์ 02:00 แยกวันทำการ 120 และวันหยุด 120 นาที', None, f"""
    select array_agg(format('%s/%s/%s/%s/%s', day_kind, actual_minutes, within_minutes, official_minutes, candidate_minutes) order by day) into v_txt
      from ot.day_pieces('{ORG}', '2026-12-18 22:00+07', '2026-12-19 02:00+07', '2026-12-18 22:00+07', '2026-12-19 02:00+07');
{assert_("v_txt = array['WORKDAY/120/120/0/120', 'HOLIDAY/120/120/0/120']", 'ผลคำนวณไม่ตรง')}""", "array_to_string(v_txt, ', ')")
ok('ผอ. กำหนดวันสิ้นสุดการเปิดใช้ (เมื่อวาน) และเพิ่มช่วงเวลาใหม่', 'director', f"""
    insert into public.ot_slots(organization_id, order_id, start_at, end_at)
    values ('{ORG}', v_o.id, clock_timestamp() - interval '5 minutes', clock_timestamp() + interval '1 hour') returning id into v_slot2;
    insert into public.ot_settings(organization_id, enabled, active_until) values ('{ORG}', true, current_date - 1)
    on conflict (organization_id) do update set active_until = excluded.active_until;""")
err('ลงเวลาหลังวันสิ้นสุดการเปิดใช้', 'staff1', punch('v_slot2'), 'OT_DISABLED')
ok('ประวัติเดิมยังอยู่หลังสิ้นสุดการเปิดใช้', 'staff1', f"""
    select count(*) into v_n from public.ot_records where user_id = '{U['staff1']}' and slot_id = v_slot and status = 'CERTIFIED';
{assert_('v_n = 1', 'ประวัติหาย')}""")
ok('การลงเวลาราชการปกติไม่ได้รับผลกระทบ (ไม่มีแถวใหม่ใน attendance_events)', None,
   assert_('(select count(*) from public.attendance_events) = v_att', 'attendance_events เปลี่ยน'))


def acceptance() -> str:
    g = guard(need(f"exists (select 1 from public.organizations where id = '{ORG}' and is_demo)", 'STOP: ยังไม่ได้รันไฟล์ 4'))
    steps = '\n'.join(STEPS)
    return f"""{header(5, 'ตรวจรับระบบ OT (ทดสอบแล้วย้อนกลับเอง)')}-- สร้างข้อมูลทดสอบชั่วคราว (ข้อมูลสมมติ) ตรวจ {NUM[0]} ข้อ แล้วย้อนกลับทั้งหมด · รันซ้ำได้ไม่จำกัด
-- ผลลัพธ์: ตาราง no / item / result / detail — ส่งภาพหน้าจอตารางนี้เป็นหลักฐานตรวจรับได้ (ไม่มีข้อมูลส่วนบุคคล)
{g}
create or replace function pg_temp.ot_acceptance() returns table(no int, item text, result text, detail text)
language plpgsql as $f$
declare
  v_out jsonb := '[]'; v_o public.ot_orders; v_e public.ot_events; v_r public.ot_reviews; v_rec record;
  v_slot uuid; v_slot2 uuid; v_n bigint; v_txt text[]; v_att bigint; v_before bigint;
begin
  select count(*) into v_att from public.attendance_events;
  select count(*) into v_before from public.ot_orders;
  v_out := v_out || jsonb_build_object('no', 0, 'item', 'ยืนยันตัวตนโครงการทดสอบ (เครื่องหมายที่ไฟล์ 1 สร้างในโครงการว่าง)', 'result', 'PASS',
    'detail', (select 'Project ID ' || project_ref || ' · สร้างเมื่อ ' || to_char(created_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI') from {MARK}));
  begin
{steps}
    raise exception 'OT_ACCEPTANCE_ROLLBACK';
  exception when others then
    if sqlerrm <> 'OT_ACCEPTANCE_ROLLBACK' then
      v_out := v_out || jsonb_build_object('no', 98, 'item', 'ข้อผิดพลาดที่ไม่คาดคิด', 'result', 'FAIL', 'detail', sqlerrm);
    end if;
  end;
  perform set_config('role', 'none', true);
  v_out := v_out || jsonb_build_object('no', 99, 'item', 'ย้อนกลับข้อมูลทดสอบทั้งหมด',
    'result', case when (select count(*) from public.ot_orders) = v_before then 'PASS' else 'FAIL' end,
    'detail', 'คำสั่ง OT ในฐานข้อมูล ' || (select count(*) from public.ot_orders) || ' รายการ (เท่าก่อนตรวจ)');
  return query select (x->>'no')::int, x->>'item', x->>'result', x->>'detail' from jsonb_array_elements(v_out) x
    union all
    select 100, 'สรุป', case when bool_and(x->>'result' = 'PASS') then 'PASS' else 'FAIL' end,
      'ผ่าน ' || count(*) filter (where x->>'result' = 'PASS') || '/' || count(*) || ' ข้อ' from jsonb_array_elements(v_out) x
    order by 1;
end $f$;
select * from pg_temp.ot_acceptance();
"""


CI_USERS = ('director', 'hr', 'staff1', 'staff2')


def ci_login() -> str:
    emails = ', '.join(f"'{EMAIL[k]}{DEMO}'" for k in CI_USERS)
    return f"""-- CI เท่านั้น (.github/workflows/ot-testproject.yml): ตั้งรหัสผ่านชั่วคราวให้บัญชีสาธิต 4 บัญชี เพื่อทดสอบ E2E ผ่านหน้าเว็บ
-- รหัสผ่านสุ่มใหม่ทุกครั้งใน CI (ไม่บันทึกที่ใด) · หลังทดสอบ ci_demo_logout.sql ล้างรหัสผ่านทิ้ง
-- ใช้: psql -v demo_pw=... -f ci_demo_login.sql
begin;
{guard(need(f"exists (select 1 from public.organizations where id = '{ORG}' and is_demo)", 'STOP: ยังไม่ได้รันไฟล์ 4'))}
-- ห้ามแสดงค่ารหัสผ่าน: คืน 0 แถว
select 1 where set_config('pksa.demo_pw', :'demo_pw', true) is null;
do $l$
declare pw text := current_setting('pksa.demo_pw');
begin
  if length(pw) < 20 then raise exception 'STOP: รหัสผ่านชั่วคราวสั้นเกินไป'; end if;
  update auth.users set encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf')),
    email_confirmed_at = coalesce(email_confirmed_at, now()), aud = 'authenticated', role = 'authenticated',
    instance_id = '00000000-0000-0000-0000-000000000000', raw_app_meta_data = '{{"provider":"email","providers":["email"]}}',
    raw_user_meta_data = coalesce(raw_user_meta_data, '{{}}'), confirmation_token = coalesce(confirmation_token, ''),
    recovery_token = coalesce(recovery_token, ''), email_change_token_new = coalesce(email_change_token_new, ''),
    email_change = coalesce(email_change, ''), created_at = coalesce(created_at, now()), updated_at = now()
   where email in ({emails});
  insert into auth.identities(provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
    from auth.users u where u.email in ({emails})
     and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email');
end $l$;
select 'OK: ตั้งรหัสผ่านชั่วคราว ' || count(*) || ' บัญชี' as result from auth.users where email in ({emails}) and encrypted_password <> '';
commit;
"""


def ci_logout() -> str:
    return f"""-- CI เท่านั้น: ล้างบัญชีสาธิตหลังทดสอบ E2E แล้ว "ตรวจผล" — ไม่สะอาด = FAIL (exit ≠ 0)
-- ล้าง: รหัสผ่าน · session และ refresh token ที่ค้าง (ใช้ต่อไม่ได้) · identity ที่ CI สร้าง → บัญชีกลับเป็นเข้าสู่ระบบไม่ได้
begin;
{guard('')}
do $c$
declare v_ids uuid[]; v_pw int; v_left int := 0; t text;
begin
  select array_agg(id) into v_ids from auth.users where email like '%{DEMO}';
  update auth.users set encrypted_password = '', updated_at = now() where id = any(v_ids) and coalesce(encrypted_password, '') <> '';
  foreach t in array array['auth.refresh_tokens', 'auth.sessions', 'auth.identities'] loop
    if to_regclass(t) is not null then
      execute format('delete from %s where user_id%s = any($1)', t, case when t = 'auth.refresh_tokens' then '::uuid' else '' end) using v_ids;
    end if;
  end loop;
  -- ตรวจผล (อ่านจริงหลังล้าง)
  select count(*) into v_pw from auth.users where id = any(v_ids) and coalesce(encrypted_password, '') <> '';
  foreach t in array array['auth.refresh_tokens', 'auth.sessions', 'auth.identities'] loop
    if to_regclass(t) is not null then
      execute format('select %s + count(*)::int from %s where user_id%s = any($1)', v_left, t, case when t = 'auth.refresh_tokens' then '::uuid' else '' end) into v_left using v_ids;
    end if;
  end loop;
  if v_pw > 0 or v_left > 0 then
    raise exception 'CLEANUP_FAIL: ยังเหลือรหัสผ่าน % บัญชี และ session/token/identity % รายการ — ถือว่าไม่ผ่าน', v_pw, v_left;
  end if;
  perform set_config('pksa.cleanup', 'บัญชีสาธิต ' || coalesce(array_length(v_ids, 1), 0) || ' บัญชี: รหัสผ่านว่าง 0 ค้าง · session/token/identity 0 ค้าง', true);
end $c$;
select 'CLEANUP_OK: ' || current_setting('pksa.cleanup') as result;
commit;
"""


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, title, checks, names in PARTS:
        no = int(name[0])
        first = no == 1
        (OUT / name).write_text(f"""{header(no, title)}{REF_NOTE if first else ''}begin;
{guard(chr(10).join(checks), marker=not first)}
{MARKER_SQL if first else ''}{mig(names)}
{ok_line(no)}
commit;
""")
    (OUT / '4_demo_data.sql').write_text(demo_data())
    (OUT / '5_ot_acceptance.sql').write_text(acceptance())
    (OUT / 'ci_demo_login.sql').write_text(ci_login())
    (OUT / 'ci_demo_logout.sql').write_text(ci_logout())
    for f in sorted(OUT.glob('*.sql')):
        print(f'{f.relative_to(ROOT)}  {f.stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()

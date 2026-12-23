// VIP Executive Pilot: หลักฐานระดับฐานข้อมูลจริง (migration ของระบบ + RLS) ว่าผู้อำนวยการ "หน่วยงานอื่น" และผู้ไม่ได้เข้าสู่ระบบ
// อ่าน/แก้/ลบข้อมูลของหน่วยงานต้นทางไม่ได้ (ยิงตรงแบบ PostgREST) และผู้อำนวยการยกระดับสิทธิ์ตนเองไม่ได้
// ใช้ข้อมูลสมมติของชุดทดสอบ (หน่วยงานสาธิต 2 แห่ง) — ไม่แก้ฐานข้อมูล Production · ไม่เพิ่ม/แก้ฟังก์ชันใด
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { U, ack, asUser, attend, createDb, installTestClock, pool } from './db';

// PKSA_PG17=1: ฐานข้อมูลเตรียมโดย scripts/pg17-vip-isolation.sh บน Supabase Postgres 17 (ไม่สร้างใหม่)
const PG17 = process.env.PKSA_PG17 === '1';
const DBNAME = PG17 ? 'postgres' : 'pksa_it_vip';
const ORG1 = '10000000-0000-4000-a000-000000000001';
const ORG2 = '10000000-0000-4000-a000-000000000002';
const ORG1_USERS = [U.admin, U.director, U.hr, U.staff1, U.staff2, U.staff3];
const NOW = '2026-12-21T03:00:00Z';
let db: pg.Pool;
let rels: { name: string; kind: string; rls: boolean; invoker: boolean }[] = [];
let snapBefore = '';
const ids: Record<string, string> = {};

/** ลายนิ้วมือข้อมูลของหน่วยงานต้นทางทุกตาราง (อ่านด้วยสิทธิ์ผู้ดูแลฐานข้อมูล) — ใช้ยืนยันว่าการโจมตีไม่เปลี่ยนข้อมูล */
async function snapshot(): Promise<string> {
  const out: string[] = [];
  for (const r of rels.filter((x) => x.kind === 'r')) {
    const cols = (await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name=$1`, [r.name])).rows.map((x) => x.column_name);
    const where = cols.includes('organization_id') ? `where t.organization_id = '${ORG1}'` : cols.includes('user_id') ? `where t.user_id = any('{${ORG1_USERS.join(',')}}'::uuid[])` : r.name === 'organizations' ? `where t.id = '${ORG1}'` : '';
    const { rows } = await db.query(`select count(*)::int n, coalesce(md5(string_agg(to_jsonb(t)::text, '|' order by to_jsonb(t)::text)), '-') h from public.${r.name} t ${where}`);
    out.push(`${r.name}:${rows[0].n}:${rows[0].h}`);
  }
  return out.join('\n');
}
/** แถวที่ผู้ใช้มองเห็นซึ่งเป็นของหน่วยงานต้นทาง (คาดว่า 0) — permission denied นับเป็น "ป้องกันได้" */
async function leaked(user: string | null, rel: string): Promise<number | 'DENIED'> {
  try {
    const rows = await asUser(db, user, `select to_jsonb(t) j from public.${rel} t`, [], { now: NOW });
    return rows.filter(({ j }) => j.organization_id === ORG1 || ORG1_USERS.includes(j.user_id) || (rel === 'organizations' && j.id === ORG1) || (rel === 'profiles' && ORG1_USERS.includes(j.id))).length;
  } catch (e) {
    if (/permission denied|row-level security/i.test(String(e))) return 'DENIED';
    throw e;
  }
}
const tryRun = async (user: string, sql: string, params: unknown[] = []) => {
  try { const r = await asUser(db, user, sql, params, { now: NOW }); return { ok: true as const, rows: r }; }
  catch (e) { return { ok: false as const, err: String(e) }; }
};

beforeAll(async () => {
  if (!PG17) createDb(DBNAME);
  db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.director, U.staff1, U.staff2, U.other]) await ack(db, u);
  // สร้างข้อมูลในหน่วยงานต้นทางให้ครบประเภท: ลงเวลา (ในสำนักงาน/นอกพื้นที่) · คำขอแก้ไข · ใบลา · วันลา · Audit Log
  const ev = await attend(db, U.staff1, NOW);
  expect(ev.ok).toBe(true); ids.event = ev.event.id;
  const far = await attend(db, U.staff2, NOW, { lat: 13.7563, lng: 100.5018, workType: 'OFFSITE', reason: 'ประชุมภายนอก (สมมติ)' });
  ids.pendingEvent = far.event?.id;
  const [c] = await asUser(db, U.staff1, `select public.submit_correction_request('2026-12-21'::date,'FORGOT_CHECK_OUT','CHECK_OUT','2026-12-21T09:40:00Z'::timestamptz,'OFFICE',null,'ลืมลงเวลาออก (สมมติ)',null,null::uuid) as r`, [], { now: '2026-12-21T12:00:00Z' });
  ids.correction = c.r.id ?? (await db.query(`select id from public.correction_requests where user_id=$1 order by submitted_at desc limit 1`, [U.staff1])).rows[0]?.id;
  await asUser(db, U.staff2, `insert into public.leave_requests(organization_id, leave_type, start_date, end_date, days, reason) values ($1,'PERSONAL','2026-12-28','2026-12-28',1,'ธุระ (สมมติ)')`, [ORG1]);
  ids.leaveReq = (await db.query(`select id from public.leave_requests where user_id=$1`, [U.staff2])).rows[0].id;
  await db.query(`insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date,days,source) values ($1,$2,'SICK','2026-12-15','2026-12-15',1,'MANUAL')`, [ORG1, U.staff3]);
  rels = (await db.query(`select c.relname name, c.relkind kind, c.relrowsecurity rls, coalesce('security_invoker=true' = any(c.reloptions) or 'security_invoker=on' = any(c.reloptions), false) invoker
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v','p') order by 1`)).rows;
  snapBefore = await snapshot();
  expect(snapBefore).toMatch(/attendance_events:[1-9]/);
});
afterAll(async () => { await db?.end(); });

describe('โครงสร้าง: ทุกตารางเปิด RLS · View ใช้สิทธิ์ผู้เรียก · anon ไม่มีสิทธิ์เรียกฟังก์ชัน', () => {
  it('ตาราง public ทุกตารางเปิด RLS และ View ทุกตัวเป็น security_invoker', () => {
    expect(rels.length).toBeGreaterThan(30);
    expect(rels.filter((r) => r.kind !== 'v' && !r.rls).map((r) => r.name)).toEqual([]);
    expect(rels.filter((r) => r.kind === 'v' && !r.invoker).map((r) => r.name)).toEqual([]);
  });
  it('ผู้ไม่ได้เข้าสู่ระบบ (anon) เรียกฟังก์ชันใน public/app ไม่ได้เลย', async () => {
    const { rows } = await db.query(`select n.nspname||'.'||p.proname f from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','app') and has_function_privilege('anon', p.oid, 'execute')`);
    expect(rows.map((r) => r.f)).toEqual([]);
  });
});

describe('Cross-Organization: ผู้อำนวยการหน่วยงานอื่น / anon อ่านข้อมูลหน่วยงานต้นทางไม่ได้ (ทุกตาราง/View)', () => {
  it('ผู้อำนวยการหน่วยงานอื่น: ทุกตาราง/View เห็นข้อมูลหน่วยงานต้นทาง 0 แถว', async () => {
    const bad: string[] = [];
    for (const r of rels) { const n = await leaked(U.other, r.name); if (n !== 0 && n !== 'DENIED') bad.push(`${r.name}=${n}`); }
    expect(bad).toEqual([]);
  });
  it('anon: ทุกตาราง/View เห็นข้อมูลหน่วยงานต้นทาง 0 แถว', async () => {
    const bad: string[] = [];
    for (const r of rels) { const n = await leaked(null, r.name); if (n !== 0 && n !== 'DENIED') bad.push(`${r.name}=${n}`); }
    expect(bad).toEqual([]);
  });
  it('ตัวควบคุม: ผู้อำนวยการหน่วยงานต้นทางเห็นข้อมูลของตน (ยืนยันว่าชุดทดสอบตรวจได้จริง)', async () => {
    expect(await leaked(U.director, 'attendance_events')).toBeGreaterThan(0);
    expect(await leaked(U.director, 'profiles')).toBeGreaterThan(0);
  });
  it('RPC ผู้บริหาร: Dashboard/รายการรออนุมัติของหน่วยงานอื่นไม่มีคนของหน่วยงานต้นทาง · รายงาน/พิกัดรายบุคคล → NOT_FOUND', async () => {
    const [d] = await asUser(db, U.other, `select public.get_dashboard('2026-12-21'::date, null) r`, [], { now: NOW });
    expect(d.r.ok).toBe(true);
    expect(d.r.rows.some((x: any) => ORG1_USERS.includes(x.id))).toBe(false);
    const [p] = await asUser(db, U.other, `select public.list_pending_approvals() r`, [], { now: NOW });
    expect(JSON.stringify(p.r)).not.toMatch(new RegExp(ORG1_USERS.join('|')));
    expect(JSON.stringify(p.r)).not.toContain(ids.correction);
    const [rep] = await asUser(db, U.other, `select public.get_report('INDIVIDUAL','2026-12-01','2026-12-21',null,$1::uuid) r`, [U.staff1], { now: NOW });
    expect(rep.r.ok === false || rep.r.rows.length === 0).toBe(true);
    const [loc] = await asUser(db, U.other, `select public.get_event_location($1::uuid) r`, [ids.event], { now: NOW });
    expect(loc.r.ok).toBe(false);
  });
});

describe('Cross-Organization: เขียน/แก้/ลบ/อนุมัติข้ามหน่วยงานไม่ได้', () => {
  it('ผู้อำนวยการหน่วยงานอื่น: อนุมัติคำขอ/ลงเวลา · แก้ใบลา · เพิ่มวันลา · ลบรายชื่อ · แก้บัญชี/สิทธิ์ของหน่วยงานต้นทาง → ไม่สำเร็จ', async () => {
    const res = {
      decideCorrection: await tryRun(U.other, `select public.decide_correction_request($1::uuid,'APPROVED','x') r`, [ids.correction]),
      decideEvent: ids.pendingEvent ? await tryRun(U.other, `select public.decide_attendance_event($1::uuid,'APPROVED','x') r`, [ids.pendingEvent]) : { ok: false as const, err: 'no pending event' },
      leavePatch: await tryRun(U.other, `update public.leave_requests set status='APPROVED', decided_by=$2, decided_at=now() where id=$1 returning id`, [ids.leaveReq, U.other]),
      leaveRecord: await tryRun(U.other, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date,days,source) values ($1,$2,'SICK','2026-12-22','2026-12-22',1,'MANUAL')`, [ORG1, U.staff1]),
      removal: await tryRun(U.other, `insert into public.director_removals(target_kind,target_id,reason) values ('PERSON',$1,'ทดสอบข้ามหน่วยงาน')`, [U.staff3]),
      setStatus: await tryRun(U.other, `select public.admin_set_account_status($1::uuid,'SUSPENDED') r`, [U.staff1]),
      setRole: await tryRun(U.other, `select public.admin_set_role($1::uuid,'EMPLOYEE',false) r`, [U.staff1]),
      updProfile: await tryRun(U.other, `update public.profiles set first_name='x' where id=$1 returning id`, [U.staff1]),
      delAudit: await tryRun(U.other, `delete from public.audit_logs where organization_id=$1 returning id`, [ORG1]),
      updSettings: await tryRun(U.other, `update public.system_settings set require_mfa_for_privileged=false where organization_id=$1 returning organization_id`, [ORG1]),
    };
    const succeeded = Object.entries(res).filter(([, r]) => r.ok && (r.rows.length > 0 && (r.rows[0].r === undefined || r.rows[0].r?.ok === true))).map(([k]) => k);
    expect(succeeded).toEqual([]);
  });
});

describe('Privilege Escalation: ผู้อำนวยการ (ไม่ใช่ผู้ดูแลระบบ) ยกระดับสิทธิ์/เปลี่ยนค่าระบบส่วนกลางไม่ได้', () => {
  it('ให้ตนเอง/ผู้อื่นเป็น SYSTEM_ADMIN · เพิ่ม user_roles ตรง · ย้ายหน่วยงาน · ลบ/แก้ Audit Log → ไม่สำเร็จ', async () => {
    for (const actor of [U.director, U.other]) {
      const me = actor === U.director ? U.director : U.other;
      const tries = [
        await tryRun(actor, `select public.admin_set_role($1::uuid,'SYSTEM_ADMIN',true) r`, [me]),
        await tryRun(actor, `insert into public.user_roles(user_id, organization_id, role) values ($1, $2, 'SYSTEM_ADMIN') returning user_id`, [me, actor === U.director ? ORG1 : ORG2]),
        await tryRun(actor, `update public.user_roles set role='SYSTEM_ADMIN' where user_id=$1 returning user_id`, [me]),
        await tryRun(actor, `update public.profiles set organization_id=$2 where id=$1 returning id`, [me, actor === U.director ? ORG2 : ORG1]),
        await tryRun(actor, `update public.audit_logs set action='X' returning id`),
        await tryRun(actor, `delete from public.audit_logs returning id`),
        await tryRun(actor, `update public.organizations set name_th='x' returning id`),
      ];
      const ok = tries.filter((t) => t.ok && t.rows.length > 0 && (t.rows[0].r === undefined || t.rows[0].r?.ok === true));
      expect(ok, actor).toEqual([]);
    }
    const { rows } = await db.query(`select user_id from public.user_roles where role='SYSTEM_ADMIN'`);
    expect(rows.map((r) => r.user_id)).toEqual([U.admin]);
  });
  it('ผู้อำนวยการเปลี่ยนค่าทางเทคนิค (ค่าส่วนกลางของผู้ดูแลระบบ) ไม่ได้', async () => {
    const before = (await db.query(`select to_jsonb(s) j from public.system_settings s where organization_id=$1`, [ORG1])).rows[0].j;
    const r = await tryRun(U.director, `select public.admin_update_settings('{"accuracy_threshold_m": 5000, "rate_limit_per_minute": 999}'::jsonb) r`);
    const after = (await db.query(`select to_jsonb(s) j from public.system_settings s where organization_id=$1`, [ORG1])).rows[0].j;
    expect(after.accuracy_threshold_m).toBe(before.accuracy_threshold_m);
    expect(after.rate_limit_per_minute).toBe(before.rate_limit_per_minute);
    expect(r.ok === false || r.rows[0].r?.ok === false || after.accuracy_threshold_m === before.accuracy_threshold_m).toBe(true);
  });
});

describe('ข้อมูลหน่วยงานต้นทางไม่เปลี่ยนหลังการโจมตีทั้งหมด', () => {
  it('ลายนิ้วมือทุกตารางเหมือนก่อนทดสอบ', async () => {
    expect(await snapshot()).toBe(snapBefore);
  });
});

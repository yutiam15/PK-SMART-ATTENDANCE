// ผู้อำนวยการลบรายชื่อบุคลากร / ลบพิกัดสำนักงาน (สั่งการ 18 ธ.ค. 2569) — ไม่ลบข้อมูลการลงเวลาจริง
// ฐานข้อมูลแยก (pksa_dirrm) · ข้อมูลสมมติเท่านั้น
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { P, U, ack, asUser, attend, createDb, installTestClock, pool } from './db';

const DBNAME = 'pksa_dirrm';
const ORG = '10000000-0000-4000-a000-000000000001';
const HQ = '30000000-0000-4000-a000-000000000001';
const NEW1 = '00000000-0000-4000-a000-0000000000a1'; // เพิ่มผิด ยังไม่เคยใช้งาน
const DIR1 = '00000000-0000-4000-a000-0000000000a2'; // รหัส DIR001
const NOW = '2026-12-21T10:00:00+07:00';
let db: pg.Pool;

// หน้าเว็บ INSERT คำสั่งลงตาราง director_removals (RLS + Trigger ฝั่งฐานข้อมูลตัดสิน) · คืน { ok, mode, message } หรือ { code }
const remove = async (actor: string, kind: 'PERSON' | 'OFFICE', target: string, reason: string) => {
  try {
    const [r] = await asUser(db, actor, `insert into public.director_removals(organization_id, target_kind, target_id, reason)
      values ($1, $2, $3, $4) returning result_mode, result_message`, [ORG, kind, target, reason], { now: NOW });
    return { ok: true, mode: r.result_mode, message: r.result_message };
  } catch (e: any) {
    const m = /^(RM_[A-Z_]+):/.exec(e.message);
    return { ok: false, code: m ? m[1].slice(3) : (e.code === '42501' ? 'NOT_AUTHORIZED' : e.message), message: e.message };
  }
};
const rmPerson = (actor: string, user: string, reason = 'เพิ่มรายชื่อผิด (ทดสอบ)') => remove(actor, 'PERSON', user, reason);
const rmOffice = (actor: string, id: string, reason = 'พิกัดไม่ถูกต้อง (ทดสอบ)') => remove(actor, 'OFFICE', id, reason);
const addPerson = async (id: string, code: string, first: string) => {
  await db.query(`insert into auth.users(id, email) values ($1, $2)`, [id, `${code.toLowerCase()}@demo.pksa.invalid`]);
  await db.query(`insert into public.profiles(id, organization_id, employee_code, first_name, last_name, email)
                  values ($1, $2, $3, $4, 'สมมติ', $5)`, [id, ORG, code, first, `${code.toLowerCase()}@demo.pksa.invalid`]);
  await db.query(`insert into public.user_roles(organization_id, user_id, role) values ($1, $2, 'EMPLOYEE')`, [ORG, id]);
};
const addOffice = async (code: string, lat: number, lng: number, confirmed: boolean, from = '2026-01-01') =>
  (await db.query(`insert into public.office_locations(organization_id, office_code, name, latitude, longitude, location, radius_m, version,
                     effective_from, is_confirmed, confirmed_by, confirmed_at, created_by)
                   values ($1, $2, 'สำนักงานทดสอบ (สมมติ)', $3::float8, $4::float8,
                     extensions.st_setsrid(extensions.st_makepoint($4::float8, $3::float8), 4326)::extensions.geography, 150, 1,
                     $5::date, $6, case when $6 then $7::uuid end, case when $6 then now() end, $7::uuid) returning id`,
    [ORG, code, lat, lng, from, confirmed, U.admin])).rows[0].id as string;

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.director, U.staff1, U.staff2]) await ack(db, u);
  await addPerson(NEW1, 'T-NEW1', 'เพิ่มผิด');
  await addPerson(DIR1, 'DIR001', 'ผอ.หลัก');
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('ลบรายชื่อบุคลากร', () => {
  it('เฉพาะผู้อำนวยการ — ผู้ดูแลระบบ/เจ้าหน้าที่บุคคล/บุคลากร ลบไม่ได้', async () => {
    for (const u of [U.admin, U.hr, U.staff2]) expect((await rmPerson(u, NEW1)).code).toBe('NOT_AUTHORIZED');
  });
  it('ต้องระบุเหตุผล · ลบตนเองไม่ได้ · DIR001 ลบไม่ได้ · ผู้อนุมัติสำรองต้องเปลี่ยนก่อน · ต้องเหลือผู้ดูแลระบบอย่างน้อย 1', async () => {
    expect((await rmPerson(U.director, NEW1, 'ผิด')).code).toBe('REASON_REQUIRED');
    expect((await rmPerson(U.director, U.director)).code).toBe('SELF');
    expect((await rmPerson(U.director, DIR1)).code).toBe('PROTECTED');
    expect((await rmPerson(U.director, U.hr)).code).toBe('BACKUP_APPROVER');
    expect((await rmPerson(U.director, U.admin)).code).toBe('LAST_PRIVILEGED');
  });
  it('หน่วยงานอื่นลบไม่ได้: ผู้อำนวยการต่างหน่วยส่งในนามหน่วยงานนี้ไม่ได้ (RLS)', async () => {
    expect((await rmPerson(U.other, NEW1)).ok).toBe(false);
    expect((await db.query(`select count(*)::int n from public.profiles where id=$1`, [NEW1])).rows[0].n).toBe(1);
  });
  it('รายชื่อที่ยังไม่มีข้อมูล → ลบถาวร (profile + สิทธิ์ + บัญชี Auth) และบันทึก Audit พร้อมข้อมูลเดิม', async () => {
    const r = await rmPerson(U.director, NEW1);
    expect(r).toMatchObject({ ok: true, mode: 'DELETED' });
    expect((await db.query(`select count(*)::int n from public.profiles where id=$1`, [NEW1])).rows[0].n).toBe(0);
    expect((await db.query(`select count(*)::int n from public.user_roles where user_id=$1`, [NEW1])).rows[0].n).toBe(0);
    expect((await db.query(`select count(*)::int n from auth.users where id=$1`, [NEW1])).rows[0].n).toBe(0);
    const log = (await db.query(`select created_by, result_mode, target_snapshot from public.director_removals where target_id=$1`, [NEW1])).rows[0];
    expect(log).toMatchObject({ created_by: U.director, result_mode: 'DELETED' });
    expect(log.target_snapshot).toMatchObject({ employee_code: 'T-NEW1' });
    await expect(db.query(`update public.director_removals set reason='แก้ไข' where target_id=$1`, [NEW1])).rejects.toThrow();
    const a = (await db.query(`select actor_id, details from public.audit_logs where action='PERSON_REMOVED_BY_DIRECTOR' and entity_id=$1`, [NEW1])).rows[0];
    expect(a.actor_id).toBe(U.director);
    expect(a.details).toMatchObject({ employee_code: 'T-NEW1', first_name: 'เพิ่มผิด', mode: 'DELETED', roles: ['EMPLOYEE'] });
  });
  it('รายชื่อที่มีการลงเวลาแล้ว → ไม่ลบข้อมูล: ปิดบัญชี + นำออกจากรายชื่อ · การลงเวลาเดิมยังอยู่ครบ · ไม่นับใน Dashboard', async () => {
    expect((await attend(db, U.staff2, '2026-12-21T08:20:00+07:00', P.office)).ok).toBe(true);
    const before = (await db.query(`select count(*)::int n from public.attendance_events where user_id=$1`, [U.staff2])).rows[0].n;
    const r = await rmPerson(U.director, U.staff2);
    expect(r).toMatchObject({ ok: true, mode: 'HIDDEN' });
    const p = (await db.query(`select status::text s, removed_at, removed_by, removed_reason from public.profiles where id=$1`, [U.staff2])).rows[0];
    expect(p.s).toBe('DISABLED');
    expect(p.removed_at).not.toBeNull();
    expect(p.removed_by).toBe(U.director);
    expect((await db.query(`select count(*)::int n from public.attendance_events where user_id=$1`, [U.staff2])).rows[0].n).toBe(before);
    expect((await db.query(`select count(*)::int n from auth.users where id=$1`, [U.staff2])).rows[0].n).toBe(1);
    const d = (await asUser(db, U.director, `select public.get_dashboard($1::date, null) r`, ['2026-12-21'], { now: NOW }))[0].r;
    expect(d.rows.some((x: any) => x.id === U.staff2)).toBe(false);
    expect((await rmPerson(U.director, U.staff2)).code).toBe('ALREADY_REMOVED');
  });
  it('บัญชีที่ถูกนำออกใช้งานไม่ได้ (ลงเวลาไม่ได้)', async () => {
    const a = await attend(db, U.staff2, '2026-12-22T08:20:00+07:00', P.office);
    expect(a.ok).toBe(false);
  });
});

describe('ลบพิกัดสำนักงาน', () => {
  it('เฉพาะผู้อำนวยการ · ต้องระบุเหตุผล', async () => {
    expect((await rmOffice(U.admin, HQ)).code).toBe('NOT_AUTHORIZED');
    expect((await rmOffice(U.director, HQ, 'ผิด')).code).toBe('REASON_REQUIRED');
  });
  it('พิกัดที่ใช้งานอยู่รายการเดียว → ลบไม่ได้ (ต้องเหลืออย่างน้อย 1)', async () => {
    expect((await rmOffice(U.director, HQ)).code).toBe('LAST_ACTIVE_OFFICE');
  });
  it('พิกัดซ้ำที่ยังไม่เคยใช้ → ลบถาวร · Audit มีพิกัดเดิม', async () => {
    const dup = await addOffice('DUP-HQ', 14.95, 100.40, true);
    const r = await rmOffice(U.director, dup);
    expect(r).toMatchObject({ ok: true, mode: 'DELETED' });
    expect((await db.query(`select count(*)::int n from public.office_locations where id=$1`, [dup])).rows[0].n).toBe(0);
    const a = (await db.query(`select details from public.audit_logs where action='OFFICE_REMOVED_BY_DIRECTOR' and entity_id=$1`, [dup])).rows[0];
    expect(a.details).toMatchObject({ office_code: 'DUP-HQ', latitude: 14.95, longitude: 100.40, mode: 'DELETED' });
  });
  it('พิกัดที่มีการลงเวลาอ้างถึงแล้ว (เมื่อมีพิกัดอื่นใช้งานอยู่) → เก็บประวัติ สิ้นสุดการใช้งาน และซ่อนจากแผนที่ · การลงเวลาเดิมไม่เปลี่ยน', async () => {
    const other = await addOffice('NEW-HQ', 14.9300, 100.3600, true);
    const refs = (await db.query(`select count(*)::int n from public.attendance_events where nearest_office_id=$1`, [HQ])).rows[0].n;
    expect(refs).toBeGreaterThan(0);
    const r = await rmOffice(U.director, HQ);
    expect(r).toMatchObject({ ok: true, mode: 'HIDDEN' });
    const o = (await db.query(`select removed_at, effective_to::text t from public.office_locations where id=$1`, [HQ])).rows[0];
    expect(o.removed_at).not.toBeNull();
    expect(o.t).toBe('2026-12-20');
    expect((await db.query(`select count(*)::int n from public.attendance_events where nearest_office_id=$1`, [HQ])).rows[0].n).toBe(refs);
    // หน้าเว็บอ่านรายการที่ลบแล้วผ่าน RLS (office_read) เพื่อซ่อนจากแผนที่/ตาราง
    const hidden = await asUser(db, U.staff1, `select id from public.office_locations where removed_at is not null`);
    expect(hidden.map((x: any) => x.id)).toEqual([HQ]);
    expect((await rmOffice(U.director, other)).code).toBe('LAST_ACTIVE_OFFICE');
  });
  it('หลังลบ: ลงเวลาที่พิกัดใหม่ได้ตามปกติ (ใช้พิกัดที่เหลือ)', async () => {
    const a = await attend(db, U.staff1, '2026-12-22T08:20:00+07:00', { lat: 14.9300, lng: 100.3600 });
    expect(a.ok).toBe(true);
    expect(a.location_status ?? a.event?.location_status).toBe('OFFICE');
  });
});

// ข้อเสนอ "AI ตรวจผู้ยังไม่ลงเวลา" (ผลพิจารณา Revision 3 ข้อ 3) — ทดสอบในฐานข้อมูลแยกในเครื่องเท่านั้น
// ไฟล์ SQL อยู่ที่ supabase/proposals/absent-check/ (นอก migrations) · ข้อมูลสมมติจาก supabase/seed
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { U, ack, asUser, attend, createDb, installTestClock, pool } from './db';

const DBNAME = 'pksa_absent';
const NOW = '2026-12-14T02:30:00Z'; // จันทร์ 14 ธ.ค. 2569 09:30 น. เวลาไทย
const call = (user: string | null, args: unknown[] = [null, null, 'AI_ASSIST'], now = NOW) =>
  asUser(db, user, `select public.get_absent_list($1::date, $2::uuid, $3) as r`, args, { now }).then((r) => r[0].r);
let db: pg.Pool;

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  await installTestClock(db);
  await db.query(readFileSync('supabase/proposals/absent-check/001_get_absent_list.sql', 'utf8'));
  for (const u of [U.staff1, U.staff2, U.director, U.hr]) await ack(db, u);
  expect((await attend(db, U.staff1, NOW)).ok).toBe(true); // staff1 ลงเวลาแล้ว
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('สิทธิ์ (ไม่เปิดสิทธิ์อ่านข้อมูลบุคลากรแก่กุญแจสาธารณะ)', () => {
  it('anon เรียกฟังก์ชันไม่ได้', async () => {
    await expect(call(null)).rejects.toThrow(/permission denied/);
  });
  it('anon และ authenticated ยังอ่านตารางบุคลากร/การลงเวลาโดยตรงไม่ได้ (RLS/REVOKE เดิมคงไว้)', async () => {
    for (const t of ['profiles', 'attendance_events', 'attendance_daily_summary', 'audit_logs']) {
      await expect(asUser(db, null, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
    }
    const own = await asUser(db, U.staff2, `select id from public.profiles`);
    expect(own.map((r) => r.id)).toEqual([U.staff2]);
  });
  it('service_role ไม่ได้รับสิทธิ์เรียก', async () => {
    const r = await db.query(`select has_function_privilege('service_role', 'public.get_absent_list(date, uuid, text)', 'execute') as s,
                                     has_function_privilege('anon', 'public.get_absent_list(date, uuid, text)', 'execute') as a`);
    expect(r.rows[0]).toEqual({ s: false, a: false });
  });
  it('พนักงานทั่วไปถูกปฏิเสธ และมีบันทึก ABSENT_LIST_DENIED', async () => {
    expect(await call(U.staff2)).toMatchObject({ ok: false, code: 'NOT_AUTHORIZED' });
    const a = await db.query(`select details from public.audit_logs where actor_id = $1 and action = 'ABSENT_LIST_DENIED'`, [U.staff2]);
    expect(a.rows.at(-1)?.details).toMatchObject({ reason: 'ROLE' });
  });
});

describe('ผลลัพธ์ข้อมูลน้อยที่สุด', () => {
  it('ผู้อำนวยการเห็นรายชื่อผู้ยังไม่ลงเวลา ไม่รวมผู้ลงเวลาแล้ว และมีเพียง 3 ช่องข้อมูล', async () => {
    const r = await call(U.director);
    expect(r).toMatchObject({ ok: true, date: '2026-12-14', is_working_day: true });
    expect(r.count).toBe(r.rows.length);
    expect(r.count).toBeGreaterThan(0);
    for (const row of r.rows) expect(Object.keys(row).sort()).toEqual(['employee_code', 'full_name', 'group_name']);
    const code1 = (await db.query(`select employee_code from public.profiles where id = $1`, [U.staff1])).rows[0].employee_code;
    expect(r.rows.map((x: any) => x.employee_code)).not.toContain(code1);
  });
  it('HR เรียกได้ และบันทึก ABSENT_LIST_VIEW พร้อมช่องทางและจำนวน', async () => {
    const r = await call(U.hr, [null, null, 'APP']);
    expect(r.ok).toBe(true);
    const a = await db.query(`select entity_id, details from public.audit_logs where actor_id = $1 and action = 'ABSENT_LIST_VIEW' order by id desc limit 1`, [U.hr]);
    expect(a.rows[0]).toMatchObject({ entity_id: '2026-12-14', details: { channel: 'APP', count: r.count } });
  });
  it('ผู้บริหารต่างหน่วยงานไม่เห็นรายชื่อของหน่วยงานอื่น', async () => {
    const mine = await call(U.director);
    const other = await call(U.other);
    if (other.ok) {
      const codes = new Set(mine.rows.map((x: any) => x.employee_code));
      for (const x of other.rows) expect(codes.has(x.employee_code)).toBe(false);
    } else expect(other.code).toBe('NOT_AUTHORIZED');
  });
});

describe('ข้อจำกัด', () => {
  it('ห้ามวันอนาคต และย้อนหลังเกิน 31 วัน', async () => {
    expect(await call(U.director, ['2026-12-15', null, 'APP'])).toMatchObject({ ok: false, code: 'INVALID_RANGE' });
    expect(await call(U.director, ['2026-11-12', null, 'APP'])).toMatchObject({ ok: false, code: 'INVALID_RANGE' });
    expect(await call(U.director, ['2026-11-13', null, 'APP'])).toMatchObject({ ok: true });
  });
  it('ช่องทางที่ไม่รู้จักถูกปฏิเสธ', async () => {
    expect(await call(U.director, [null, null, 'X'])).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
  });
  it('จำกัด 30 ครั้งต่อชั่วโมงต่อผู้ใช้', async () => {
    const used = Number((await db.query(`select count(*) from public.audit_logs where actor_id = $1 and action = 'ABSENT_LIST_VIEW' and created_at > clock_timestamp() - interval '1 hour'`, [U.director])).rows[0].count);
    for (let i = used; i < 30; i++) expect((await call(U.director)).ok).toBe(true);
    expect(await call(U.director)).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
  });
});

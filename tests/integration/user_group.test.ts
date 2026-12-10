// กำหนดกลุ่มงานให้บุคลากร (หน้า ตั้งค่าระบบ → ดรอปดาวน์กลุ่ม) ผ่าน admin_update_profile เดิม · ฐานข้อมูลแยก (pksa_group)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { U, asUser, createDb, pool } from './db';

const DBNAME = 'pksa_group';
const ORG = '10000000-0000-4000-a000-000000000001';
const ORG2 = '10000000-0000-4000-a000-000000000002';
let db: pg.Pool;
let g1: string, gOff: string, gOther: string;
const setGroup = async (who: string, user: string, group: string | null) => {
  const p = (await db.query('select first_name, last_name, position from public.profiles where id = $1', [user])).rows[0];
  return (await asUser(db, who, `select public.admin_update_profile($1::uuid, $2, $3, $4, $5::uuid) as r`, [user, p.first_name, p.last_name, p.position, group]))[0].r;
};
const groupOf = async (user: string) => (await db.query('select work_group_id from public.profiles where id = $1', [user])).rows[0].work_group_id;

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  const ins = async (org: string, name: string, active = true) =>
    (await db.query('insert into public.work_groups(organization_id, name, is_active) values ($1,$2,$3) returning id', [org, name, active])).rows[0].id;
  g1 = await ins(ORG, 'กลุ่มทดสอบ ก (สมมติ)'); gOff = await ins(ORG, 'กลุ่มปิดแล้ว (สมมติ)', false); gOther = await ins(ORG2, 'กลุ่มหน่วยงานอื่น (สมมติ)');
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('กำหนดกลุ่มงานให้บุคลากร', () => {
  it('ผู้ดูแลระบบกำหนดและยกเลิกกลุ่มได้ · ชื่อ/ตำแหน่งคงเดิม', async () => {
    const before = (await db.query('select first_name, last_name, position from public.profiles where id = $1', [U.staff2])).rows[0];
    expect(await setGroup(U.admin, U.staff2, g1)).toEqual({ ok: true });
    expect(await groupOf(U.staff2)).toBe(g1);
    expect((await db.query('select first_name, last_name, position from public.profiles where id = $1', [U.staff2])).rows[0]).toEqual(before);
    expect(await setGroup(U.admin, U.staff2, null)).toEqual({ ok: true });
    expect(await groupOf(U.staff2)).toBeNull();
  });
  it('ปฏิเสธ: กลุ่มที่ปิดแล้ว · กลุ่มของหน่วยงานอื่น · บุคลากรทั่วไป · ผู้อำนวยการที่ไม่มีสิทธิ์ผู้ดูแลระบบ', async () => {
    expect((await setGroup(U.admin, U.staff2, gOff)).code).toBe('INVALID_INPUT');
    expect((await setGroup(U.admin, U.staff2, gOther)).code).toBe('INVALID_INPUT');
    expect((await setGroup(U.staff1, U.staff2, g1)).code).toBe('NOT_AUTHORIZED');
    expect((await setGroup(U.director, U.staff2, g1)).code).toBe('NOT_AUTHORIZED');
    expect(await groupOf(U.staff2)).toBeNull();
  });
});

// การลาราชการ (migration 20261211000100): ประเภทการลา 14 ประเภท · จำนวนวัน (ครึ่งวัน) · กันบันทึกซ้ำ · สิทธิ์เดิม (RLS)
// ฐานข้อมูลแยก (pksa_leave) · ข้อมูลสมมติจาก supabase/seed
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { U, asUser, createDb, pool } from './db';

const DBNAME = 'pksa_leave';
const ORG = '10000000-0000-4000-a000-000000000001';
let db: pg.Pool;
const ins = (who: string, user: string, type: string, s: string, e: string, days: number | null, source = 'MANUAL') =>
  asUser(db, who, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date,days,source) values ($1,$2,$3,$4,$5,$6,$7) returning days::text, source, recorded_by`,
    [ORG, user, type, s, e, days, source]);

beforeAll(async () => { createDb(DBNAME); db = pool(DBNAME); }, 120_000);
afterAll(async () => { await db?.end(); });

describe('การลาราชการ: จำนวนวัน · ประเภท · กันซ้ำ', () => {
  it('HR บันทึกครึ่งวัน/ประเภทใหม่ได้ · ผู้บันทึกเป็นผู้เรียกจริง · ที่มา IMPORT', async () => {
    expect(await ins(U.hr, U.staff1, 'VACATION', '2026-10-07', '2026-10-07', 0.5)).toEqual([{ days: '0.5', source: 'MANUAL', recorded_by: U.hr }]);
    for (const t of ['PATERNITY', 'CHILDCARE', 'MILITARY', 'STUDY', 'INTERNATIONAL', 'FOLLOW_SPOUSE', 'REHABILITATION', 'SICK_NECESSARY'])
      await ins(U.hr, U.staff2, t, '2026-11-02', '2026-11-03', 2, 'IMPORT');
    const n = await asUser(db, U.hr, `select count(*)::int n from public.leave_records where user_id = $1 and source = 'IMPORT'`, [U.staff2]);
    expect(n[0].n).toBe(8);
  });
  it('ปฏิเสธ: ประเภทที่ไม่ใช่การลา · วันไม่ใช่ทีละครึ่งวัน · วันเกินช่วง · รายการซ้ำ · ที่มาไม่รู้จัก', async () => {
    await expect(ins(U.hr, U.staff1, 'LATE', '2026-10-08', '2026-10-08', 1)).rejects.toThrow(/leave_type_check/);
    await expect(ins(U.hr, U.staff1, 'SICK', '2026-10-08', '2026-10-08', 0.3)).rejects.toThrow(/days_check/);
    await expect(ins(U.hr, U.staff1, 'SICK', '2026-10-08', '2026-10-09', 3)).rejects.toThrow(/days_check/);
    await expect(ins(U.hr, U.staff1, 'VACATION', '2026-10-07', '2026-10-07', 1)).rejects.toThrow(/leave_records_unique_period/);
    await expect(ins(U.hr, U.staff1, 'SICK', '2026-10-10', '2026-10-10', 1, 'HACK')).rejects.toThrow(/source_check/);
  });
  it('นำเข้าหลายรายการในคำสั่งเดียว: มีรายการซ้ำ 1 รายการ → ไม่บันทึกเลยทั้งชุด', async () => {
    await expect(asUser(db, U.hr, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date,days,source) values
      ($1,$2,'SICK','2026-12-01','2026-12-01',1,'IMPORT'), ($1,$2,'VACATION','2026-10-07','2026-10-07',0.5,'IMPORT')`, [ORG, U.staff1])).rejects.toThrow(/unique/);
    const n = await asUser(db, U.hr, `select count(*)::int n from public.leave_records where user_id = $1 and start_date = '2026-12-01'`, [U.staff1]);
    expect(n[0].n).toBe(0);
  });
  it('สิทธิ์เดิมคงอยู่: HR บันทึกของตนเองไม่ได้ · บุคลากรเห็นเฉพาะของตนเอง · บุคลากรบันทึกเองไม่ได้', async () => {
    await expect(ins(U.hr, U.hr, 'SICK', '2026-10-12', '2026-10-12', 1)).rejects.toThrow(/row-level security/);
    await expect(ins(U.staff1, U.staff1, 'SICK', '2026-10-12', '2026-10-12', 1)).rejects.toThrow(/row-level security/);
    const mine = await asUser(db, U.staff1, `select distinct user_id from public.leave_records`);
    expect(mine).toEqual([{ user_id: U.staff1 }]);
  });
  it('ลาครึ่งวันยังนับเป็นวันลาในสรุปรายวัน (ON_LEAVE)', async () => {
    const d = await asUser(db, U.director, `select public.get_dashboard('2026-10-07') as r`);
    expect(d[0].r.counts.on_leave).toBeGreaterThanOrEqual(1);
  });
});

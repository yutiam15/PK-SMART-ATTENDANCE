// Test harness: ฐานข้อมูล PostgreSQL+PostGIS จริง (สร้างใหม่ทุกครั้งด้วย scripts/local-db.sh)
import { execFileSync } from 'node:child_process';
import pg from 'pg';

export const DB = process.env.PKSA_TEST_DB ?? 'pksa_it';
export const U = {
  admin: '00000000-0000-4000-a000-000000000001',
  director: '00000000-0000-4000-a000-000000000002',
  hr: '00000000-0000-4000-a000-000000000003',
  staff1: '00000000-0000-4000-a000-000000000004',
  staff2: '00000000-0000-4000-a000-000000000005',
  staff3: '00000000-0000-4000-a000-000000000006',
  other: '00000000-0000-4000-a000-000000000099',
} as const;

export const P = {
  office: { lat: 14.9213, lng: 100.3529 },
  officeEdge: { lat: 14.9213 + 0.00144, lng: 100.3529 }, // ~160 ม. จากจุดสำนักงาน (รัศมี 150 ม.)
  inProvince: { lat: 14.9461, lng: 100.3287 },            // ในจังหวัด ห่างเส้นเขต ~5.2 กม.
  bangkok: { lat: 13.7563, lng: 100.5018 },               // นอกจังหวัด
  provinceEdge: { lat: 15.1674976, lng: 100.3091431 },    // จุดยอดบนเส้นเขตจังหวัด
};

export function createDb(name: string = DB) {
  execFileSync('bash', ['scripts/local-db.sh', name], { stdio: 'pipe', env: process.env });
}

export function pool(name: string = DB) {
  return new pg.Pool({ database: name, max: 6 });
}

/** เรียก SQL ในบทบาท authenticated ของผู้ใช้ (เหมือน PostgREST) พร้อมนาฬิกาเซิร์ฟเวอร์จำลอง */
export async function asUser<T = any>(
  pool: pg.Pool, userId: string | null, sql: string, params: unknown[] = [], opts: { now?: string; aal?: string } = {},
): Promise<T[]> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${userId ? 'authenticated' : 'anon'}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(userId ? { sub: userId, role: 'authenticated', aal: opts.aal ?? 'aal1' } : { role: 'anon' }),
    ]);
    // Supabase Postgres 17 image: auth.uid() อ่านค่าแบบเดิม request.jwt.claim.sub ด้วย (ใช้เมื่อรันชุดทดสอบบน image จริง)
    await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
    if (opts.now) await c.query(`select set_config('pk.test_now', $1, true)`, [opts.now]);
    const r = await c.query(sql, params);
    await c.query('commit');
    return r.rows as T[];
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function installTestClock(pool: pg.Pool) {
  // TEST ONLY: แทนที่ app.server_now() ให้อ่านเวลาจำลองจาก GUC (ไม่มีใน migration production)
  await pool.query(`create or replace function app.server_now() returns timestamptz language sql volatile set search_path = '' as
    $$ select coalesce(nullif(current_setting('pk.test_now', true), '')::timestamptz, clock_timestamp()) $$`);
}

let seq = 0;
export const key = () => `test-${Date.now().toString(36)}-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export interface AttendArgs {
  type?: 'CHECK_IN' | 'CHECK_OUT'; lat?: number | null; lng?: number | null; acc?: number | null;
  posTime?: string | null; clientTime?: string | null; workType?: string; detail?: string | null;
  reason?: string | null; ref?: string | null; idem?: string;
}

export async function attend(pool: pg.Pool, user: string, now: string, a: AttendArgs = {}) {
  const posTime = a.posTime === undefined ? new Date(new Date(now).getTime() - 5000).toISOString() : a.posTime;
  const clientTime = a.clientTime === undefined ? now : a.clientTime;
  const [row] = await asUser(pool, user,
    `select public.record_attendance($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r`,
    [a.type ?? 'CHECK_IN', a.lat === undefined ? P.office.lat : a.lat, a.lng === undefined ? P.office.lng : a.lng,
      a.acc === undefined ? 20 : a.acc, posTime, clientTime, a.workType ?? 'OFFICE', a.detail ?? null,
      a.reason ?? null, a.ref ?? null, a.idem ?? key()], { now });
  return row.r as { ok: boolean; code: string; message: string; event?: any; [k: string]: any };
}

export async function ack(pool: pg.Pool, user: string) {
  await asUser(pool, user, `select public.acknowledge_privacy_notice('1.0.0-draft')`);
}

/** TEST ONLY: บันทึกว่าผู้ใช้ตั้ง MFA (TOTP) ที่ยืนยันแล้ว — จำลองตาราง auth.mfa_factors ของ Supabase */
export async function enrollMfa(pool: pg.Pool, users: string[]) {
  for (const u of users)
    await pool.query(`insert into auth.mfa_factors(user_id, factor_type, status)
      select $1, 'totp', 'verified' where not exists (select 1 from auth.mfa_factors where user_id = $1 and status = 'verified')`, [u]);
}

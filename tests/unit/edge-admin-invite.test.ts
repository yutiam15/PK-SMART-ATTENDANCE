// ทดสอบตรรกะ Edge Function admin-invite-user (handler.ts) ด้วย Supabase client จำลองในหน่วยความจำ
// ครอบคลุม: CORS/Origin, ตรวจ JWT ฝั่งเซิร์ฟเวอร์, สิทธิ์ SYSTEM_ADMIN ตามหน่วยงาน, MFA, ระงับ/คืนสถานะ, เชิญ, rollback
import { beforeEach, describe, expect, it } from 'vitest';
import { makeHandler } from '../../supabase/functions/admin-invite-user/handler.ts';

const ORIGIN = 'https://yutiam15.github.io';
const ORG = 'aaaaaaaa-0000-4000-a000-000000000001';
const ORG2 = 'aaaaaaaa-0000-4000-a000-000000000002';
const ADMIN = '00000000-0000-4000-a000-000000000001';
const STAFF = '00000000-0000-4000-a000-000000000004';
const SUSP = '00000000-0000-4000-a000-000000000005';
const OTHER = '00000000-0000-4000-a000-000000000099';
const ADMIN2 = '00000000-0000-4000-a000-000000000098';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwtFor = (sub: string, aal = 'aal1') => `${b64({ alg: 'HS256' })}.${b64({ sub, aal, role: 'authenticated' })}.sig`;

type Row = Record<string, unknown>;
let db: Record<string, Row[]>;
let calls: { op: string; args: unknown[] }[];
let provisionError: { message: string } | null;

function query(table: string) {
  const filters: [string, unknown][] = [];
  const pick = () => (db[table] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
  const q = {
    select: () => q,
    eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
    single: async () => { const r = pick(); return r.length === 1 ? { data: r[0], error: null } : { data: null, error: { message: 'not single' } }; },
    maybeSingle: async () => ({ data: pick()[0] ?? null, error: null }),
    insert: async (row: Row) => { (db[table] ??= []).push(row); calls.push({ op: `insert:${table}`, args: [row] }); return { error: null }; },
  };
  return q;
}
function createClient(_url: string, key: string) {
  if (key === 'anon') {
    return { auth: { getUser: async (jwt: string) => {
      const sub = (() => { try { return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).sub; } catch { return null; } })();
      return sub && jwt.endsWith('.sig') ? { data: { user: { id: sub } }, error: null } : { data: { user: null }, error: { message: 'invalid' } };
    } } };
  }
  if (key !== 'service') throw new Error('unexpected key');
  return {
    from: (t: string) => query(t),
    rpc: async (fn: string, args: Row) => { calls.push({ op: `rpc:${fn}`, args: [args] }); return { error: provisionError }; },
    auth: { admin: {
      updateUserById: async (id: string, attrs: Row) => { calls.push({ op: 'updateUserById', args: [id, attrs] }); return { error: null }; },
      inviteUserByEmail: async (email: string, o: Row) => { calls.push({ op: 'invite', args: [email, o] }); return { data: { user: { id: 'new-user-id' } }, error: null }; },
      deleteUser: async (id: string) => { calls.push({ op: 'deleteUser', args: [id] }); return { error: null }; },
    } },
  };
}
const env = (extra: Record<string, string> = {}) => (k: string) =>
  ({ ALLOWED_ORIGIN: ORIGIN, SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', ...extra } as Record<string, string>)[k];
const handler = makeHandler({ env: env(), createClient });
const call = (body: unknown, o: { jwt?: string | null; origin?: string | null; method?: string; h?: typeof handler } = {}) => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (o.origin !== null) headers.origin = o.origin ?? ORIGIN;
  const jwt = o.jwt === undefined ? jwtFor(ADMIN) : o.jwt;
  if (jwt) headers.authorization = `Bearer ${jwt}`;
  return (o.h ?? handler)(new Request('https://x.supabase.co/functions/v1/admin-invite-user', {
    method: o.method ?? 'POST', headers, body: o.method === 'OPTIONS' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  }));
};
const json = async (r: Response) => ({ status: r.status, ...(await r.json()) });

beforeEach(() => {
  calls = []; provisionError = null;
  db = {
    profiles: [
      { id: ADMIN, organization_id: ORG, status: 'ACTIVE' }, { id: STAFF, organization_id: ORG, status: 'ACTIVE' },
      { id: SUSP, organization_id: ORG, status: 'SUSPENDED' }, { id: OTHER, organization_id: ORG2, status: 'SUSPENDED' },
      { id: ADMIN2, organization_id: ORG2, status: 'ACTIVE' },
    ],
    // ADMIN2 ถือ SYSTEM_ADMIN ของ ORG (คนละหน่วยงานกับโปรไฟล์ตนเอง) — ต้องไม่ได้สิทธิ์
    user_roles: [{ user_id: ADMIN, role: 'SYSTEM_ADMIN', organization_id: ORG }, { user_id: ADMIN2, role: 'SYSTEM_ADMIN', organization_id: ORG }],
    system_settings: [{ organization_id: ORG, require_mfa_for_privileged: false }, { organization_id: ORG2, require_mfa_for_privileged: false }],
    audit_logs: [],
  };
});

describe('Edge Function admin-invite-user', () => {
  it('OPTIONS ตอบ CORS เฉพาะโดเมนที่อนุญาต', async () => {
    const r = await call(null, { method: 'OPTIONS', origin: 'https://evil.example' });
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });
  it('ไม่ได้ตั้ง ALLOWED_ORIGIN → 500 (fail-closed)', async () => {
    const h = makeHandler({ env: env({ ALLOWED_ORIGIN: '' }), createClient });
    expect((await call({ action: 'invite' }, { h })).status).toBe(500);
  });
  it('Origin อื่น → 403 · ไม่มี JWT → 401 · JWT ไม่ถูกต้อง → 401', async () => {
    expect((await call({}, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call({}, { jwt: null })).status).toBe(401);
    expect((await call({}, { jwt: 'forged.token.x' })).status).toBe(401);
  });
  it('ไม่ใช่ SYSTEM_ADMIN → 403 · SYSTEM_ADMIN ของหน่วยงานอื่น → 403', async () => {
    expect((await call({ action: 'invite' }, { jwt: jwtFor(STAFF) })).status).toBe(403);
    expect((await call({ action: 'invite' }, { jwt: jwtFor(ADMIN2) })).status).toBe(403);
  });
  it('หน่วยงานบังคับ MFA: aal1 → 403 · aal2 ผ่านไปตรวจข้อมูล', async () => {
    db.system_settings[0].require_mfa_for_privileged = true;
    expect((await call({ action: 'invite' })).status).toBe(403);
    expect((await call({ action: 'invite' }, { jwt: jwtFor(ADMIN, 'aal2') })).status).toBe(400);
  });
  it('JSON ไม่ถูกต้อง / เป็น array → 400', async () => {
    expect((await call('{bad')).status).toBe(400);
    expect((await call([1, 2])).status).toBe(400);
  });
  it('ระงับ: ตนเอง 400 · UUID ผิด 400 · ต่างหน่วยงาน 404 · ยัง ACTIVE 409 · ระงับแล้ว 200 + ban + audit', async () => {
    expect((await call({ action: 'ban', user_id: ADMIN })).status).toBe(400);
    expect((await call({ action: 'ban', user_id: 'x' })).status).toBe(400);
    expect((await call({ action: 'ban', user_id: OTHER })).status).toBe(404);
    expect((await call({ action: 'ban', user_id: STAFF })).status).toBe(409);
    const r = await json(await call({ action: 'ban', user_id: SUSP }));
    expect(r).toMatchObject({ status: 200, ok: true });
    expect(calls.find((c) => c.op === 'updateUserById')?.args).toEqual([SUSP, { ban_duration: '876000h' }]);
    expect(db.audit_logs[0]).toMatchObject({ action: 'AUTH_BAN', actor_id: ADMIN, organization_id: ORG, entity_id: SUSP });
    await call({ action: 'unban', user_id: SUSP });
    expect(calls.filter((c) => c.op === 'updateUserById')[1].args[1]).toEqual({ ban_duration: 'none' });
  });
  it('เชิญ: ข้อมูลผิด/บทบาทไม่รู้จัก/ยาวเกิน → 400 (ไม่ส่งคำเชิญ)', async () => {
    const base = { action: 'invite', email: 'new@example.test', employee_code: 'T-01', first_name: 'ทดสอบ', last_name: 'ระบบ' };
    for (const bad of [{ email: 'bad' }, { employee_code: 'มีช่องว่าง ไทย' }, { roles: ['ROOT'] }, { first_name: 'ก'.repeat(101) }, { work_group_id: 'x' }])
      expect((await call({ ...base, ...bad })).status).toBe(400);
    expect(calls.some((c) => c.op === 'invite')).toBe(false);
  });
  it('เชิญสำเร็จ: ใช้ผู้เรียก/หน่วยงานจาก JWT (ไม่เชื่อค่าจาก Client) · เพิ่ม EMPLOYEE · ไม่ซ้ำ', async () => {
    const r = await json(await call({ action: 'invite', email: ' New@Example.test ', employee_code: 'T-01', first_name: 'ทดสอบ', last_name: 'ระบบ',
      roles: ['HR_OFFICER', 'HR_OFFICER'], organization_id: ORG2, actor_id: OTHER, redirect_to: 'https://evil.example/x' }));
    expect(r).toMatchObject({ status: 200, ok: true });
    const inv = calls.find((c) => c.op === 'invite')!;
    expect(inv.args).toEqual(['new@example.test', { redirectTo: undefined }]);
    const rpc = calls.find((c) => c.op === 'rpc:service_provision_profile')!.args[0] as Row;
    expect(rpc).toMatchObject({ p_actor: ADMIN, p_org: ORG, p_user: 'new-user-id', p_roles: ['EMPLOYEE', 'HR_OFFICER'] });
  });
  it('redirect_to: รับเฉพาะ origin ตรงทุกตัวอักษรและ path ของแอป (กันโดเมนหลอก/ลิงก์ repository อื่น)', async () => {
    const h = makeHandler({ env: env({ ALLOWED_REDIRECT_PREFIX: `${ORIGIN}/PK-SMART-ATTENDANCE/` }), createClient });
    const tryRedirect = async (redirect_to: unknown) => {
      calls = [];
      await call({ action: 'invite', email: 'r@example.test', employee_code: 'T-09', first_name: 'ก', last_name: 'ข', redirect_to }, { h });
      return (calls.find((c) => c.op === 'invite')!.args[1] as Row).redirectTo;
    };
    const good = `${ORIGIN}/PK-SMART-ATTENDANCE/#/set-password`;
    expect(await tryRedirect(good)).toBe(good);
    for (const bad of [`${ORIGIN}.evil.example/PK-SMART-ATTENDANCE/`, `${ORIGIN}@evil.example/PK-SMART-ATTENDANCE/`,
      `${ORIGIN}/other-repo/#/set-password`, `${ORIGIN}/PK-SMART-ATTENDANCE/../other-repo/`, `https://user:pw@${ORIGIN.slice(8)}/PK-SMART-ATTENDANCE/`,
      'javascript:alert(1)', 'not a url', 42, `${ORIGIN}/PK-SMART-ATTENDANCE/${'x'.repeat(600)}`]) {
      expect(await tryRedirect(bad), String(bad)).toBeUndefined();
    }
  });
  it('สร้างโปรไฟล์ไม่สำเร็จ → ลบบัญชี Auth ที่เพิ่งเชิญ (rollback)', async () => {
    provisionError = { message: 'INVALID_WORK_GROUP' };
    const r = await call({ action: 'invite', email: 'a@example.test', employee_code: 'T-02', first_name: 'ก', last_name: 'ข' });
    expect(r.status).toBe(400);
    expect(calls.find((c) => c.op === 'deleteUser')?.args).toEqual(['new-user-id']);
  });
});

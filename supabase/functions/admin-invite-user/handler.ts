// ตรรกะของ Edge Function admin-invite-user (แยกจาก Deno.serve เพื่อให้ทดสอบอัตโนมัติได้ใน Node/Vitest)
// ไม่มี import ภายนอก · ใช้เฉพาะ Web API มาตรฐาน (Request/Response/atob) · ไคลเอนต์ Supabase ส่งเข้ามาทาง deps
/* eslint-disable @typescript-eslint/no-explicit-any -- ไคลเอนต์ Supabase ถูกฉีดเข้ามา (ชนิดข้อมูลจาก npm:@supabase/supabase-js) */
export interface HandlerDeps {
  env: (key: string) => string | undefined;
  createClient: (url: string, key: string, options?: Record<string, unknown>) => any;
}
interface InviteBody {
  action?: unknown; user_id?: unknown; email?: unknown; employee_code?: unknown; first_name?: unknown; last_name?: unknown;
  position?: unknown; work_group_id?: unknown; roles?: unknown; redirect_to?: unknown;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const CODE_RE = /^[A-Za-z0-9_-]{1,32}$/;
const ROLES = new Set(['EMPLOYEE', 'HR_OFFICER', 'DIRECTOR', 'SYSTEM_ADMIN']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** อ่าน claim จาก JWT ที่ผ่านการตรวจโดย Supabase Auth (getUser) แล้วเท่านั้น */
function jwtClaims(jwt: string): Record<string, unknown> {
  try {
    const b = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(b + '='.repeat((4 - (b.length % 4)) % 4)));
  } catch { return {}; }
}

export function makeHandler({ env, createClient }: HandlerDeps) {
  const ALLOWED_ORIGIN = env('ALLOWED_ORIGIN') ?? '';
  // ลิงก์ในอีเมลเชิญต้องกลับมาที่แอปนี้เท่านั้น: origin ตรงทุกตัวอักษร + path ขึ้นต้นด้วย prefix ที่กำหนด
  // (GitHub Pages ใช้ origin เดียวกันทุก repository ของบัญชี จึงต้องจำกัด path ด้วย — ตั้ง ALLOWED_REDIRECT_PREFIX ตอน Deploy)
  const REDIRECT_PREFIX = env('ALLOWED_REDIRECT_PREFIX') || `${ALLOWED_ORIGIN}/`;
  const safeRedirect = (v: unknown): string | undefined => {
    if (typeof v !== 'string' || v.length > 500) return undefined;
    try {
      const u = new URL(v);
      return u.origin === ALLOWED_ORIGIN && !u.username && !u.password && u.href.startsWith(REDIRECT_PREFIX) ? u.href : undefined;
    } catch { return undefined; }
  };
  const cors = (origin: string | null) => ({
    'Access-Control-Allow-Origin': origin && origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  });
  return async (req: Request): Promise<Response> => {
    const origin = req.headers.get('origin');
    const headers = { ...cors(origin), 'Content-Type': 'application/json' };
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
    if (req.method === 'OPTIONS') return new Response('ok', { headers });
    if (req.method !== 'POST') return reply(405, { ok: false, message: 'method not allowed' });
    // fail-closed: ต้องตั้ง ALLOWED_ORIGIN (โดเมนเว็บไซต์) ก่อนใช้งาน
    if (!ALLOWED_ORIGIN) return reply(500, { ok: false, message: 'ยังไม่ได้ตั้งค่า ALLOWED_ORIGIN ของ Edge Function' });
    if (origin !== ALLOWED_ORIGIN) return reply(403, { ok: false, message: 'origin not allowed' });

    const url = env('SUPABASE_URL') ?? '';
    const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!jwt) return reply(401, { ok: false, message: 'ต้องเข้าสู่ระบบ' });

    // 1) ตรวจผู้เรียกด้วย JWT ของผู้ใช้ (ไม่ใช่ service role)
    const asUser = createClient(url, env('SUPABASE_ANON_KEY') ?? '', { global: { headers: { Authorization: `Bearer ${jwt}` } } });
    const { data: me, error: meErr } = await asUser.auth.getUser(jwt);
    if (meErr || !me.user) return reply(401, { ok: false, message: 'Session ไม่ถูกต้องหรือหมดอายุ' });

    const admin = createClient(url, env('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false } });
    // ห้ามเชื่อ actor_id / organization_id จาก Client — ใช้ตัวตนจาก JWT ที่ตรวจแล้วเท่านั้น
    const { data: actor } = await admin.from('profiles').select('id, organization_id, status').eq('id', me.user.id).single();
    if (!actor || actor.status !== 'ACTIVE') return reply(403, { ok: false, message: 'เฉพาะผู้ดูแลระบบที่ใช้งานอยู่' });
    const { data: roleRow } = await admin.from('user_roles').select('role').eq('user_id', me.user.id).eq('role', 'SYSTEM_ADMIN')
      .eq('organization_id', actor.organization_id).maybeSingle();
    if (!roleRow) return reply(403, { ok: false, message: 'เฉพาะผู้ดูแลระบบที่ใช้งานอยู่' });
    const { data: settings } = await admin.from('system_settings').select('require_mfa_for_privileged').eq('organization_id', actor.organization_id).single();
    if (settings?.require_mfa_for_privileged && jwtClaims(jwt).aal !== 'aal2') {
      return reply(403, { ok: false, message: 'ต้องยืนยัน MFA ก่อน' });
    }

    let body: InviteBody;
    try { body = await req.json(); } catch { return reply(400, { ok: false, message: 'invalid json' }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, { ok: false, message: 'invalid json' });

    // 2) ระงับ / คืนสถานะ (ยกเลิก Session ใน Auth)
    if (body.action === 'ban' || body.action === 'unban') {
      if (typeof body.user_id !== 'string' || !UUID_RE.test(body.user_id)) return reply(400, { ok: false, message: 'รหัสผู้ใช้ไม่ถูกต้อง' });
      if (body.user_id === actor.id) return reply(400, { ok: false, message: 'ไม่สามารถเปลี่ยนสถานะของตนเองได้' });
      const { data: target } = await admin.from('profiles').select('id, organization_id, status').eq('id', body.user_id).single();
      if (!target || target.organization_id !== actor.organization_id) return reply(404, { ok: false, message: 'ไม่พบผู้ใช้' });
      // ยกเลิก Session: ban ใน Auth (refresh token ใช้ไม่ได้) + สถานะ profile ไม่ ACTIVE (RLS ปฏิเสธ access token ที่ยังไม่หมดอายุ)
      if (body.action === 'ban' && target.status === 'ACTIVE') {
        return reply(409, { ok: false, message: 'กรุณาเปลี่ยนสถานะบัญชีเป็น "ระงับ" ในระบบก่อน แล้วจึงยกเลิก Session' });
      }
      const { error } = await admin.auth.admin.updateUserById(body.user_id, { ban_duration: body.action === 'ban' ? '876000h' : 'none' });
      if (error) return reply(500, { ok: false, message: error.message });
      await admin.from('audit_logs').insert({ organization_id: actor.organization_id, actor_id: actor.id, action: body.action === 'ban' ? 'AUTH_BAN' : 'AUTH_UNBAN', entity_type: 'auth.users', entity_id: body.user_id });
      return reply(200, { ok: true });
    }

    // 3) เชิญบุคลากรใหม่ (ไม่มีการสมัครเอง)
    if (body.action !== 'invite') return reply(400, { ok: false, message: 'unknown action' });
    const email = String(body.email ?? '').trim().toLowerCase();
    const roles: string[] = Array.from(new Set(['EMPLOYEE', ...(Array.isArray(body.roles) ? body.roles.map(String) : [])]));
    if (body.work_group_id != null && (typeof body.work_group_id !== 'string' || !UUID_RE.test(body.work_group_id))) {
      return reply(400, { ok: false, message: 'กลุ่มงานไม่ถูกต้อง' });
    }
    if (String(body.first_name ?? '').length > 100 || String(body.last_name ?? '').length > 100 || String(body.position ?? '').length > 150) {
      return reply(400, { ok: false, message: 'ข้อมูลยาวเกินกำหนด' });
    }
    if (!EMAIL_RE.test(email) || !CODE_RE.test(String(body.employee_code ?? '')) || !body.first_name || !body.last_name || !roles.every((r) => ROLES.has(r))) {
      return reply(400, { ok: false, message: 'ข้อมูลไม่ครบหรือไม่ถูกต้อง' });
    }
    const redirectTo = safeRedirect(body.redirect_to);
    const { data: inv, error: invErr } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo });
    if (invErr || !inv.user) return reply(400, { ok: false, message: `เชิญไม่สำเร็จ: ${invErr?.message}` });
    const { error: provErr } = await admin.rpc('service_provision_profile', {
      p_actor: actor.id, p_user: inv.user.id, p_org: actor.organization_id, p_employee_code: String(body.employee_code),
      p_first_name: String(body.first_name), p_last_name: String(body.last_name), p_position: body.position ?? null,
      p_work_group_id: body.work_group_id ?? null, p_email: email, p_roles: roles,
    });
    if (provErr) {
      await admin.auth.admin.deleteUser(inv.user.id); // rollback บัญชี Auth ถ้าสร้างโปรไฟล์ไม่สำเร็จ
      return reply(400, { ok: false, message: `สร้างข้อมูลบุคลากรไม่สำเร็จ: ${provErr.message}` });
    }
    return reply(200, { ok: true, message: `ส่งคำเชิญไปที่ ${email} แล้ว` });
  };
}

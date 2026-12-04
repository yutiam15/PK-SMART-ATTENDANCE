// Supabase Edge Function: admin-invite-user  (Deno)
// เชิญบุคลากร / ระงับ-คืนสถานะบัญชีใน Supabase Auth — ใช้ Service Role Key "ฝั่งเซิร์ฟเวอร์เท่านั้น"
// Deploy: supabase functions deploy admin-invite-user
// Secrets: supabase secrets set ALLOWED_ORIGIN=https://<user>.github.io
//   (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY มีให้อัตโนมัติใน Edge Runtime)
import { createClient } from 'npm:@supabase/supabase-js@2';

const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') ?? '';
const cors = (origin: string | null) => ({
  'Access-Control-Allow-Origin': origin && origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
});
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const CODE_RE = /^[A-Za-z0-9_-]{1,32}$/;
const ROLES = new Set(['EMPLOYEE', 'HR_OFFICER', 'DIRECTOR', 'SYSTEM_ADMIN']);

Deno.serve(async (req) => {
  const origin = req.headers.get('origin');
  const headers = { ...cors(origin), 'Content-Type': 'application/json' };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply(405, { ok: false, message: 'method not allowed' });
  if (ALLOWED_ORIGIN && origin !== ALLOWED_ORIGIN) return reply(403, { ok: false, message: 'origin not allowed' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return reply(401, { ok: false, message: 'ต้องเข้าสู่ระบบ' });

  // 1) ตรวจผู้เรียกด้วย JWT ของผู้ใช้ (ไม่ใช่ service role)
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const { data: me, error: meErr } = await asUser.auth.getUser(jwt);
  if (meErr || !me.user) return reply(401, { ok: false, message: 'Session ไม่ถูกต้องหรือหมดอายุ' });

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: actor } = await admin.from('profiles').select('id, organization_id, status').eq('id', me.user.id).single();
  const { data: roleRow } = await admin.from('user_roles').select('role').eq('user_id', me.user.id).eq('role', 'SYSTEM_ADMIN').maybeSingle();
  if (!actor || actor.status !== 'ACTIVE' || !roleRow) return reply(403, { ok: false, message: 'เฉพาะผู้ดูแลระบบที่ใช้งานอยู่' });
  const { data: settings } = await admin.from('system_settings').select('require_mfa_for_privileged').eq('organization_id', actor.organization_id).single();
  if (settings?.require_mfa_for_privileged) {
    const aal = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).aal;
    if (aal !== 'aal2') return reply(403, { ok: false, message: 'ต้องยืนยัน MFA ก่อน' });
  }

  let body: any;
  try { body = await req.json(); } catch { return reply(400, { ok: false, message: 'invalid json' }); }

  // 2) ระงับ / คืนสถานะ (ยกเลิก Session ใน Auth)
  if (body.action === 'ban' || body.action === 'unban') {
    if (body.user_id === actor.id) return reply(400, { ok: false, message: 'ไม่สามารถเปลี่ยนสถานะของตนเองได้' });
    const { data: target } = await admin.from('profiles').select('id, organization_id').eq('id', body.user_id).single();
    if (!target || target.organization_id !== actor.organization_id) return reply(404, { ok: false, message: 'ไม่พบผู้ใช้' });
    const { error } = await admin.auth.admin.updateUserById(body.user_id, { ban_duration: body.action === 'ban' ? '876000h' : 'none' });
    if (error) return reply(500, { ok: false, message: error.message });
    await admin.from('audit_logs').insert({ organization_id: actor.organization_id, actor_id: actor.id, action: `AUTH_${body.action.toUpperCase()}`, entity_type: 'auth.users', entity_id: body.user_id });
    return reply(200, { ok: true });
  }

  // 3) เชิญบุคลากรใหม่ (ไม่มีการสมัครเอง)
  if (body.action !== 'invite') return reply(400, { ok: false, message: 'unknown action' });
  const email = String(body.email ?? '').trim().toLowerCase();
  const roles: string[] = Array.isArray(body.roles) ? body.roles : ['EMPLOYEE'];
  if (!EMAIL_RE.test(email) || !CODE_RE.test(String(body.employee_code ?? '')) || !body.first_name || !body.last_name || !roles.every((r) => ROLES.has(r))) {
    return reply(400, { ok: false, message: 'ข้อมูลไม่ครบหรือไม่ถูกต้อง' });
  }
  const redirectTo = typeof body.redirect_to === 'string' && ALLOWED_ORIGIN && body.redirect_to.startsWith(ALLOWED_ORIGIN) ? body.redirect_to : undefined;
  const { data: inv, error: invErr } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo });
  if (invErr || !inv.user) return reply(400, { ok: false, message: `เชิญไม่สำเร็จ: ${invErr?.message}` });
  const { error: provErr } = await admin.rpc('service_provision_profile', {
    p_actor: actor.id, p_user: inv.user.id, p_org: actor.organization_id, p_employee_code: body.employee_code,
    p_first_name: body.first_name, p_last_name: body.last_name, p_position: body.position ?? null,
    p_work_group_id: body.work_group_id ?? null, p_email: email, p_roles: roles,
  });
  if (provErr) {
    await admin.auth.admin.deleteUser(inv.user.id); // rollback บัญชี Auth ถ้าสร้างโปรไฟล์ไม่สำเร็จ
    return reply(400, { ok: false, message: `สร้างข้อมูลบุคลากรไม่สำเร็จ: ${provErr.message}` });
  }
  return reply(200, { ok: true, message: `ส่งคำเชิญไปที่ ${email} แล้ว` });
});

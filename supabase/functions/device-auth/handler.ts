// ตรรกะ Edge Function device-auth (คำสั่ง 029/2569) — ผูกโทรศัพท์กับบุคลากร · ยืนยันตัวตนด้วย Passkey · ออกบัตรผ่านลงเวลา
// แยกจาก Deno.serve และแยกที่เก็บข้อมูล (Store) เพื่อทดสอบอัตโนมัติใน Node/Vitest และ Playwright ได้ด้วยตรรกะเดียวกับ Production
// ไม่มี import ภายนอก · ใช้ Web Crypto มาตรฐาน
import {
  VerifyError, deviceKeyId, deviceMessage, type AssertionInput, randomChallenge, verifyAssertion, verifyDeviceSignature, verifyRegistration,
  type CredentialKey, type RpConfig,
} from './webauthn.ts';

export type Mode = 'OFF' | 'MONITOR' | 'ENFORCE';
export type DeviceStatus = 'PENDING' | 'ACTIVE' | 'REJECTED' | 'REVOKED';
export interface Profile { id: string; organization_id: string; status: string; first_name: string; last_name: string; employee_code: string }
export interface Device {
  id: string; organization_id: string; user_id: string; device_key_id: string; device_public_key: string; credential_id: string;
  credential_jwk: JsonWebKey; credential_alg: number; sign_count: number; backup_eligible: boolean; aaguid: string | null;
  label: string | null; platform: string | null; status: DeviceStatus; replaces_device_id: string | null; requested_at: string;
  decided_by: string | null; decided_at: string | null; decision_note: string | null; revoked_at: string | null; revoke_reason: string | null; last_used_at: string | null;
}
export interface Challenge { id: string; user_id: string; purpose: 'REGISTER' | 'CHECK'; challenge: string; event_type: string | null }
export interface SecurityEvent {
  organization_id: string | null; user_id: string | null; device_id?: string | null; device_ref?: string | null; related_user_id?: string | null;
  event_type: string; result: 'ALLOW' | 'DENY' | 'INFO'; reason?: string | null; created_at?: string;
}
export interface Store {
  profile(userId: string): Promise<Profile | null>;
  roles(userId: string): Promise<string[]>;
  people(orgId: string): Promise<Pick<Profile, 'id' | 'first_name' | 'last_name' | 'employee_code'>[]>;
  getMode(orgId: string): Promise<Mode>;
  setMode(orgId: string, mode: Mode, actor: string): Promise<void>;
  createChallenge(c: Omit<Challenge, 'id'>): Promise<Challenge>;
  /** ใช้ challenge (ครั้งเดียว · ยังไม่หมดอายุ · ของผู้ใช้นี้ · วัตถุประสงค์ตรง) — คืน null ถ้าใช้ไม่ได้ */
  takeChallenge(id: string, userId: string, purpose: Challenge['purpose']): Promise<Challenge | null>;
  deviceByKey(keyId: string): Promise<Device | null>;
  deviceByCredential(credentialId: string): Promise<Device | null>;
  deviceById(id: string): Promise<Device | null>;
  devicesOfUser(userId: string): Promise<Device[]>;
  devicesOfOrg(orgId: string): Promise<Device[]>;
  insertDevice(d: Omit<Device, 'id' | 'requested_at' | 'decided_by' | 'decided_at' | 'decision_note' | 'revoked_at' | 'revoke_reason' | 'last_used_at' | 'sign_count'> & { sign_count: number }): Promise<Device>;
  /** ปรับสถานะเฉพาะเมื่อสถานะปัจจุบันตรงกับ expect (กันการพิจารณาซ้ำ/ชนกัน) — คืน false ถ้าไม่ตรง */
  updateDevice(id: string, expect: DeviceStatus, patch: Partial<Device> & { revoked_by?: string | null }): Promise<boolean>;
  touchDevice(id: string, signCount: number): Promise<void>;
  issuePass(p: { user_id: string; device_id: string; event_type: string }): Promise<{ expires_at: string }>;
  log(e: SecurityEvent): Promise<void>;
  events(orgId: string, sinceISO: string): Promise<SecurityEvent[]>;
}
export interface HandlerDeps {
  env: (key: string) => string | undefined;
  /** ตรวจ JWT กับ Supabase Auth — คืน user id หรือ null */
  verifyJwt: (jwt: string) => Promise<string | null>;
  store: Store;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APPROVER = ['DIRECTOR', 'SYSTEM_ADMIN'];
const DENY_TEXT: Record<string, string> = {
  DEVICE_OWNED_BY_OTHER: 'ลงเวลาด้วยบัญชีอื่นบนเครื่องที่ผูกกับบุคลากรอื่น',
  DEVICE_OTHER: 'เครื่องของผู้ใช้เองแต่ยังไม่อนุมัติ/ถูกยกเลิก',
  UNREGISTERED_DEVICE: 'เครื่อง/เบราว์เซอร์ที่ไม่ได้ลงทะเบียน (เช่น ล้างข้อมูล โหมดไม่ระบุตัวตน หรือเปลี่ยนเบราว์เซอร์)',
};
const MESSAGE: Record<string, string> = {
  DEVICE_OWNED_BY_OTHER: 'เครื่องนี้ผูกกับบุคลากรอื่น ไม่สามารถใช้ลงเวลาของท่านได้ — ระบบบันทึกเหตุการณ์แล้ว',
  DEVICE_PENDING: 'เครื่องนี้ยังรออนุมัติ',
  DEVICE_REVOKED: 'เครื่องนี้ถูกระงับ/ยกเลิกแล้ว',
  DEVICE_REJECTED: 'คำขอลงทะเบียนเครื่องนี้ไม่ได้รับอนุมัติ',
  NO_ACTIVE_DEVICE: 'ยังไม่มีโทรศัพท์ที่ได้รับอนุมัติ',
  UNREGISTERED_DEVICE: 'ลงเวลาได้เฉพาะจากโทรศัพท์และเบราว์เซอร์ที่ลงทะเบียนไว้ — หากเปลี่ยนเครื่องให้ยื่นคำขอเปลี่ยนอุปกรณ์ที่เมนู "อุปกรณ์"',
};
const SERVER_ERROR = 'ระบบตรวจสอบอุปกรณ์ขัดข้อง — ระบบจะไม่บันทึกเวลาโดยไม่ผ่านการตรวจ กรุณายื่นคำขอลงเวลาด้วยเหตุจำเป็น';
const str = (v: unknown, max = 4000) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined);
const ref = (keyId?: string | null) => (keyId ? keyId.slice(0, 10) : null);
const publicDevice = (d: Device) => ({
  id: d.id, user_id: d.user_id, status: d.status, label: d.label, platform: d.platform, device_ref: ref(d.device_key_id),
  backup_eligible: d.backup_eligible, requested_at: d.requested_at, decided_at: d.decided_at, decision_note: d.decision_note,
  revoked_at: d.revoked_at, revoke_reason: d.revoke_reason, last_used_at: d.last_used_at, replaces_device_id: d.replaces_device_id,
});

export function makeHandler({ env, verifyJwt, store }: HandlerDeps) {
  const ALLOWED_ORIGIN = env('ALLOWED_ORIGIN') ?? '';
  const rp = (): RpConfig => ({ rpId: env('WEBAUTHN_RP_ID') || (ALLOWED_ORIGIN ? new URL(ALLOWED_ORIGIN).hostname : ''), origins: [ALLOWED_ORIGIN] });
  const cors = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };

  const fatal = () => new Response(JSON.stringify({ ok: false, code: 'SERVER_ERROR', message: SERVER_ERROR }), { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } });
  return async (req: Request): Promise<Response> => {
    try { return await serve(req); } catch (e) { console.error('device-auth error', e instanceof Error ? e.message : e); return fatal(); }
  };

  async function serve(req: Request): Promise<Response> {
    const headers = { ...cors, 'Content-Type': 'application/json' };
    const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers });
    const deny = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) => reply(status, { ok: false, code, message, ...extra });
    if (req.method === 'OPTIONS') return new Response('ok', { headers });
    if (req.method !== 'POST') return deny(405, 'METHOD', 'method not allowed');
    if (!ALLOWED_ORIGIN) return deny(500, 'NOT_CONFIGURED', 'ยังไม่ได้ตั้งค่า ALLOWED_ORIGIN ของ Edge Function');
    if (req.headers.get('origin') !== ALLOWED_ORIGIN) return deny(403, 'ORIGIN', 'origin not allowed');
    const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!jwt) return deny(401, 'AUTH_REQUIRED', 'ต้องเข้าสู่ระบบ');
    const uid = await verifyJwt(jwt).catch(() => null);
    if (!uid) return deny(401, 'AUTH_REQUIRED', 'Session ไม่ถูกต้องหรือหมดอายุ');
    const me = await store.profile(uid);
    if (!me || me.status !== 'ACTIVE') return deny(403, 'ACCOUNT_INACTIVE', 'บัญชีไม่อยู่ในสถานะใช้งาน');
    const org = me.organization_id;
    const roles = await store.roles(uid);
    const approver = roles.some((r) => APPROVER.includes(r));
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return deny(400, 'BAD_REQUEST', 'รูปแบบคำขอไม่ถูกต้อง'); }
    const log = (e: Omit<SecurityEvent, 'organization_id' | 'user_id'> & { user_id?: string | null }) =>
      store.log({ organization_id: org, user_id: uid, ...e }).catch(() => undefined);

    try {
      switch (body.action) {
        // ---------------- สถานะของฉัน / เครื่องนี้ ----------------
        case 'status': {
          const mode = await store.getMode(org);
          const mine = await store.devicesOfUser(uid);
          let thisDevice = 'UNKNOWN';
          const spki = str(body.device_public_key, 400);
          if (spki) {
            const d = await store.deviceByKey(await deviceKeyId(spki));
            if (d && d.user_id !== uid) {
              thisDevice = 'OTHER_USER';
              await log({ device_id: d.id, device_ref: ref(d.device_key_id), related_user_id: d.user_id, event_type: 'ACCOUNT_SWITCH_SEEN', result: 'INFO', reason: 'เข้าสู่ระบบบนเครื่องที่ผูกกับบุคลากรอื่น' });
            } else if (d) thisDevice = d.status;
          }
          const pending = approver ? (await store.devicesOfOrg(org)).filter((d) => d.status === 'PENDING' && d.user_id !== uid).length : 0;
          return reply(200, { ok: true, mode, this_device: thisDevice, devices: mine.filter((d) => d.status === 'ACTIVE' || d.status === 'PENDING').map(publicDevice), approver, pending_approvals: pending });
        }

        // ---------------- ลงทะเบียนเครื่อง (ทุกครั้งต้องรออนุมัติ) ----------------
        case 'register-options': {
          const c = await store.createChallenge({ user_id: uid, purpose: 'REGISTER', challenge: randomChallenge(), event_type: null });
          const mine = await store.devicesOfUser(uid);
          return reply(200, {
            ok: true, challenge_id: c.id, challenge: c.challenge, rp_id: rp().rpId,
            user: { id: btoa(uid).replace(/=+$/, ''), name: me.employee_code, display_name: `${me.first_name} ${me.last_name}` },
            exclude_credentials: mine.filter((d) => d.status === 'ACTIVE' || d.status === 'PENDING').map((d) => d.credential_id),
          });
        }
        case 'register': {
          const cid = str(body.challenge_id, 64); const spki = str(body.device_public_key, 400); const sig = str(body.device_signature, 200);
          const w = (body.webauthn ?? {}) as Record<string, unknown>;
          const att = str(w.attestationObject, 8000); const cdj = str(w.clientDataJSON, 2000);
          if (!cid || !UUID_RE.test(cid) || !spki || !sig || !att || !cdj) return deny(400, 'BAD_REQUEST', 'ข้อมูลลงทะเบียนไม่ครบ');
          const ch = await store.takeChallenge(cid, uid, 'REGISTER');
          if (!ch) { await log({ event_type: 'CHALLENGE_INVALID', result: 'DENY', reason: 'ลงทะเบียน: challenge หมดอายุ/ใช้แล้ว/ไม่ใช่ของผู้ใช้' }); return deny(400, 'CHALLENGE_INVALID', 'คำขอหมดอายุ กรุณาลองใหม่'); }
          const keyId = await deviceKeyId(spki);
          if (!(await verifyDeviceSignature(spki, deviceMessage('REGISTER', ch.challenge, uid), sig))) {
            await log({ device_ref: ref(keyId), event_type: 'DEVICE_SIGNATURE_INVALID', result: 'DENY', reason: 'ลงทะเบียน: ลายมือชื่อกุญแจประจำเครื่องไม่ถูกต้อง' });
            return deny(400, 'DEVICE_SIGNATURE_INVALID', 'ตรวจสอบกุญแจประจำเครื่องไม่ผ่าน');
          }
          const existing = await store.deviceByKey(keyId);
          if (existing && existing.user_id !== uid) {
            await log({ device_id: existing.id, device_ref: ref(keyId), related_user_id: existing.user_id, event_type: 'DEVICE_OWNED_BY_OTHER', result: 'DENY', reason: 'พยายามลงทะเบียนเครื่องที่ผูกกับบุคลากรอื่นอยู่แล้ว' });
            return deny(409, 'DEVICE_OWNED_BY_OTHER', 'เครื่องนี้ลงทะเบียนกับบุคลากรอื่นแล้ว ไม่สามารถใช้ลงเวลาของท่านได้ — ระบบแจ้งผู้ดูแลตรวจสอบแล้ว');
          }
          if (existing && (existing.status === 'ACTIVE' || existing.status === 'PENDING')) return deny(409, `DEVICE_ALREADY_${existing.status}`, existing.status === 'ACTIVE' ? 'เครื่องนี้ลงทะเบียนและใช้งานได้แล้ว' : 'เครื่องนี้รออนุมัติอยู่แล้ว');
          if (existing) return deny(409, 'DEVICE_KEY_RETIRED', 'กุญแจของเครื่องนี้ถูกยกเลิกแล้ว ระบบจะสร้างกุญแจใหม่ — กรุณากดลงทะเบียนอีกครั้ง');
          let reg;
          try { reg = await verifyRegistration({ attestationObject: att, clientDataJSON: cdj }, ch.challenge, rp()); }
          catch (e) {
            if (!(e instanceof VerifyError)) throw e;
            await log({ device_ref: ref(keyId), event_type: `REGISTER_${e.code}`, result: 'DENY', reason: e.message });
            return deny(400, e.code, e.message);
          }
          if (await store.deviceByCredential(reg.credentialId)) return deny(409, 'CREDENTIAL_EXISTS', 'Passkey นี้ลงทะเบียนแล้ว');
          const mine = await store.devicesOfUser(uid);
          for (const p of mine.filter((d) => d.status === 'PENDING')) await store.updateDevice(p.id, 'PENDING', { status: 'REJECTED', decision_note: 'ยกเลิกอัตโนมัติ: ผู้ยื่นลงทะเบียนเครื่องใหม่' });
          const active = mine.find((d) => d.status === 'ACTIVE');
          const d = await store.insertDevice({
            organization_id: org, user_id: uid, device_key_id: keyId, device_public_key: spki, credential_id: reg.credentialId,
            credential_jwk: reg.key.jwk, credential_alg: reg.key.alg, sign_count: reg.signCount, backup_eligible: reg.backupEligible,
            aaguid: reg.aaguid ?? null, label: str(body.label, 80) ?? null, platform: str(body.platform, 40) ?? null,
            status: 'PENDING', replaces_device_id: active?.id ?? null,
          });
          await log({ device_id: d.id, device_ref: ref(keyId), event_type: active ? 'DEVICE_CHANGE_REQUESTED' : 'DEVICE_REGISTER_REQUESTED', result: 'INFO',
            reason: reg.backupEligible ? 'Passkey ซิงก์ข้ามอุปกรณ์ได้ (ใช้กุญแจประจำเครื่องเป็นตัวผูกเครื่อง)' : null });
          return reply(200, { ok: true, code: 'PENDING_APPROVAL', message: 'ส่งคำขอลงทะเบียนเครื่องแล้ว — รอผู้อำนวยการ/ผู้ดูแลระบบอนุมัติ', device: publicDevice(d) });
        }
        case 'cancel-pending': {
          const p = (await store.devicesOfUser(uid)).find((d) => d.status === 'PENDING');
          if (!p) return deny(404, 'NOT_FOUND', 'ไม่มีคำขอที่รออนุมัติ');
          await store.updateDevice(p.id, 'PENDING', { status: 'REJECTED', decision_note: 'ผู้ยื่นยกเลิกคำขอ' });
          await log({ device_id: p.id, device_ref: ref(p.device_key_id), event_type: 'DEVICE_REQUEST_CANCELLED', result: 'INFO' });
          return reply(200, { ok: true, message: 'ยกเลิกคำขอแล้ว' });
        }
        case 'report-lost': {
          const a = (await store.devicesOfUser(uid)).find((d) => d.status === 'ACTIVE');
          if (!a) return deny(404, 'NOT_FOUND', 'ไม่มีเครื่องที่ใช้งานอยู่');
          await store.updateDevice(a.id, 'ACTIVE', { status: 'REVOKED', revoked_at: new Date().toISOString(), revoked_by: uid, revoke_reason: 'LOST' });
          await log({ device_id: a.id, device_ref: ref(a.device_key_id), event_type: 'DEVICE_REPORTED_LOST', result: 'INFO', reason: 'บุคลากรแจ้งเครื่องสูญหาย/ใช้งานไม่ได้ — ระงับทันที' });
          return reply(200, { ok: true, message: 'ระงับเครื่องเดิมแล้ว — ลงทะเบียนเครื่องใหม่และรออนุมัติ ระหว่างนี้ยื่นคำขอลงเวลาด้วยเหตุจำเป็นได้' });
        }

        // ---------------- ยืนยันก่อนลงเวลา ----------------
        case 'check-options': {
          const et = body.event_type === 'CHECK_IN' || body.event_type === 'CHECK_OUT' ? body.event_type : null;
          if (!et) return deny(400, 'BAD_REQUEST', 'ประเภทการลงเวลาไม่ถูกต้อง');
          // ตรวจล่วงหน้าจากกุญแจที่เครื่องแจ้งมา (ยังไม่ใช่หลักฐาน — หลักฐานจริงคือลายมือชื่อในขั้น check) เพื่อไม่ให้ขอปลดล็อกโดยเปล่าประโยชน์
          const active = (await store.devicesOfUser(uid)).find((d) => d.status === 'ACTIVE');
          const claimed = str(body.device_public_key, 400);
          const claimedKey = claimed ? await deviceKeyId(claimed) : null;
          if (claimedKey && claimedKey !== active?.device_key_id) {
            const owner = await store.deviceByKey(claimedKey);
            const other = Boolean(owner && owner.user_id !== uid);
            const code = other ? 'DEVICE_OWNED_BY_OTHER' : owner ? `DEVICE_${owner.status}` : active ? 'UNREGISTERED_DEVICE' : 'NO_ACTIVE_DEVICE';
            await log({ device_id: owner?.id ?? null, device_ref: ref(claimedKey), related_user_id: other ? owner!.user_id : null,
              event_type: other ? 'ACCOUNT_SWITCH_BLOCKED' : code, result: 'DENY',
              reason: 'ตรวจก่อนลงเวลา: ' + (other ? DENY_TEXT.DEVICE_OWNED_BY_OTHER : owner ? DENY_TEXT.DEVICE_OTHER : DENY_TEXT.UNREGISTERED_DEVICE) });
            return deny(403, code, MESSAGE[code] ?? MESSAGE.UNREGISTERED_DEVICE);
          }
          if (!active) { await log({ event_type: 'NO_ACTIVE_DEVICE', result: 'DENY', reason: 'ยังไม่มีเครื่องที่อนุมัติ' }); return deny(403, 'NO_ACTIVE_DEVICE', 'ยังไม่มีโทรศัพท์ที่ได้รับอนุมัติ กรุณาลงทะเบียนเครื่องที่เมนู "อุปกรณ์ของฉัน"'); }
          const c = await store.createChallenge({ user_id: uid, purpose: 'CHECK', challenge: randomChallenge(), event_type: et });
          return reply(200, { ok: true, challenge_id: c.id, challenge: c.challenge, rp_id: rp().rpId, allow_credentials: [active.credential_id] });
        }
        case 'check': {
          const cid = str(body.challenge_id, 64); const spki = str(body.device_public_key, 400); const sig = str(body.device_signature, 200);
          const a = (body.assertion ?? {}) as Record<string, unknown>;
          const input = { credentialId: str(a.credentialId, 1500), authenticatorData: str(a.authenticatorData, 2000), clientDataJSON: str(a.clientDataJSON, 2000), signature: str(a.signature, 1000) };
          if (!cid || !UUID_RE.test(cid) || !spki || !sig || !input.credentialId || !input.authenticatorData || !input.clientDataJSON || !input.signature) return deny(400, 'BAD_REQUEST', 'ข้อมูลยืนยันไม่ครบ');
          const ch = await store.takeChallenge(cid, uid, 'CHECK');
          if (!ch || !ch.event_type) { await log({ event_type: 'CHALLENGE_INVALID', result: 'DENY', reason: 'ลงเวลา: challenge หมดอายุ/ใช้แล้ว/ไม่ใช่ของผู้ใช้ (อาจเป็นการส่งซ้ำ)' }); return deny(400, 'CHALLENGE_INVALID', 'คำขอยืนยันหมดอายุหรือถูกใช้แล้ว กรุณาลองใหม่'); }
          const keyId = await deviceKeyId(spki);
          // พิสูจน์ก่อนว่าผู้ส่งถือกุญแจลับของเครื่องนี้จริง (กันการอ้างกุญแจของผู้อื่น)
          if (!(await verifyDeviceSignature(spki, deviceMessage('CHECK', ch.challenge, uid, ch.event_type), sig))) {
            await log({ device_ref: ref(keyId), event_type: 'DEVICE_SIGNATURE_INVALID', result: 'DENY', reason: 'ลงเวลา: ลายมือชื่อกุญแจประจำเครื่องไม่ถูกต้อง (อาจคัดลอกข้อมูลจากเครื่องอื่น)' });
            return deny(403, 'DEVICE_SIGNATURE_INVALID', 'ตรวจสอบเครื่องไม่ผ่าน');
          }
          const active = (await store.devicesOfUser(uid)).find((d) => d.status === 'ACTIVE');
          if (!active || active.device_key_id !== keyId) {
            const owner = await store.deviceByKey(keyId);
            if (owner && owner.user_id !== uid) {
              await log({ device_id: owner.id, device_ref: ref(keyId), related_user_id: owner.user_id, event_type: 'ACCOUNT_SWITCH_BLOCKED', result: 'DENY', reason: 'ลงเวลาด้วยบัญชีอื่นบนเครื่องที่ผูกกับบุคลากรอื่น' });
              return deny(403, 'DEVICE_OWNED_BY_OTHER', 'เครื่องนี้ผูกกับบุคลากรอื่น ไม่สามารถใช้ลงเวลาของท่านได้ — ระบบบันทึกเหตุการณ์แล้ว');
            }
            const code = !active ? 'NO_ACTIVE_DEVICE' : owner ? `DEVICE_${owner.status}` : 'UNREGISTERED_DEVICE';
            await log({ device_id: owner?.id ?? null, device_ref: ref(keyId), event_type: code, result: 'DENY', reason: owner ? `เครื่องนี้สถานะ ${owner.status}` : DENY_TEXT.UNREGISTERED_DEVICE });
            return deny(403, code, MESSAGE[code] ?? MESSAGE.UNREGISTERED_DEVICE);
          }
          if (input.credentialId !== active.credential_id) {
            await log({ device_id: active.id, device_ref: ref(keyId), event_type: 'CREDENTIAL_MISMATCH', result: 'DENY', reason: 'Passkey ไม่ตรงกับที่ลงทะเบียน' });
            return deny(403, 'CREDENTIAL_MISMATCH', 'Passkey ไม่ตรงกับที่ลงทะเบียนไว้');
          }
          let signCount: number;
          try {
            ({ signCount } = await verifyAssertion(input as AssertionInput, { jwk: active.credential_jwk, alg: active.credential_alg } as CredentialKey, Number(active.sign_count), ch.challenge, rp()));
          } catch (e) {
            if (!(e instanceof VerifyError)) throw e;
            await log({ device_id: active.id, device_ref: ref(keyId), event_type: `CHECK_${e.code}`, result: 'DENY', reason: e.message });
            return deny(403, e.code, e.message);
          }
          await store.touchDevice(active.id, signCount);
          const pass = await store.issuePass({ user_id: uid, device_id: active.id, event_type: ch.event_type });
          await log({ device_id: active.id, device_ref: ref(keyId), event_type: 'DEVICE_CHECK_PASSED', result: 'ALLOW', reason: ch.event_type });
          return reply(200, { ok: true, code: 'VERIFIED', event_type: ch.event_type, pass_expires_at: pass.expires_at });
        }

        // ---------------- ผู้มีอำนาจ (ผู้อำนวยการ / ผู้ดูแลระบบ) ----------------
        case 'admin-list': {
          if (!approver) return deny(403, 'NOT_AUTHORIZED', 'ไม่มีสิทธิ์');
          const days = Math.min(Math.max(Number(body.days) || 30, 1), 180);
          const since = new Date(Date.now() - days * 86400000).toISOString();
          const [devices, events, people, mode] = await Promise.all([store.devicesOfOrg(org), store.events(org, since), store.people(org), store.getMode(org)]);
          return reply(200, { ok: true, mode, devices: devices.map(publicDevice), events, people, me: uid });
        }
        case 'decide': {
          if (!approver) return deny(403, 'NOT_AUTHORIZED', 'ไม่มีสิทธิ์');
          const id = str(body.device_id, 64); if (!id || !UUID_RE.test(id)) return deny(400, 'BAD_REQUEST', 'ไม่ระบุอุปกรณ์');
          const d = await store.deviceById(id);
          if (!d || d.organization_id !== org) return deny(404, 'NOT_FOUND', 'ไม่พบคำขอ');
          if (d.user_id === uid) return deny(403, 'SELF_APPROVAL', 'อนุมัติอุปกรณ์ของตนเองไม่ได้ — ให้ผู้มีอำนาจอีกคนพิจารณา');
          if (d.status !== 'PENDING') return deny(409, 'NOT_PENDING', 'คำขอนี้ถูกพิจารณาแล้ว');
          const note = str(body.note, 300) ?? null; const now = new Date().toISOString();
          if (body.approve === true) {
            const active = (await store.devicesOfUser(d.user_id)).find((x) => x.status === 'ACTIVE');
            if (active) await store.updateDevice(active.id, 'ACTIVE', { status: 'REVOKED', revoked_at: now, revoked_by: uid, revoke_reason: 'REPLACED' });
            if (!(await store.updateDevice(d.id, 'PENDING', { status: 'ACTIVE', decided_by: uid, decided_at: now, decision_note: note }))) return deny(409, 'NOT_PENDING', 'คำขอนี้ถูกพิจารณาแล้ว');
            await log({ user_id: d.user_id, device_id: d.id, device_ref: ref(d.device_key_id), related_user_id: uid, event_type: active ? 'DEVICE_CHANGE_APPROVED' : 'DEVICE_APPROVED', result: 'INFO', reason: active ? 'ยกเลิกเครื่องเดิมแล้ว' : null });
            return reply(200, { ok: true, message: active ? 'อนุมัติแล้ว — ยกเลิกเครื่องเดิมและเปิดใช้เครื่องใหม่' : 'อนุมัติแล้ว' });
          }
          if (!(await store.updateDevice(d.id, 'PENDING', { status: 'REJECTED', decided_by: uid, decided_at: now, decision_note: note }))) return deny(409, 'NOT_PENDING', 'คำขอนี้ถูกพิจารณาแล้ว');
          await log({ user_id: d.user_id, device_id: d.id, device_ref: ref(d.device_key_id), related_user_id: uid, event_type: 'DEVICE_REJECTED', result: 'INFO', reason: note });
          return reply(200, { ok: true, message: 'ไม่อนุมัติแล้ว' });
        }
        case 'revoke': {
          if (!approver) return deny(403, 'NOT_AUTHORIZED', 'ไม่มีสิทธิ์');
          const id = str(body.device_id, 64); if (!id || !UUID_RE.test(id)) return deny(400, 'BAD_REQUEST', 'ไม่ระบุอุปกรณ์');
          const d = await store.deviceById(id);
          if (!d || d.organization_id !== org || d.status !== 'ACTIVE') return deny(404, 'NOT_FOUND', 'ไม่พบอุปกรณ์ที่ใช้งานอยู่');
          const reason = body.reason === 'LOST' ? 'LOST' : 'ADMIN';
          await store.updateDevice(d.id, 'ACTIVE', { status: 'REVOKED', revoked_at: new Date().toISOString(), revoked_by: uid, revoke_reason: reason });
          await log({ user_id: d.user_id, device_id: d.id, device_ref: ref(d.device_key_id), related_user_id: uid, event_type: 'DEVICE_REVOKED', result: 'INFO', reason: str(body.note, 200) ?? reason });
          return reply(200, { ok: true, message: 'ระงับอุปกรณ์แล้ว' });
        }
        case 'set-mode': {
          if (!approver) return deny(403, 'NOT_AUTHORIZED', 'ไม่มีสิทธิ์');
          const mode = body.mode;
          if (mode !== 'OFF' && mode !== 'MONITOR' && mode !== 'ENFORCE') return deny(400, 'BAD_REQUEST', 'โหมดไม่ถูกต้อง');
          await store.setMode(org, mode, uid);
          await log({ event_type: 'MODE_CHANGED', result: 'INFO', reason: mode });
          return reply(200, { ok: true, mode, message: `ตั้งโหมดเป็น ${mode} แล้ว` });
        }
        default:
          return deny(400, 'BAD_REQUEST', 'ไม่รู้จักคำสั่ง');
      }
    } catch (e) {
      if (e instanceof VerifyError) return deny(400, e.code, e.message);
      throw e;
    }
  }
}

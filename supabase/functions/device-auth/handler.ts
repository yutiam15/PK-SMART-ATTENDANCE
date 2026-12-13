// ตรรกะ Edge Function device-auth (คำสั่ง 029/2569) — ผูกโทรศัพท์กับบุคลากร · ยืนยันตัวตนด้วย Passkey · ออกบัตรผ่านลงเวลา
// แยกจาก Deno.serve และแยกที่เก็บข้อมูล (Store) เพื่อทดสอบอัตโนมัติใน Node/Vitest และ Playwright ได้ด้วยตรรกะเดียวกับ Production
// ไม่มี import ภายนอก · ใช้ Web Crypto มาตรฐาน
import {
  VerifyError, deviceKeyId, deviceMessage, kioskMessage, type AssertionInput, randomChallenge, verifyAssertion, verifyDeviceSignature, verifyRegistration,
  type CredentialKey, type RpConfig,
} from './webauthn.ts';
import { PIN_HARD_LOCK_AFTER, PIN_HARD_LOCK_UNTIL, PIN_LOCK_MINUTES, PIN_MAX_FAILS, hashPin, pinProblem, verifyPin } from './pin.ts';

export type Mode = 'OFF' | 'MONITOR' | 'ENFORCE';
export type DeviceStatus = 'PENDING' | 'ACTIVE' | 'REJECTED' | 'REVOKED';
export interface Profile { id: string; organization_id: string; status: string; first_name: string; last_name: string; employee_code: string }
export interface Device {
  id: string; organization_id: string; user_id: string; device_key_id: string; device_public_key: string; credential_id: string;
  credential_jwk: JsonWebKey; credential_alg: number; sign_count: number; backup_eligible: boolean; aaguid: string | null;
  label: string | null; platform: string | null; status: DeviceStatus; replaces_device_id: string | null; requested_at: string;
  decided_by: string | null; decided_at: string | null; decision_note: string | null; revoked_at: string | null; revoke_reason: string | null; last_used_at: string | null;
}
/** ประเภทรายการที่ออกบัตรผ่านจากโทรศัพท์ได้: ลงเวลาราชการ และปฏิบัติงานนอกเวลา (คำสั่ง 037/2569) · เครื่องกลางยังรับเฉพาะ CHECK_IN/CHECK_OUT */
export const CHECK_EVENT_TYPES: readonly string[] = ['CHECK_IN', 'CHECK_OUT', 'OT_START', 'OT_END'];
export interface Challenge { id: string; user_id: string | null; kiosk_id?: string | null; purpose: 'REGISTER' | 'CHECK' | 'KIOSK_REGISTER' | 'KIOSK'; challenge: string; event_type: string | null }
export interface Kiosk {
  id: string; organization_id: string; device_key_id: string; device_public_key: string; label: string; status: 'ACTIVE' | 'REVOKED';
  registered_by: string; registered_at: string; revoked_by: string | null; revoked_at: string | null; last_used_at: string | null;
}
export interface KioskPin { user_id: string; organization_id: string; pin_hash: string; failed_count: number; lock_count: number; locked_until: string | null; updated_at: string }
export type KioskMode = 'OFF' | 'PILOT' | 'ALL';
export interface KioskSettings { mode: KioskMode; pilot_user_ids: string[] }
export const KIOSK_PILOT_MAX = 20;
/** สิทธิ์ใช้เครื่องกลางของบุคลากร ตามการเปิดใช้ของหน่วยงาน */
export const kioskAllowed = (s: KioskSettings, uid: string) => s.mode === 'ALL' || (s.mode === 'PILOT' && s.pilot_user_ids.includes(uid));
export interface KioskRecordInput {
  kiosk_id: string; challenge_id: string; user_id: string; event_type: string; latitude: number; longitude: number; accuracy: number;
  position_timestamp: string; client_time: string; idempotency_key: string;
}
export interface SecurityEvent {
  organization_id: string | null; user_id: string | null; device_id?: string | null; device_ref?: string | null; related_user_id?: string | null;
  kiosk_id?: string | null; event_type: string; result: 'ALLOW' | 'DENY' | 'INFO'; reason?: string | null; created_at?: string;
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
  // ---- จุดลงเวลาเครื่องกลาง ----
  kioskByKey(keyId: string): Promise<Kiosk | null>;
  kioskById(id: string): Promise<Kiosk | null>;
  kiosksOfOrg(orgId: string): Promise<Kiosk[]>;
  insertKiosk(k: Pick<Kiosk, 'organization_id' | 'device_key_id' | 'device_public_key' | 'label' | 'registered_by'>): Promise<Kiosk>;
  revokeKiosk(id: string, actor: string): Promise<boolean>;
  /** ใช้ challenge ของเครื่องกลาง (ครั้งเดียว · ยังไม่หมดอายุ) */
  takeKioskChallenge(id: string, kioskId: string): Promise<Challenge | null>;
  profileByCode(orgId: string, employeeCode: string): Promise<Profile | null>;
  getPin(userId: string): Promise<KioskPin | null>;
  savePin(userId: string, orgId: string, pinHash: string): Promise<void>;
  updatePin(userId: string, patch: Partial<Pick<KioskPin, 'failed_count' | 'lock_count' | 'locked_until'>>): Promise<void>;
  /** compare-and-set ตัวนับ PIN: เปลี่ยนได้เฉพาะเมื่อค่าเดิมยังตรง (กันคำขอพร้อมกันหลายรายการเดา PIN เกินจำนวน) */
  casPin(userId: string, expect: Pick<KioskPin, 'failed_count' | 'lock_count'>, patch: Partial<Pick<KioskPin, 'failed_count' | 'lock_count' | 'locked_until'>>): Promise<boolean>;
  getKioskSettings(orgId: string): Promise<KioskSettings>;
  setKioskSettings(orgId: string, s: KioskSettings, actor: string): Promise<void>;
  deletePin(userId: string): Promise<void>;
  pinsOfOrg(orgId: string): Promise<Pick<KioskPin, 'user_id' | 'failed_count' | 'locked_until' | 'updated_at'>[]>;
  kioskFailures(kioskId: string, sinceISO: string): Promise<number>;
  /** device_guard.kiosk_record: ออกบัตรผ่าน (ผูกเครื่องกลาง) + record_attendance ในนามบุคลากร ในธุรกรรมเดียว */
  kioskRecord(input: KioskRecordInput): Promise<Record<string, unknown>>;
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
          const [pin, ks] = await Promise.all([store.getPin(uid), store.getKioskSettings(org)]);
          let thisKiosk: string | null = null;
          const kspki = str(body.kiosk_public_key, 400);
          if (kspki && approver) { const k = await store.kioskByKey(await deviceKeyId(kspki)); if (k && k.organization_id === org) thisKiosk = k.status === 'ACTIVE' ? k.label : null; }
          return reply(200, { ok: true, mode, this_device: thisDevice, devices: mine.filter((d) => d.status === 'ACTIVE' || d.status === 'PENDING').map(publicDevice), approver, pending_approvals: pending,
            kiosk_pin: pin ? { set: true, locked: Boolean(pin.locked_until && Date.parse(pin.locked_until) > Date.now()), updated_at: pin.updated_at } : { set: false, locked: false }, this_kiosk: thisKiosk,
            kiosk: { mode: ks.mode, eligible: kioskAllowed(ks, uid) } });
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
          if (await store.kioskByKey(keyId)) {
            await log({ device_ref: ref(keyId), event_type: 'KIOSK_KEY_AS_PHONE', result: 'DENY', reason: 'พยายามลงทะเบียนเครื่องกลางเป็นโทรศัพท์ส่วนตัว' });
            return deny(409, 'KEY_IS_KIOSK', 'เครื่องนี้เป็นจุดลงเวลาเครื่องกลางของสำนักงาน ลงทะเบียนเป็นโทรศัพท์ส่วนตัวไม่ได้');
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
          const et = typeof body.event_type === 'string' && CHECK_EVENT_TYPES.includes(body.event_type) ? body.event_type : null;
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
          const [devices, events, people, mode, kiosks, pins, ks] = await Promise.all([store.devicesOfOrg(org), store.events(org, since), store.people(org), store.getMode(org), store.kiosksOfOrg(org), store.pinsOfOrg(org), store.getKioskSettings(org)]);
          const now = Date.now();
          return reply(200, { ok: true, mode, devices: devices.map(publicDevice), events, people, me: uid,
            kiosks: kiosks.map((k) => ({ id: k.id, label: k.label, status: k.status, device_ref: ref(k.device_key_id), registered_at: k.registered_at, registered_by: k.registered_by, revoked_at: k.revoked_at, last_used_at: k.last_used_at })),
            kiosk_pins: pins.map((x) => ({ user_id: x.user_id, locked: Boolean(x.locked_until && Date.parse(x.locked_until) > now), updated_at: x.updated_at })),
            kiosk_settings: ks });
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
        // ---------------- PIN สำหรับจุดลงเวลาเครื่องกลาง (ของตนเอง) ----------------
        case 'kiosk-pin-set': {
          const ks = await store.getKioskSettings(org);
          if (ks.mode === 'OFF') return deny(403, 'KIOSK_DISABLED', 'หน่วยงานยังไม่เปิดใช้จุดลงเวลาเครื่องกลาง');
          if (!kioskAllowed(ks, uid)) return deny(403, 'KIOSK_NOT_IN_PILOT', 'อยู่ระหว่างทดลองนำร่อง เฉพาะบุคลากรที่ได้รับเลือก');
          const problem = pinProblem(body.pin);
          if (problem) return deny(400, 'PIN_WEAK', problem);
          await store.savePin(uid, org, await hashPin(body.pin as string));
          await log({ event_type: 'KIOSK_PIN_SET', result: 'INFO', reason: 'ตั้ง/เปลี่ยน PIN เครื่องกลาง' });
          return reply(200, { ok: true, message: 'ตั้ง PIN สำหรับเครื่องกลางแล้ว — ห้ามบอก PIN แก่ผู้อื่น' });
        }
        case 'kiosk-pin-clear': {
          await store.deletePin(uid);
          await log({ event_type: 'KIOSK_PIN_CLEARED', result: 'INFO' });
          return reply(200, { ok: true, message: 'ยกเลิก PIN เครื่องกลางแล้ว' });
        }

        // ---------------- จุดลงเวลาเครื่องกลาง (ผู้มีอำนาจ) ----------------
        case 'kiosk-pin-unlock': {
          if (!approver) return deny(403, 'NOT_AUTHORIZED', 'ไม่มีสิทธิ์');
          const id = str(body.user_id, 64); if (!id || !UUID_RE.test(id)) return deny(400, 'BAD_REQUEST', 'ไม่ระบุบุคลากร');
          const p = await store.profile(id); if (!p || p.organization_id !== org) return deny(404, 'NOT_FOUND', 'ไม่พบบุคลากร');
          await store.updatePin(id, { failed_count: 0, lock_count: 0, locked_until: null });
          await log({ user_id: id, related_user_id: uid, event_type: 'KIOSK_PIN_UNLOCKED', result: 'INFO' });
          return reply(200, { ok: true, message: 'ปลดล็อก PIN แล้ว' });
        }
        case 'kiosk-settings': {
          if (!approver) return deny(403, 'NOT_AUTHORIZED', 'ไม่มีสิทธิ์');
          const m = body.mode;
          if (m !== 'OFF' && m !== 'PILOT' && m !== 'ALL') return deny(400, 'BAD_REQUEST', 'โหมดไม่ถูกต้อง');
          const raw = Array.isArray(body.pilot_user_ids) ? body.pilot_user_ids : [];
          const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)))];
          if (ids.length !== raw.length || ids.length > KIOSK_PILOT_MAX) return deny(400, 'BAD_REQUEST', `เลือกผู้ทดลองนำร่องได้ไม่เกิน ${KIOSK_PILOT_MAX} คน`);
          if (m === 'PILOT' && ids.length === 0) return deny(400, 'BAD_REQUEST', 'เลือกบุคลากรที่ทดลองนำร่องอย่างน้อย 1 คน');
          const people = new Set((await store.people(org)).map((p) => p.id));
          if (ids.some((x) => !people.has(x))) return deny(400, 'BAD_REQUEST', 'มีบุคลากรที่ไม่อยู่ในหน่วยงาน');
          await store.setKioskSettings(org, { mode: m, pilot_user_ids: ids }, uid);
          await log({ event_type: 'KIOSK_SETTINGS_CHANGED', result: 'INFO', reason: m === 'PILOT' ? `PILOT ${ids.length} คน` : m });
          return reply(200, { ok: true, message: m === 'OFF' ? 'ปิดการใช้จุดลงเวลาเครื่องกลางแล้ว' : m === 'PILOT' ? `เปิดทดลองนำร่อง ${ids.length} คน` : 'เปิดใช้จุดลงเวลาเครื่องกลางกับบุคลากรทุกคนแล้ว' });
        }
        case 'kiosk-register-options': {
          if (!approver) return deny(403, 'NOT_AUTHORIZED', 'ไม่มีสิทธิ์');
          const c = await store.createChallenge({ user_id: uid, purpose: 'KIOSK_REGISTER', challenge: randomChallenge(), event_type: null });
          return reply(200, { ok: true, challenge_id: c.id, challenge: c.challenge });
        }
        case 'kiosk-register': {
          if (!approver) return deny(403, 'NOT_AUTHORIZED', 'ไม่มีสิทธิ์');
          const cid = str(body.challenge_id, 64); const spki = str(body.kiosk_public_key, 400); const sig = str(body.signature, 200); const label = str(body.label, 80)?.trim();
          if (!cid || !UUID_RE.test(cid) || !spki || !sig || !label) return deny(400, 'BAD_REQUEST', 'ข้อมูลไม่ครบ (ต้องมีชื่อจุดลงเวลา)');
          const ch = await store.takeChallenge(cid, uid, 'KIOSK_REGISTER');
          if (!ch) return deny(400, 'CHALLENGE_INVALID', 'คำขอหมดอายุ กรุณาลองใหม่');
          const keyId = await deviceKeyId(spki);
          if (!(await verifyDeviceSignature(spki, deviceMessage('KIOSK_REGISTER', ch.challenge, uid), sig))) return deny(400, 'DEVICE_SIGNATURE_INVALID', 'ตรวจสอบกุญแจของเครื่องไม่ผ่าน');
          if (await store.deviceByKey(keyId)) {
            await log({ device_ref: ref(keyId), event_type: 'PHONE_AS_KIOSK', result: 'DENY', reason: 'พยายามตั้งโทรศัพท์ที่ผูกกับบุคลากรเป็นเครื่องกลาง' });
            return deny(409, 'KEY_IS_PHONE', 'เบราว์เซอร์นี้ผูกเป็นโทรศัพท์ของบุคลากรแล้ว ตั้งเป็นเครื่องกลางไม่ได้ — ใช้เครื่องของสำนักงาน');
          }
          const old = await store.kioskByKey(keyId);
          if (old) return deny(409, old.status === 'ACTIVE' ? 'KIOSK_ALREADY_ACTIVE' : 'KIOSK_KEY_RETIRED', old.status === 'ACTIVE' ? 'เครื่องนี้เป็นจุดลงเวลาอยู่แล้ว' : 'กุญแจของเครื่องนี้ถูกยกเลิกแล้ว ระบบจะสร้างกุญแจใหม่ — กรุณากดอีกครั้ง');
          const k = await store.insertKiosk({ organization_id: org, device_key_id: keyId, device_public_key: spki, label, registered_by: uid });
          await log({ kiosk_id: k.id, device_ref: ref(keyId), event_type: 'KIOSK_REGISTERED', result: 'INFO', reason: label });
          return reply(200, { ok: true, message: `ตั้ง "${label}" เป็นจุดลงเวลาเครื่องกลางแล้ว`, kiosk_id: k.id });
        }
        case 'kiosk-revoke': {
          if (!approver) return deny(403, 'NOT_AUTHORIZED', 'ไม่มีสิทธิ์');
          const id = str(body.kiosk_id, 64); if (!id || !UUID_RE.test(id)) return deny(400, 'BAD_REQUEST', 'ไม่ระบุเครื่องกลาง');
          const k = await store.kioskById(id);
          if (!k || k.organization_id !== org || k.status !== 'ACTIVE') return deny(404, 'NOT_FOUND', 'ไม่พบเครื่องกลางที่ใช้งานอยู่');
          await store.revokeKiosk(id, uid);
          await log({ kiosk_id: id, device_ref: ref(k.device_key_id), event_type: 'KIOSK_REVOKED', result: 'INFO', reason: k.label });
          return reply(200, { ok: true, message: 'ระงับเครื่องกลางแล้ว' });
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

// =====================================================================================
// Edge Function "kiosk" — จุดลงเวลาเครื่องกลาง (ไม่มี Session ผู้ใช้บนเครื่องกลาง)
// ยืนยัน 2 ชั้น: (1) ลายมือชื่อกุญแจเครื่องกลางที่ลงทะเบียน (2) รหัสบุคลากร + PIN · บันทึกผ่าน record_attendance เดิม
// =====================================================================================
const KIOSK_FAIL_WINDOW_MIN = 10;
const KIOSK_FAIL_LIMIT = 20;
const BAD_LOGIN = 'รหัสบุคลากรหรือ PIN ไม่ถูกต้อง';
export function makeKioskHandler({ env, store }: Omit<HandlerDeps, 'verifyJwt'>) {
  const ALLOWED_ORIGIN = env('ALLOWED_ORIGIN') ?? '';
  const cors = { 'Access-Control-Allow-Origin': ALLOWED_ORIGIN, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' };
  const headers = { ...cors, 'Content-Type': 'application/json' };
  const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers });
  const deny = (status: number, code: string, message: string) => reply(status, { ok: false, code, message });
  return async (req: Request): Promise<Response> => {
    try { return await serve(req); } catch (e) {
      console.error('kiosk error', e instanceof Error ? e.message : e);
      return deny(500, 'SERVER_ERROR', 'ระบบจุดลงเวลาขัดข้อง — ไม่ได้บันทึกเวลา กรุณาลองใหม่ หรือยื่นคำขอลงเวลาด้วยเหตุจำเป็น');
    }
  };
  async function serve(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response('ok', { headers });
    if (req.method !== 'POST') return deny(405, 'METHOD', 'method not allowed');
    if (!ALLOWED_ORIGIN) return deny(500, 'NOT_CONFIGURED', 'ยังไม่ได้ตั้งค่า ALLOWED_ORIGIN');
    if (req.headers.get('origin') !== ALLOWED_ORIGIN) return deny(403, 'ORIGIN', 'origin not allowed');
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return deny(400, 'BAD_REQUEST', 'รูปแบบคำขอไม่ถูกต้อง'); }
    const spki = str(body.kiosk_public_key, 400);
    if (!spki) return deny(400, 'BAD_REQUEST', 'ไม่มีกุญแจเครื่องกลาง');
    const keyId = await deviceKeyId(spki).catch(() => null);
    const kiosk = keyId ? await store.kioskByKey(keyId) : null;
    if (!kiosk) return deny(403, 'KIOSK_NOT_REGISTERED', 'เครื่องนี้ยังไม่ได้ตั้งเป็นจุดลงเวลา — ผู้อำนวยการ/ผู้ดูแลระบบเข้าสู่ระบบบนเครื่องนี้แล้วตั้งค่าที่เมนู "อุปกรณ์"');
    if (kiosk.status !== 'ACTIVE') return deny(403, 'KIOSK_REVOKED', 'จุดลงเวลานี้ถูกระงับแล้ว');
    const org = kiosk.organization_id;
    const log = (e: Omit<SecurityEvent, 'organization_id'>) => store.log({ organization_id: org, kiosk_id: kiosk.id, device_ref: ref(kiosk.device_key_id), ...e }).catch(() => undefined);

    const ks = await store.getKioskSettings(org);
    if (ks.mode === 'OFF') return deny(403, 'KIOSK_DISABLED', 'หน่วยงานยังไม่เปิดใช้จุดลงเวลาเครื่องกลาง');
    if (body.action === 'options') {
      const c = await store.createChallenge({ user_id: null, kiosk_id: kiosk.id, purpose: 'KIOSK', challenge: randomChallenge(), event_type: null });
      return reply(200, { ok: true, challenge_id: c.id, challenge: c.challenge, label: kiosk.label, mode: ks.mode });
    }
    if (body.action !== 'punch') return deny(400, 'BAD_REQUEST', 'ไม่รู้จักคำสั่ง');

    const cid = str(body.challenge_id, 64); const sig = str(body.signature, 200);
    const code = typeof body.employee_code === 'string' ? body.employee_code.trim() : '';
    const et = body.event_type === 'CHECK_IN' || body.event_type === 'CHECK_OUT' ? body.event_type : null;
    const idem = str(body.idempotency_key, 80);
    const pos = (body.position ?? {}) as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const lat = num(pos.latitude), lng = num(pos.longitude), acc = num(pos.accuracy);
    const posTs = str(pos.timestamp, 40), clientTime = str(body.client_time, 40);
    if (!cid || !UUID_RE.test(cid) || !sig || !/^[A-Za-z0-9_-]{1,32}$/.test(code) || !et || !idem || !/^[A-Za-z0-9_-]{8,80}$/.test(idem) || typeof body.pin !== 'string') return deny(400, 'BAD_REQUEST', 'ข้อมูลไม่ครบ');
    if (lat === null || lng === null || acc === null || !posTs || !clientTime) return deny(400, 'LOCATION_UNAVAILABLE', 'เครื่องกลางยังไม่ได้รับพิกัด — ตรวจว่าเปิดตำแหน่งที่ตั้งของเครื่องแล้ว');

    const ch = await store.takeKioskChallenge(cid, kiosk.id);
    if (!ch) return deny(400, 'CHALLENGE_INVALID', 'คำขอหมดอายุ กรุณาลองใหม่');
    if (!(await verifyDeviceSignature(spki, kioskMessage(ch.challenge, code, et, idem, { latitude: lat, longitude: lng, accuracy: acc, timestamp: posTs }, clientTime), sig))) {
      await log({ user_id: null, event_type: 'KIOSK_SIGNATURE_INVALID', result: 'DENY', reason: 'ลายมือชื่อเครื่องกลางไม่ถูกต้อง' });
      return deny(403, 'DEVICE_SIGNATURE_INVALID', 'ตรวจสอบเครื่องกลางไม่ผ่าน');
    }
    const since = new Date(Date.now() - KIOSK_FAIL_WINDOW_MIN * 60000).toISOString();
    if ((await store.kioskFailures(kiosk.id, since)) >= KIOSK_FAIL_LIMIT) {
      await log({ user_id: null, event_type: 'KIOSK_THROTTLED', result: 'DENY', reason: `PIN ผิดเกิน ${KIOSK_FAIL_LIMIT} ครั้งใน ${KIOSK_FAIL_WINDOW_MIN} นาที` });
      return deny(429, 'KIOSK_THROTTLED', `มีการใส่ PIN ผิดหลายครั้ง เครื่องกลางพักการใช้งานชั่วคราว ${KIOSK_FAIL_WINDOW_MIN} นาที`);
    }
    const person = await store.profileByCode(org, code);
    let pin = person ? await store.getPin(person.id) : null;
    const lockedMsg = (until: string) => Date.parse(until) - Date.now() > 86_400_000
      ? 'PIN ถูกล็อกเนื่องจากใส่ผิดหลายรอบ — ติดต่อผู้อำนวยการ/ผู้ดูแลระบบเพื่อปลดล็อก หรือเปลี่ยน PIN ในแอป'
      : `PIN ถูกล็อกชั่วคราว ${PIN_LOCK_MINUTES} นาที เนื่องจากใส่ผิดหลายครั้ง — ติดต่อผู้อำนวยการ/ผู้ดูแลระบบเพื่อปลดล็อก`;
    // จองสิทธิ์ลอง 1 ครั้ง "ก่อน" ตรวจ PIN แบบ compare-and-set → คำขอพร้อมกันกี่รายการก็ลองได้ไม่เกิน PIN_MAX_FAILS ครั้งต่อรอบล็อก
    let locked = false; let lockRound = 0;
    if (pin && person) {
      let reserved = false; let lockedUntil: string | null = null;
      for (let i = 0; i < 5 && pin && !reserved; i++) {
        if (pin.locked_until && Date.parse(pin.locked_until) > Date.now()) { lockedUntil = pin.locked_until; break; }
        const expect = { failed_count: pin.failed_count, lock_count: pin.lock_count };
        const fails = expect.failed_count + 1;
        const lock = fails >= PIN_MAX_FAILS;
        const lockCount = expect.lock_count + (lock ? 1 : 0);
        const until = !lock ? null : lockCount >= PIN_HARD_LOCK_AFTER ? PIN_HARD_LOCK_UNTIL : new Date(Date.now() + PIN_LOCK_MINUTES * 60000).toISOString();
        reserved = await store.casPin(person.id, expect, { failed_count: lock ? 0 : fails, lock_count: lockCount, locked_until: until });
        if (reserved) { locked = lock; lockRound = lockCount; } else pin = await store.getPin(person.id);
      }
      if (lockedUntil) {
        await log({ user_id: person.id, event_type: 'KIOSK_PIN_LOCKED', result: 'DENY', reason: 'PIN ถูกล็อก' });
        return deny(423, 'PIN_LOCKED', lockedMsg(lockedUntil));
      }
      if (!reserved) return deny(429, 'BUSY', 'มีคำขอพร้อมกันหลายรายการ กรุณาลองใหม่');
    }
    const okPin = await verifyPin(body.pin, pin?.pin_hash ?? null);
    if (!okPin || !person || person.status !== 'ACTIVE') {
      if (locked && person) await log({ user_id: person.id, event_type: 'KIOSK_PIN_LOCKED', result: 'DENY', reason: lockRound >= PIN_HARD_LOCK_AFTER ? `ล็อกครบ ${PIN_HARD_LOCK_AFTER} รอบ — ต้องให้ผู้อนุมัติปลดล็อก` : `PIN ผิด ${PIN_MAX_FAILS} ครั้ง — ล็อก ${PIN_LOCK_MINUTES} นาที` });
      await log({ user_id: person?.id ?? null, event_type: 'KIOSK_PIN_FAILED', result: 'DENY', reason: !person ? 'ไม่พบรหัสบุคลากร' : !pin ? 'ยังไม่ได้ตั้ง PIN' : person.status !== 'ACTIVE' ? 'บัญชีไม่อยู่ในสถานะใช้งาน' : 'PIN ไม่ถูกต้อง' });
      return deny(401, 'BAD_PIN', BAD_LOGIN);
    }
    await store.updatePin(person.id, { failed_count: 0, lock_count: 0, locked_until: null });   // PIN ถูก → คืนสิทธิ์ที่จองไว้
    if (!kioskAllowed(ks, person.id)) {
      await log({ user_id: person.id, event_type: 'KIOSK_NOT_IN_PILOT', result: 'DENY', reason: 'ไม่อยู่ในรายชื่อทดลองนำร่อง' });
      return deny(403, 'KIOSK_NOT_IN_PILOT', 'อยู่ระหว่างทดลองนำร่อง เฉพาะบุคลากรที่ได้รับเลือก — ใช้การลงเวลาด้วยโทรศัพท์ไปก่อน');
    }
    const r = await store.kioskRecord({ kiosk_id: kiosk.id, challenge_id: ch.id, user_id: person.id, event_type: et, latitude: lat, longitude: lng, accuracy: acc, position_timestamp: posTs, client_time: clientTime, idempotency_key: idem });
    const ok = r.ok === true;
    await log({ user_id: person.id, event_type: 'KIOSK_PUNCH', result: ok ? 'ALLOW' : 'DENY', reason: `${et} ${String(r.code ?? '')}`.slice(0, 200) });
    const ev = (r.event ?? null) as Record<string, unknown> | null;
    return reply(ok ? 200 : 422, { ok, code: r.code, message: r.message, name: `${person.first_name} ${person.last_name}`, event_type: et,
      event: ev ? { reference_no: ev.reference_no, server_timestamp: ev.server_timestamp, location_status: ev.location_status, approval_status: ev.approval_status } : null });
  }
}

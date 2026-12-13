// เครื่องมือทดสอบ device-auth: อุปกรณ์จำลอง (software authenticator สร้าง Passkey จริงด้วย Web Crypto) + ที่เก็บข้อมูลในหน่วยความจำ
// ใช้ร่วมกันใน tests/unit/edge-device-auth.test.ts และ tests/e2e (mock เรียก handler จริง) · ข้อมูลสมมติทั้งหมด
import { b64uEncode, sha256 } from '../../supabase/functions/device-auth/webauthn.ts';
import type { Challenge, Device, Kiosk, KioskPin, KioskRecordInput, KioskSettings, Mode, Profile, SecurityEvent, Store } from '../../supabase/functions/device-auth/handler.ts';

// ---------- CBOR encoder (เฉพาะที่ใช้) ----------
type V = number | string | Uint8Array | V[] | Map<V, V>;
function head(mt: number, n: number): number[] {
  if (n < 24) return [(mt << 5) | n];
  if (n < 256) return [(mt << 5) | 24, n];
  if (n < 65536) return [(mt << 5) | 25, n >> 8, n & 255];
  return [(mt << 5) | 26, (n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function cborEncode(v: V): Uint8Array {
  const out: number[] = [];
  const w = (x: V) => {
    if (typeof x === 'number') out.push(...(x >= 0 ? head(0, x) : head(1, -1 - x)));
    else if (typeof x === 'string') { const b = new TextEncoder().encode(x); out.push(...head(3, b.length), ...b); }
    else if (x instanceof Uint8Array) out.push(...head(2, x.length), ...x);
    else if (Array.isArray(x)) { out.push(...head(4, x.length)); x.forEach(w); }
    else { out.push(...head(5, x.size)); for (const [k, val] of x) { w(k); w(val); } }
  };
  w(v);
  return new Uint8Array(out);
}
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
function rawToDer(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = b.slice(i); if (v[0] & 0x80) v = cat(new Uint8Array([0]), v); return cat(new Uint8Array([0x02, v.length]), v); };
  const body = cat(int(raw.slice(0, 32)), int(raw.slice(32)));
  return cat(new Uint8Array([0x30, body.length]), body);
}

// ---------- Passkey จำลอง (ES256) ----------
export interface SoftCredential { id: Uint8Array; key: CryptoKeyPair; rpId: string; counter: number; uv: boolean; be: boolean }
export async function softCreate(rpId: string, origin: string, challenge: string, opts: { uv?: boolean; be?: boolean; counter?: number } = {}) {
  const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', key.publicKey);
  const id = crypto.getRandomValues(new Uint8Array(32));
  const cred: SoftCredential = { id, key, rpId, counter: opts.counter ?? 0, uv: opts.uv ?? true, be: opts.be ?? false };
  const cose = cborEncode(new Map<V, V>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')]]));
  const flags = 0x01 | 0x40 | (cred.uv ? 0x04 : 0) | (cred.be ? 0x08 : 0);
  const authData = cat(await sha256(new TextEncoder().encode(rpId)), new Uint8Array([flags]), u32(cred.counter), new Uint8Array(16), new Uint8Array([0, id.length]), id, cose);
  const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge, origin }));
  const attestationObject = cborEncode(new Map<V, V>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
  return { cred, response: { attestationObject: b64uEncode(attestationObject), clientDataJSON: b64uEncode(clientDataJSON) } };
}
export async function softAssert(cred: SoftCredential, origin: string, challenge: string, opts: { uv?: boolean; type?: string; rpId?: string; bumpCounter?: boolean } = {}) {
  if (opts.bumpCounter !== false && cred.counter > 0) cred.counter += 1;
  const flags = 0x01 | ((opts.uv ?? cred.uv) ? 0x04 : 0) | (cred.be ? 0x08 : 0);
  const authData = cat(await sha256(new TextEncoder().encode(opts.rpId ?? cred.rpId)), new Uint8Array([flags]), u32(cred.counter));
  const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: opts.type ?? 'webauthn.get', challenge, origin }));
  const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, cred.key.privateKey, cat(authData, await sha256(clientDataJSON)) as Uint8Array<ArrayBuffer>));
  return { credentialId: b64uEncode(cred.id), authenticatorData: b64uEncode(authData), clientDataJSON: b64uEncode(clientDataJSON), signature: b64uEncode(rawToDer(raw)) };
}

// ---------- กุญแจประจำเครื่องจำลอง ----------
export async function softDeviceKey() {
  const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']) as CryptoKeyPair;
  const spki = b64uEncode(await crypto.subtle.exportKey('spki', key.publicKey));
  return { key, spki, sign: async (msg: Uint8Array) => b64uEncode(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, msg as Uint8Array<ArrayBuffer>)) };
}

// ---------- ที่เก็บข้อมูลในหน่วยความจำ (พฤติกรรมเดียวกับตาราง/constraint ในฐานข้อมูล) ----------
export interface MemState {
  profiles: Profile[]; roles: Record<string, string[]>; mode: Record<string, Mode>; devices: Device[]; challenges: (Challenge & { expires: number; used: boolean })[];
  passes: { id: string; user_id: string; device_id: string | null; kiosk_id?: string | null; kiosk_challenge_id?: string | null; event_type: string; expires: number; used: boolean }[]; events: SecurityEvent[];
  kiosks: Kiosk[]; pins: KioskPin[]; kioskSettings: Record<string, KioskSettings>;
  /** จำลอง record_attendance (เรียกหลังออกบัตรผ่านของเครื่องกลาง) — ค่าเริ่มต้น: บันทึกสำเร็จ */
  record?: (input: KioskRecordInput) => Record<string, unknown>;
  recorded: KioskRecordInput[];
}
let seq = 0;
const uuid = () => `00000000-0000-4000-b000-${String(++seq).padStart(12, '0')}`;
export function memoryStore(st: MemState, now: () => number = Date.now): Store {
  return {
    profile: async (id) => st.profiles.find((p) => p.id === id) ?? null,
    roles: async (id) => st.roles[id] ?? [],
    people: async (org) => st.profiles.filter((p) => p.organization_id === org),
    getMode: async (org) => st.mode[org] ?? 'OFF',
    setMode: async (org, mode) => { st.mode[org] = mode; },
    createChallenge: async (c) => { const r = { ...c, id: uuid(), expires: now() + 180_000, used: false }; st.challenges.push(r); return r; },
    takeChallenge: async (id, user, purpose) => {
      const c = st.challenges.find((x) => x.id === id && x.user_id === user && x.purpose === purpose && !x.used && x.expires > now());
      if (!c) return null; c.used = true; return c;
    },
    deviceByKey: async (k) => st.devices.find((d) => d.device_key_id === k) ?? null,
    deviceByCredential: async (c) => st.devices.find((d) => d.credential_id === c) ?? null,
    deviceById: async (id) => st.devices.find((d) => d.id === id) ?? null,
    devicesOfUser: async (u) => st.devices.filter((d) => d.user_id === u),
    devicesOfOrg: async (o) => st.devices.filter((d) => d.organization_id === o),
    insertDevice: async (d) => {
      if (st.devices.some((x) => x.device_key_id === d.device_key_id || x.credential_id === d.credential_id)) throw new Error('duplicate key value violates unique constraint');
      if (d.status === 'PENDING' && st.devices.some((x) => x.user_id === d.user_id && x.status === 'PENDING')) throw new Error('duplicate key value violates unique constraint "user_devices_one_pending"');
      const row: Device = { ...d, id: uuid(), requested_at: new Date(now()).toISOString(), decided_by: null, decided_at: null, decision_note: null, revoked_at: null, revoke_reason: null, last_used_at: null };
      st.devices.push(row); return row;
    },
    updateDevice: async (id, expect, patch) => {
      const d = st.devices.find((x) => x.id === id && x.status === expect);
      if (!d) return false;
      if (patch.status === 'ACTIVE' && st.devices.some((x) => x.user_id === d.user_id && x.status === 'ACTIVE' && x.id !== id)) throw new Error('duplicate key value violates unique constraint "user_devices_one_active"');
      if (patch.decided_by && patch.decided_by === d.user_id) throw new Error('violates check constraint "user_devices_not_self_decided"');
      const { revoked_by: _rb, ...rest } = patch; void _rb;
      Object.assign(d, rest); return true;
    },
    touchDevice: async (id, sc) => { const d = st.devices.find((x) => x.id === id)!; d.sign_count = sc; d.last_used_at = new Date(now()).toISOString(); },
    issuePass: async (p) => { const r = { ...p, id: uuid(), expires: now() + 180_000, used: false }; st.passes.push(r); return { expires_at: new Date(r.expires).toISOString() }; },
    log: async (e) => { st.events.push({ ...e, created_at: new Date(now()).toISOString() }); },
    events: async (org) => st.events.filter((e) => e.organization_id === org).slice().reverse(),
    kioskByKey: async (k) => st.kiosks.find((x) => x.device_key_id === k) ?? null,
    kioskById: async (id) => st.kiosks.find((x) => x.id === id) ?? null,
    kiosksOfOrg: async (o) => st.kiosks.filter((x) => x.organization_id === o),
    insertKiosk: async (k) => {
      if (st.kiosks.some((x) => x.device_key_id === k.device_key_id)) throw new Error('duplicate key value violates unique constraint');
      const row: Kiosk = { ...k, id: uuid(), status: 'ACTIVE', registered_at: new Date(now()).toISOString(), revoked_by: null, revoked_at: null, last_used_at: null };
      st.kiosks.push(row); return row;
    },
    revokeKiosk: async (id, actor) => { const k = st.kiosks.find((x) => x.id === id && x.status === 'ACTIVE'); if (!k) return false; Object.assign(k, { status: 'REVOKED', revoked_by: actor, revoked_at: new Date(now()).toISOString() }); return true; },
    takeKioskChallenge: async (id, kioskId) => {
      const c = st.challenges.find((x) => x.id === id && x.kiosk_id === kioskId && x.purpose === 'KIOSK' && !x.used && x.expires > now());
      if (!c) return null; c.used = true; return c;
    },
    profileByCode: async (org, code) => st.profiles.find((p) => p.organization_id === org && p.employee_code === code) ?? null,
    getPin: async (u) => { const x = st.pins.find((y) => y.user_id === u); return x ? { ...x } : null; },   // สำเนา เหมือนอ่านจากฐานข้อมูล
    savePin: async (u, org, h) => { st.pins = st.pins.filter((x) => x.user_id !== u); st.pins.push({ user_id: u, organization_id: org, pin_hash: h, failed_count: 0, lock_count: 0, locked_until: null, updated_at: new Date(now()).toISOString() }); },
    updatePin: async (u, patch) => { const x = st.pins.find((y) => y.user_id === u); if (x) Object.assign(x, patch); },
    casPin: async (u, expect, patch) => {
      const x = st.pins.find((y) => y.user_id === u && y.failed_count === expect.failed_count && y.lock_count === expect.lock_count);
      if (!x) return false; Object.assign(x, patch); return true;
    },
    getKioskSettings: async (o) => st.kioskSettings[o] ?? { mode: 'OFF', pilot_user_ids: [] },
    setKioskSettings: async (o, s) => { st.kioskSettings[o] = { mode: s.mode, pilot_user_ids: [...s.pilot_user_ids] }; },
    deletePin: async (u) => { st.pins = st.pins.filter((x) => x.user_id !== u); },
    pinsOfOrg: async (o) => st.pins.filter((x) => x.organization_id === o),
    kioskFailures: async (kioskId, since) => st.events.filter((e) => e.kiosk_id === kioskId && e.event_type === 'KIOSK_PIN_FAILED' && (e.created_at ?? '') >= since).length,
    kioskRecord: async (input) => {
      const k = st.kiosks.find((x) => x.id === input.kiosk_id);
      if (!k || k.status !== 'ACTIVE') return { ok: false, code: 'KIOSK_REVOKED', message: 'จุดลงเวลานี้ถูกระงับ' };
      if (st.passes.some((x) => x.kiosk_challenge_id === input.challenge_id)) return { ok: false, code: 'CHALLENGE_REUSED', message: 'คำขอนี้ถูกใช้ไปแล้ว' };
      const pass = { id: uuid(), user_id: input.user_id, device_id: null, kiosk_id: input.kiosk_id, kiosk_challenge_id: input.challenge_id, event_type: input.event_type, expires: now() + 180_000, used: false };
      st.passes.push(pass);
      const r = st.record ? st.record(input) : { ok: true, code: 'RECORDED', message: 'บันทึกเวลาเรียบร้อย', event: { id: uuid(), reference_no: `PKSA-K-${st.recorded.length + 1}`, server_timestamp: new Date(now()).toISOString(), location_status: 'OFFICE', approval_status: 'NOT_REQUIRED' } };
      pass.used = true; // ใช้แล้ว (ทั้งกรณีบันทึกได้หรือไม่ได้) เช่นเดียวกับ device_guard.kiosk_record
      if (r.ok) { st.recorded.push(input); k.last_used_at = new Date(now()).toISOString(); }
      return r;
    },
  };
}
/** จำลอง Trigger device_guard.require_device_pass (ใช้ใน e2e mock) */
export function consumePass(st: MemState, userId: string, eventType: string, now: () => number = Date.now): boolean {
  const p = st.passes.find((x) => x.user_id === userId && x.event_type === eventType && !x.used && x.expires > now());
  if (!p) return false; p.used = true; return true;
}
export const emptyState = (profiles: Profile[], roles: Record<string, string[]>): MemState => ({ profiles, roles, mode: {}, devices: [], challenges: [], passes: [], events: [], kiosks: [], pins: [], kioskSettings: {}, recorded: [] });

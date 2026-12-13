// ตรวจลายมือชื่อ WebAuthn (Passkey) และกุญแจประจำเครื่อง — ใช้เฉพาะ Web Crypto มาตรฐาน (Deno / Node 20+ / เบราว์เซอร์)
// ไม่มี import ภายนอก เพื่อให้ทดสอบอัตโนมัติใน Node/Vitest ได้ และ Deploy บน Supabase Edge Runtime ได้โดยตรง
// อ้างอิง: W3C Web Authentication Level 2 §6.1 (authenticator data), §7.1 (registration), §7.2 (assertion) · RFC 8152 (COSE) · RFC 8949 (CBOR)

export class VerifyError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
const fail = (code: string, message: string): never => { throw new VerifyError(code, message); };

// ---------- base64url ----------
export function b64uEncode(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64uDecode(s: string): Uint8Array {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s) || s.length > 20000) fail('BAD_ENCODING', 'ข้อมูลเข้ารหัสไม่ถูกต้อง');
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
const enc = new TextEncoder();
const buf = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
export const sha256 = async (data: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', buf(data)));
const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
export function randomChallenge(n = 32): string { return b64uEncode(crypto.getRandomValues(new Uint8Array(n))); }

// ---------- CBOR (เฉพาะชนิดที่ WebAuthn ใช้) ----------
type Cbor = number | string | boolean | null | Uint8Array | Cbor[] | Map<Cbor, Cbor>;
export function cborDecode(data: Uint8Array, start = 0): { value: Cbor; end: number } {
  let p = start;
  const need = (n: number) => { if (p + n > data.length) fail('BAD_CBOR', 'ข้อมูล CBOR ไม่ครบ'); };
  const len = (ai: number): number => {
    if (ai < 24) return ai;
    if (ai === 24) { need(1); return data[p++]; }
    if (ai === 25) { need(2); const v = (data[p] << 8) | data[p + 1]; p += 2; return v; }
    if (ai === 26) { need(4); const v = ((data[p] << 24) >>> 0) + (data[p + 1] << 16) + (data[p + 2] << 8) + data[p + 3]; p += 4; return v; }
    return fail('BAD_CBOR', 'ไม่รองรับความยาว CBOR ชนิดนี้');
  };
  const item = (depth: number): Cbor => {
    if (depth > 8) fail('BAD_CBOR', 'CBOR ซ้อนลึกเกินไป');
    need(1);
    const b = data[p++]; const mt = b >> 5; const ai = b & 31;
    switch (mt) {
      case 0: return len(ai);
      case 1: return -1 - len(ai);
      case 2: { const n = len(ai); need(n); const v = data.slice(p, p + n); p += n; return v; }
      case 3: { const n = len(ai); need(n); const v = new TextDecoder().decode(data.slice(p, p + n)); p += n; return v; }
      case 4: { const n = len(ai); if (n > 64) fail('BAD_CBOR', 'อาร์เรย์ใหญ่เกินไป'); const a: Cbor[] = []; for (let i = 0; i < n; i++) a.push(item(depth + 1)); return a; }
      case 5: { const n = len(ai); if (n > 64) fail('BAD_CBOR', 'แผนที่ใหญ่เกินไป'); const m = new Map<Cbor, Cbor>(); for (let i = 0; i < n; i++) { const k = item(depth + 1); m.set(k, item(depth + 1)); } return m; }
      case 7: if (ai === 20) return false; if (ai === 21) return true; if (ai === 22) return null; return fail('BAD_CBOR', 'ไม่รองรับค่า CBOR ชนิดนี้');
      default: return fail('BAD_CBOR', 'ไม่รองรับ CBOR ชนิดนี้');
    }
  };
  const value = item(0);
  return { value, end: p };
}

// ---------- Authenticator data ----------
export const FLAG = { UP: 0x01, UV: 0x04, BE: 0x08, BS: 0x10, AT: 0x40, ED: 0x80 } as const;
export interface AuthData { rpIdHash: Uint8Array; flags: number; signCount: number; aaguid?: string; credentialId?: Uint8Array; coseKey?: Map<Cbor, Cbor> }
export function parseAuthData(a: Uint8Array): AuthData {
  if (a.length < 37) fail('BAD_AUTHDATA', 'authenticator data สั้นเกินไป');
  const out: AuthData = { rpIdHash: a.slice(0, 32), flags: a[32], signCount: ((a[33] << 24) >>> 0) + (a[34] << 16) + (a[35] << 8) + a[36] };
  if (out.flags & FLAG.AT) {
    if (a.length < 55) fail('BAD_AUTHDATA', 'ไม่มีข้อมูล credential');
    const hex = Array.from(a.slice(37, 53), (x) => x.toString(16).padStart(2, '0')).join('');
    out.aaguid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    const n = (a[53] << 8) | a[54];
    if (n < 16 || n > 1023 || 55 + n > a.length) fail('BAD_AUTHDATA', 'credential id ไม่ถูกต้อง');
    out.credentialId = a.slice(55, 55 + n);
    const { value } = cborDecode(a, 55 + n);
    if (!(value instanceof Map)) fail('BAD_AUTHDATA', 'กุญแจ COSE ไม่ถูกต้อง');
    out.coseKey = value as Map<Cbor, Cbor>;
  }
  return out;
}

// ---------- COSE → JWK (ES256, RS256) ----------
export interface CredentialKey { jwk: JsonWebKey; alg: -7 | -257 }
export function coseToJwk(m: Map<Cbor, Cbor>): CredentialKey {
  const kty = m.get(1); const alg = m.get(3);
  if (kty === 2 && alg === -7) {
    const x = m.get(-2), y = m.get(-3);
    if (m.get(-1) !== 1 || !(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) fail('BAD_KEY', 'กุญแจ EC ไม่ถูกต้อง');
    return { alg: -7, jwk: { kty: 'EC', crv: 'P-256', x: b64uEncode(x as Uint8Array), y: b64uEncode(y as Uint8Array) } };
  }
  if (kty === 3 && alg === -257) {
    const n = m.get(-1), e = m.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array) || n.length < 256) fail('BAD_KEY', 'กุญแจ RSA ไม่ถูกต้อง');
    return { alg: -257, jwk: { kty: 'RSA', n: b64uEncode(n as Uint8Array), e: b64uEncode(e as Uint8Array) } };
  }
  return fail('UNSUPPORTED_ALG', 'อุปกรณ์ใช้อัลกอริทึมที่ระบบไม่รองรับ (รองรับ ES256 / RS256)');
}

// ลายมือชื่อ ECDSA ของ WebAuthn เป็น DER — แปลงเป็น r||s (IEEE P1363) สำหรับ Web Crypto
export function derToRaw(der: Uint8Array): Uint8Array {
  if (der.length < 8 || der[0] !== 0x30) fail('BAD_SIGNATURE', 'ลายมือชื่อไม่ถูกต้อง');
  let p = 2; if (der[1] & 0x80) p = 2 + (der[1] & 0x7f);
  const int = () => {
    if (der[p] !== 0x02) fail('BAD_SIGNATURE', 'ลายมือชื่อไม่ถูกต้อง');
    const n = der[p + 1]; let v = der.slice(p + 2, p + 2 + n); p += 2 + n;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    if (v.length > 32) fail('BAD_SIGNATURE', 'ลายมือชื่อไม่ถูกต้อง');
    const out = new Uint8Array(32); out.set(v, 32 - v.length); return out;
  };
  const r = int(); const s = int();
  const raw = new Uint8Array(64); raw.set(r, 0); raw.set(s, 32); return raw;
}

async function verifySig(key: CredentialKey, signature: Uint8Array, data: Uint8Array): Promise<boolean> {
  if (key.alg === -7) {
    const k = await crypto.subtle.importKey('jwk', { ...key.jwk, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, buf(derToRaw(signature)), buf(data));
  }
  const k = await crypto.subtle.importKey('jwk', { ...key.jwk, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, buf(signature), buf(data));
}

// ---------- client data ----------
interface ClientData { type: string; challenge: string; origin: string; crossOrigin?: boolean }
function checkClientData(raw: Uint8Array, type: string, challenge: string, origins: string[]): void {
  let c: ClientData;
  try { c = JSON.parse(new TextDecoder().decode(raw)); } catch { return fail('BAD_CLIENT_DATA', 'clientDataJSON ไม่ถูกต้อง'); }
  if (c.type !== type) fail('BAD_CLIENT_DATA', 'ประเภทคำขอ WebAuthn ไม่ถูกต้อง');
  if (c.challenge !== challenge) fail('CHALLENGE_MISMATCH', 'challenge ไม่ตรง (อาจเป็นการนำคำตอบเดิมมาใช้ซ้ำ)');
  if (!origins.includes(c.origin) || c.crossOrigin === true) fail('ORIGIN_MISMATCH', 'origin ไม่ได้รับอนุญาต');
}

export interface RpConfig { rpId: string; origins: string[] }

export interface RegistrationInput { attestationObject: string; clientDataJSON: string }
export interface Registration { credentialId: string; key: CredentialKey; signCount: number; backupEligible: boolean; aaguid?: string }
export async function verifyRegistration(input: RegistrationInput, challenge: string, rp: RpConfig): Promise<Registration> {
  const cd = b64uDecode(input.clientDataJSON);
  checkClientData(cd, 'webauthn.create', challenge, rp.origins);
  const { value } = cborDecode(b64uDecode(input.attestationObject));
  if (!(value instanceof Map)) return fail('BAD_ATTESTATION', 'attestationObject ไม่ถูกต้อง');
  const authBytes = value.get('authData');
  if (!(authBytes instanceof Uint8Array)) return fail('BAD_ATTESTATION', 'ไม่มี authData');
  const a = parseAuthData(authBytes);
  if (!equal(a.rpIdHash, await sha256(enc.encode(rp.rpId)))) fail('RPID_MISMATCH', 'Passkey ไม่ได้สร้างสำหรับเว็บไซต์นี้');
  if (!(a.flags & FLAG.UP)) fail('USER_NOT_PRESENT', 'ไม่พบการยืนยันว่าผู้ใช้อยู่ที่เครื่อง');
  if (!(a.flags & FLAG.UV)) fail('USER_NOT_VERIFIED', 'ต้องปลดล็อกด้วยลายนิ้วมือ ใบหน้า หรือรหัสเครื่อง');
  if (!a.credentialId || !a.coseKey) return fail('BAD_ATTESTATION', 'ไม่มีข้อมูล credential');
  return { credentialId: b64uEncode(a.credentialId), key: coseToJwk(a.coseKey), signCount: a.signCount, backupEligible: Boolean(a.flags & FLAG.BE), aaguid: a.aaguid };
}

export interface AssertionInput { credentialId: string; authenticatorData: string; clientDataJSON: string; signature: string }
export async function verifyAssertion(input: AssertionInput, key: CredentialKey, prevSignCount: number, challenge: string, rp: RpConfig): Promise<{ signCount: number }> {
  const cd = b64uDecode(input.clientDataJSON);
  checkClientData(cd, 'webauthn.get', challenge, rp.origins);
  const ad = b64uDecode(input.authenticatorData);
  const a = parseAuthData(ad);
  if (!equal(a.rpIdHash, await sha256(enc.encode(rp.rpId)))) fail('RPID_MISMATCH', 'Passkey ไม่ได้สร้างสำหรับเว็บไซต์นี้');
  if (!(a.flags & FLAG.UP)) fail('USER_NOT_PRESENT', 'ไม่พบการยืนยันว่าผู้ใช้อยู่ที่เครื่อง');
  if (!(a.flags & FLAG.UV)) fail('USER_NOT_VERIFIED', 'ต้องปลดล็อกด้วยลายนิ้วมือ ใบหน้า หรือรหัสเครื่อง');
  const data = new Uint8Array(ad.length + 32); data.set(ad, 0); data.set(await sha256(cd), ad.length);
  if (!(await verifySig(key, b64uDecode(input.signature), data))) fail('BAD_SIGNATURE', 'ลายมือชื่อ Passkey ไม่ถูกต้อง');
  // ตัวนับการใช้งาน: ถ้าอุปกรณ์รองรับ (ไม่เป็น 0) ต้องเพิ่มขึ้นเสมอ — ไม่เพิ่ม = อาจถูกคัดลอก
  if ((a.signCount !== 0 || prevSignCount !== 0) && a.signCount <= prevSignCount) fail('SIGN_COUNT_REPLAY', 'ตัวนับการใช้งาน Passkey ผิดปกติ (อาจมีการคัดลอก)');
  return { signCount: a.signCount };
}

// ---------- กุญแจประจำเครื่อง (ECDSA P-256 ลายมือชื่อแบบ P1363 จาก Web Crypto) ----------
export const deviceKeyId = async (spkiB64u: string) => b64uEncode(await sha256(b64uDecode(spkiB64u)));
export const deviceMessage = (purpose: 'REGISTER' | 'CHECK' | 'KIOSK_REGISTER', challenge: string, userId: string, eventType = '') =>
  enc.encode(`PKSA-DEVICE|v1|${purpose}|${challenge}|${userId}|${eventType}`);
export interface SignedPosition { latitude: number; longitude: number; accuracy: number; timestamp: string }
/** ข้อความที่เครื่องกลางลงนามต่อการลงเวลา 1 ครั้ง: ผูก challenge + รหัสบุคลากร + ประเภท + รหัสอ้างอิงคำขอ + พิกัด/เวลา (แก้ค่าใดหลังลงนาม = ลายมือชื่อไม่ผ่าน) */
export const kioskMessage = (challenge: string, employeeCode: string, eventType: string, idempotencyKey: string, pos: SignedPosition, clientTime: string) =>
  enc.encode(`PKSA-KIOSK|v2|PUNCH|${challenge}|${employeeCode}|${eventType}|${idempotencyKey}|${pos.latitude}|${pos.longitude}|${pos.accuracy}|${pos.timestamp}|${clientTime}`);
export async function verifyDeviceSignature(spkiB64u: string, message: Uint8Array, sigB64u: string): Promise<boolean> {
  try {
    const k = await crypto.subtle.importKey('spki', buf(b64uDecode(spkiB64u)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const sig = b64uDecode(sigB64u);
    if (sig.length !== 64) return false;
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, buf(sig), buf(message));
  } catch { return false; }
}

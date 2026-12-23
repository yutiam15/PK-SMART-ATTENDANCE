// คำสั่ง 029/2569: ผูกโทรศัพท์กับบุคลากร (ฝั่งเบราว์เซอร์)
// - กุญแจประจำเครื่อง: ECDSA P-256 สร้างบนเครื่อง "คัดลอกกุญแจลับออกไม่ได้" (extractable=false) เก็บใน IndexedDB · ไม่ลบเมื่อออกจากระบบ
//   → บัญชีอื่นที่เข้าสู่ระบบบนเบราว์เซอร์เดียวกันจะถูก Server ตรวจพบว่าเครื่องนี้ผูกกับบุคลากรอื่น
// - Passkey (WebAuthn): ต้องปลดล็อกเครื่อง (ลายนิ้วมือ/ใบหน้า/รหัสเครื่อง) ทุกครั้ง — ข้อมูลชีวมิติไม่ออกจากโทรศัพท์และไม่ถูกส่งมาที่ระบบ
// - ผลการตรวจตัดสินที่ Server (Edge Function device-auth) เท่านั้น ข้อมูลในเครื่องเป็นเพียงกุญแจ ไม่ใช่สิทธิ์
import { sb } from './supabase';

// Sandbox (คำสั่ง 040) อยู่ origin เดียวกับระบบจริงบน GitHub Pages → ใช้ฐานแยก ไม่แตะกุญแจเครื่องของระบบจริง
const DB_NAME = import.meta.env.VITE_APP_ENV === 'sandbox' ? 'pksa-sandbox-device' : import.meta.env.VITE_APP_ENV === 'vipdemo' ? 'pksa-vipdemo-device' : 'pksa-device';
const STORE = 'keys';
const KEY = 'device-key-v1';
/** กุญแจของจุดลงเวลาเครื่องกลาง (แยกจากกุญแจโทรศัพท์ส่วนตัว) */
export const KIOSK_KEY = 'kiosk-key-v1';
interface StoredKey { privateKey: CryptoKey; spki: string; created: string }

export const b64u = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = ''; u.forEach((x) => { s += String.fromCharCode(x); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
export const deviceMessage = (purpose: 'REGISTER' | 'CHECK' | 'KIOSK_REGISTER', challenge: string, userId: string, eventType = '') =>
  new TextEncoder().encode(`PKSA-DEVICE|v1|${purpose}|${challenge}|${userId}|${eventType}`);
export const kioskMessage = (challenge: string, employeeCode: string, eventType: string, idempotencyKey: string, pos: KioskPosition, clientTime: string) =>
  new TextEncoder().encode(`PKSA-KIOSK|v2|PUNCH|${challenge}|${employeeCode}|${eventType}|${idempotencyKey}|${pos.latitude}|${pos.longitude}|${pos.accuracy}|${pos.timestamp}|${clientTime}`);

export function deviceSupport(): { ok: boolean; reason?: string } {
  if (typeof window === 'undefined' || !window.isSecureContext) return { ok: false, reason: 'ต้องเปิดผ่าน https' };
  if (!('indexedDB' in window) || !crypto?.subtle) return { ok: false, reason: 'เบราว์เซอร์นี้ไม่รองรับการเก็บกุญแจอย่างปลอดภัย' };
  if (!('PublicKeyCredential' in window) || !navigator.credentials) return { ok: false, reason: 'เบราว์เซอร์นี้ไม่รองรับ Passkey — กรุณาอัปเดตระบบปฏิบัติการ/เบราว์เซอร์' };
  return { ok: true };
}

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => open.result.close();
    };
  });
}

/** กุญแจประจำเครื่องนี้ (สร้างครั้งแรกเมื่อเรียก) */
export async function deviceKey(name = KEY): Promise<{ spki: string; sign: (m: Uint8Array) => Promise<string> }> {
  let k = await idb<StoredKey | undefined>('readonly', (s) => s.get(name));
  if (!k) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']) as CryptoKeyPair;
    k = { privateKey: pair.privateKey, spki: b64u(await crypto.subtle.exportKey('spki', pair.publicKey)), created: new Date().toISOString() };
    await idb('readwrite', (s) => s.put(k, name));
  }
  const pk = k.privateKey;
  return { spki: k.spki, sign: async (m) => b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pk, m as Uint8Array<ArrayBuffer>)) };
}
/** มีกุญแจประจำเครื่องอยู่แล้วหรือไม่ (ไม่สร้างใหม่) */
export async function existingDeviceKey(name = KEY): Promise<string | null> {
  try { return (await idb<StoredKey | undefined>('readonly', (s) => s.get(name)))?.spki ?? null; } catch { return null; }
}
export const resetDeviceKey = (name = KEY) => idb('readwrite', (s) => s.delete(name));

export interface DeviceResult { ok: boolean; code?: string; message?: string; [k: string]: unknown }
export async function deviceApi<T extends DeviceResult = DeviceResult>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb().functions.invoke('device-auth', { body: { action, ...body } });
  if (!error) return data as T;
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.json === 'function') { try { return (await ctx.json()) as T; } catch { /* ไม่ใช่ JSON */ } }
  return { ok: false, code: 'DEVICE_SERVICE_UNAVAILABLE', message: 'ติดต่อระบบตรวจสอบอุปกรณ์ไม่ได้' } as T;
}

export interface DeviceStatus extends DeviceResult {
  mode?: 'OFF' | 'MONITOR' | 'ENFORCE'; this_device?: string; approver?: boolean; pending_approvals?: number;
  kiosk_pin?: { set: boolean; locked: boolean; updated_at?: string }; this_kiosk?: string | null;
  /** มีเฉพาะเมื่อ device-auth รุ่นที่รองรับเครื่องกลางพร้อมแล้ว · ไม่มี = ซ่อนส่วนเครื่องกลางทั้งหมด */
  kiosk?: { mode: 'OFF' | 'PILOT' | 'ALL'; eligible: boolean };
  devices?: { id: string; status: string; label: string | null; device_ref: string; requested_at: string; backup_eligible: boolean; replaces_device_id: string | null }[];
}
export async function deviceStatus(): Promise<DeviceStatus> {
  return deviceApi<DeviceStatus>('status', { device_public_key: (await existingDeviceKey()) ?? undefined, kiosk_public_key: (await existingDeviceKey(KIOSK_KEY)) ?? undefined });
}

// ---------------- จุดลงเวลาเครื่องกลาง ----------------
/** ผู้อำนวยการ/ผู้ดูแลระบบตั้งเบราว์เซอร์นี้ (เครื่องของสำนักงาน) เป็นจุดลงเวลา */
export async function registerThisKiosk(userId: string, label: string): Promise<DeviceResult> {
  const sup = deviceSupport(); if (!sup.ok) return { ok: false, code: 'UNSUPPORTED', message: sup.reason };
  for (let attempt = 0; attempt < 2; attempt++) {
    const k = await deviceKey(KIOSK_KEY);
    const o = await deviceApi<DeviceResult & { challenge_id: string; challenge: string }>('kiosk-register-options');
    if (!o.ok) return o;
    const r = await deviceApi('kiosk-register', { challenge_id: o.challenge_id, kiosk_public_key: k.spki, signature: await k.sign(deviceMessage('KIOSK_REGISTER', o.challenge, userId)), label: label.slice(0, 80) });
    if (r.code === 'KIOSK_KEY_RETIRED' && attempt === 0) { await resetDeviceKey(KIOSK_KEY); continue; }
    return r;
  }
  return { ok: false, code: 'KIOSK_KEY_RETIRED', message: 'ตั้งเครื่องกลางไม่สำเร็จ' };
}
export async function kioskApi<T extends DeviceResult = DeviceResult>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb().functions.invoke('kiosk', { body: { action, ...body } });
  if (!error) return data as T;
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.json === 'function') { try { return (await ctx.json()) as T; } catch { /* ไม่ใช่ JSON */ } }
  return { ok: false, code: 'KIOSK_SERVICE_UNAVAILABLE', message: 'ติดต่อระบบจุดลงเวลาไม่ได้ — ตรวจการเชื่อมต่ออินเทอร์เน็ต' } as T;
}
export interface KioskPosition { latitude: number; longitude: number; accuracy: number; timestamp: string }
/** ลงเวลาที่เครื่องกลาง: ขอ challenge → ลงนามด้วยกุญแจเครื่องกลาง (ผูกรหัสบุคลากร/ประเภท/รหัสอ้างอิง) → ส่งพร้อม PIN */
export async function kioskPunch(employeeCode: string, pin: string, eventType: 'CHECK_IN' | 'CHECK_OUT', position: KioskPosition): Promise<DeviceResult> {
  const spki = await existingDeviceKey(KIOSK_KEY);
  if (!spki) return { ok: false, code: 'KIOSK_NOT_REGISTERED', message: 'เครื่องนี้ยังไม่ได้ตั้งเป็นจุดลงเวลา' };
  const k = await deviceKey(KIOSK_KEY);
  const o = await kioskApi<DeviceResult & { challenge_id: string; challenge: string }>('options', { kiosk_public_key: spki });
  if (!o.ok) return o;
  const idem = b64u(crypto.getRandomValues(new Uint8Array(18)));
  const clientTime = new Date().toISOString();
  return kioskApi('punch', {
    kiosk_public_key: spki, challenge_id: o.challenge_id, signature: await k.sign(kioskMessage(o.challenge, employeeCode, eventType, idem, position, clientTime)),
    employee_code: employeeCode, pin, event_type: eventType, idempotency_key: idem, position, client_time: clientTime,
  });
}

const platformName = () => {
  const ua = navigator.userAgent;
  return /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'macOS' : 'อื่น ๆ';
};

/** ลงทะเบียนเครื่องนี้ (สร้าง Passkey + ลงนามด้วยกุญแจประจำเครื่อง) → รอผู้มีอำนาจอนุมัติ */
export async function registerThisDevice(userId: string, label: string): Promise<DeviceResult> {
  const sup = deviceSupport(); if (!sup.ok) return { ok: false, code: 'UNSUPPORTED', message: sup.reason };
  for (let attempt = 0; attempt < 2; attempt++) {
    const dk = await deviceKey();
    const o = await deviceApi<DeviceResult & { challenge_id: string; challenge: string; rp_id: string; user: { id: string; name: string; display_name: string }; exclude_credentials: string[] }>('register-options');
    if (!o.ok) return o;
    let cred: PublicKeyCredential | null;
    try {
      cred = await navigator.credentials.create({ publicKey: {
        challenge: fromB64u(o.challenge), rp: { id: o.rp_id, name: 'PK Smart Attendance' },
        user: { id: fromB64u(o.user.id), name: o.user.name, displayName: o.user.display_name },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
        excludeCredentials: o.exclude_credentials.map((id) => ({ type: 'public-key' as const, id: fromB64u(id) })),
        attestation: 'none', timeout: 120000,
      } }) as PublicKeyCredential | null;
    } catch (e) { return { ok: false, code: 'WEBAUTHN_CANCELLED', message: `สร้าง Passkey ไม่สำเร็จหรือถูกยกเลิก (${e instanceof Error ? e.name : 'error'})` }; }
    if (!cred) return { ok: false, code: 'WEBAUTHN_CANCELLED', message: 'ยกเลิกการสร้าง Passkey' };
    const res = cred.response as AuthenticatorAttestationResponse;
    const r = await deviceApi('register', {
      challenge_id: o.challenge_id, device_public_key: dk.spki, device_signature: await dk.sign(deviceMessage('REGISTER', o.challenge, userId)),
      webauthn: { attestationObject: b64u(res.attestationObject), clientDataJSON: b64u(res.clientDataJSON) }, label: label.slice(0, 80), platform: platformName(),
    });
    if (r.code === 'DEVICE_KEY_RETIRED' && attempt === 0) { await resetDeviceKey(); continue; } // กุญแจเดิมถูกยกเลิก → สร้างใหม่ (ยังต้องรออนุมัติ)
    return r;
  }
  return { ok: false, code: 'DEVICE_KEY_RETIRED', message: 'ลงทะเบียนไม่สำเร็จ' };
}

/** ยืนยันโทรศัพท์ + ตัวตน (ปลดล็อกเครื่อง) ก่อนลงเวลา → Server ออกบัตรผ่านใช้ครั้งเดียว */
export async function verifyForAttendance(userId: string, eventType: 'CHECK_IN' | 'CHECK_OUT' | 'OT_START' | 'OT_END'): Promise<DeviceResult> {
  const sup = deviceSupport(); if (!sup.ok) return { ok: false, code: 'UNSUPPORTED', message: sup.reason };
  const dk = await deviceKey(); // ไม่มีกุญแจ (ล้างข้อมูล/โหมดไม่ระบุตัวตน) → สร้างใหม่ ซึ่ง Server จะปฏิเสธและบันทึกเหตุการณ์
  const o = await deviceApi<DeviceResult & { challenge_id: string; challenge: string; rp_id: string; allow_credentials: string[] }>('check-options', { event_type: eventType, device_public_key: dk.spki });
  if (!o.ok) return o;
  let cred: PublicKeyCredential | null;
  try {
    cred = await navigator.credentials.get({ publicKey: {
      challenge: fromB64u(o.challenge), rpId: o.rp_id, userVerification: 'required', timeout: 120000,
      allowCredentials: o.allow_credentials.map((id) => ({ type: 'public-key' as const, id: fromB64u(id) })),
    } }) as PublicKeyCredential | null;
  } catch (e) { return { ok: false, code: 'WEBAUTHN_CANCELLED', message: `ยืนยันตัวตนไม่สำเร็จหรือถูกยกเลิก (${e instanceof Error ? e.name : 'error'}) — เครื่องนี้อาจไม่มี Passkey ที่ลงทะเบียนไว้` }; }
  if (!cred) return { ok: false, code: 'WEBAUTHN_CANCELLED', message: 'ยกเลิกการยืนยันตัวตน' };
  const a = cred.response as AuthenticatorAssertionResponse;
  return deviceApi('check', {
    challenge_id: o.challenge_id, device_public_key: dk.spki, device_signature: await dk.sign(deviceMessage('CHECK', o.challenge, userId, eventType)),
    assertion: { credentialId: b64u(cred.rawId), authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) },
  });
}

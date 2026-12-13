// คำสั่ง 029/2569: ทดสอบตรรกะ Edge Function device-auth ด้วยอุปกรณ์จำลองที่สร้างลายมือชื่อจริง (ECDSA P-256 / WebAuthn ES256)
// ครอบคลุมตารางเกณฑ์ตรวจรับข้อ 4 ในระดับ Server (การบังคับใช้ในฐานข้อมูลทดสอบใน tests/integration/device_binding.test.ts)
import { beforeEach, describe, expect, it } from 'vitest';
import { makeHandler, type Profile } from '../../supabase/functions/device-auth/handler.ts';
import { deviceMessage } from '../../supabase/functions/device-auth/webauthn.ts';
import { consumePass, emptyState, memoryStore, softAssert, softCreate, softDeviceKey, type MemState, type SoftCredential } from '../support/deviceAuth.ts';

const ORIGIN = 'https://yutiam15.github.io';
const RP = 'yutiam15.github.io';
const ORG = 'aaaaaaaa-0000-4000-a000-000000000001';
const A = '00000000-0000-4000-a000-00000000000a';
const B = '00000000-0000-4000-a000-00000000000b';
const DIR = '00000000-0000-4000-a000-000000000002';
const ADM = '00000000-0000-4000-a000-000000000001';
const person = (id: string, first: string, status = 'ACTIVE'): Profile => ({ id, organization_id: ORG, status, first_name: first, last_name: 'สมมติ', employee_code: first });

let st: MemState;
let handler: (r: Request) => Promise<Response>;
let failStore = false;
beforeEach(() => {
  st = emptyState([person(A, 'เอ'), person(B, 'บี'), person(DIR, 'ผอ'), person(ADM, 'แอดมิน')],
    { [A]: ['EMPLOYEE'], [B]: ['EMPLOYEE'], [DIR]: ['EMPLOYEE', 'DIRECTOR'], [ADM]: ['EMPLOYEE', 'SYSTEM_ADMIN'] });
  st.mode[ORG] = 'ENFORCE';
  failStore = false;
  const store = memoryStore(st);
  const guarded = new Proxy(store, { get: (t, k) => (failStore ? () => Promise.reject(new Error('db down')) : (t as never)[k]) });
  handler = makeHandler({ env: (k) => (k === 'ALLOWED_ORIGIN' ? ORIGIN : undefined), verifyJwt: async (j) => (j.startsWith('jwt-') ? j.slice(4) : null), store: guarded });
});

async function call(uid: string | null, body: Record<string, unknown>, origin = ORIGIN) {
  const r = await handler(new Request('https://x.supabase.co/functions/v1/device-auth', {
    method: 'POST', headers: { origin, 'content-type': 'application/json', ...(uid ? { authorization: `Bearer jwt-${uid}` } : {}) }, body: JSON.stringify(body),
  }));
  return { status: r.status, ...(await r.json()) };
}
type Phone = Awaited<ReturnType<typeof softDeviceKey>>;
async function register(uid: string, phone: Phone, opts: { uv?: boolean; counter?: number; be?: boolean } = {}) {
  const o = await call(uid, { action: 'register-options' });
  const { cred, response } = await softCreate(RP, ORIGIN, o.challenge, opts);
  const r = await call(uid, { action: 'register', challenge_id: o.challenge_id, device_public_key: phone.spki,
    device_signature: await phone.sign(deviceMessage('REGISTER', o.challenge, uid)), webauthn: response, label: 'โทรศัพท์ทดสอบ' });
  return { r, cred };
}
async function check(uid: string, phone: Phone, cred: SoftCredential, eventType = 'CHECK_IN', tweak: { uv?: boolean; rpId?: string } = {}) {
  const o = await call(uid, { action: 'check-options', event_type: eventType });
  if (!o.ok) return { o, r: o, body: null };
  const assertion = await softAssert(cred, ORIGIN, o.challenge, tweak);
  const body = { action: 'check', challenge_id: o.challenge_id, device_public_key: phone.spki,
    device_signature: await phone.sign(deviceMessage('CHECK', o.challenge, uid, eventType)), assertion };
  return { o, r: await call(uid, body), body };
}
const approve = (by: string, id: string, ok = true) => call(by, { action: 'decide', device_id: id, approve: ok });
const lastEvent = (type: string) => st.events.filter((e) => e.event_type === type).at(-1);

async function enrolled(uid: string, opts: { counter?: number } = {}) {
  const phone = await softDeviceKey();
  const { r, cred } = await register(uid, phone, opts);
  expect(r).toMatchObject({ ok: true, code: 'PENDING_APPROVAL' });
  expect((await approve(DIR, r.device.id)).ok).toBe(true);
  return { phone, cred, deviceId: r.device.id as string };
}

describe('เกณฑ์ตรวจรับคำสั่ง 029 (ระดับ Server)', () => {
  it('A ลงเวลาจากเครื่อง A → อนุญาตเมื่อยืนยันตัวตนถูกต้อง (หลังผู้มีอำนาจอนุมัติเครื่อง)', async () => {
    const phone = await softDeviceKey();
    const { r: reg, cred } = await register(A, phone);
    expect(reg.device.status).toBe('PENDING');
    expect((await check(A, phone, cred)).r).toMatchObject({ ok: false, code: 'NO_ACTIVE_DEVICE' }); // ยังไม่อนุมัติ
    expect((await approve(DIR, reg.device.id)).ok).toBe(true);
    const { r } = await check(A, phone, cred);
    expect(r).toMatchObject({ ok: true, code: 'VERIFIED', event_type: 'CHECK_IN' });
    expect(consumePass(st, A, 'CHECK_IN')).toBe(true);
    expect(consumePass(st, A, 'CHECK_IN')).toBe(false);   // บัตรผ่านใช้ได้ครั้งเดียว
  });

  it('B เข้าบัญชีตนเองบนเครื่อง A / A ออกจากระบบแล้ว B เข้าระบบ → ปฏิเสธ + บันทึกเหตุผิดปกติ (อ้างเจ้าของเครื่องเดิม)', async () => {
    const a = await enrolled(A);
    const b = await enrolled(B);                        // B มีเครื่องของตนเองที่อนุมัติแล้ว
    const st0 = await call(B, { action: 'status', device_public_key: a.phone.spki });
    expect(st0.this_device).toBe('OTHER_USER');
    const { r } = await check(B, a.phone, b.cred);       // ใช้กุญแจเครื่อง A (ไม่มีทางได้กุญแจลับเครื่อง B)
    expect(r).toMatchObject({ ok: false, code: 'DEVICE_OWNED_BY_OTHER' });
    expect(lastEvent('ACCOUNT_SWITCH_BLOCKED')).toMatchObject({ user_id: B, related_user_id: A, result: 'DENY' });
    expect(consumePass(st, B, 'CHECK_IN')).toBe(false);
  });

  it('B ลงทะเบียนเครื่อง A ซ้ำ → ปฏิเสธ และแจ้งผู้ดูแลตรวจสอบ', async () => {
    const a = await enrolled(A);
    const { r } = await register(B, a.phone);
    expect(r).toMatchObject({ ok: false, code: 'DEVICE_OWNED_BY_OTHER', status: 409 });
    expect(lastEvent('DEVICE_OWNED_BY_OTHER')).toMatchObject({ user_id: B, related_user_id: A, result: 'DENY' });
    const list = await call(DIR, { action: 'admin-list' });
    expect(list.events.some((e: { event_type: string }) => e.event_type === 'DEVICE_OWNED_BY_OTHER')).toBe(true);
  });

  it('ล้าง Cache/Local Storage · โหมดไม่ระบุตัวตน · เปลี่ยนเบราว์เซอร์ (= กุญแจใหม่) → ลงเวลาไม่ได้ จนกว่าจะอนุมัติเครื่องใหม่', async () => {
    const b = await enrolled(B);
    const fresh = await softDeviceKey();               // กุญแจใหม่บนเครื่อง A หลังล้างข้อมูล/เบราว์เซอร์ใหม่
    expect((await check(B, fresh, b.cred)).r).toMatchObject({ ok: false, code: 'UNREGISTERED_DEVICE' });
    const { r } = await register(B, fresh);
    expect(r.code).toBe('PENDING_APPROVAL');
    expect(st.devices.find((d) => d.id === r.device.id)?.replaces_device_id).toBe(b.deviceId);
    expect((await check(B, fresh, b.cred)).r).toMatchObject({ ok: false, code: 'DEVICE_PENDING' });
    expect(lastEvent('UNREGISTERED_DEVICE')).toMatchObject({ user_id: B, result: 'DENY' });
  });

  it('คัดลอกข้อมูลการยืนยันตัวตนไปอีกเครื่อง → ใช้ผ่านการตรวจไม่ได้', async () => {
    const a = await enrolled(A, { counter: 5 });
    const ok = await check(A, a.phone, a.cred);
    expect(ok.r.ok).toBe(true);
    // 1) ส่งคำขอเดิมซ้ำ (replay)
    expect(await call(A, ok.body!)).toMatchObject({ ok: false, code: 'CHALLENGE_INVALID' });
    // 2) มีเพียงกุญแจสาธารณะของเครื่อง (คัดลอกได้) แต่ไม่มีกุญแจลับ → ลายมือชื่อไม่ผ่าน
    const thief = await softDeviceKey();
    const o = await call(A, { action: 'check-options', event_type: 'CHECK_OUT' });
    const forged = await call(A, { action: 'check', challenge_id: o.challenge_id, device_public_key: a.phone.spki,
      device_signature: await thief.sign(deviceMessage('CHECK', o.challenge, A, 'CHECK_OUT')), assertion: await softAssert(a.cred, ORIGIN, o.challenge) });
    expect(forged).toMatchObject({ ok: false, code: 'DEVICE_SIGNATURE_INVALID' });
    // 3) Passkey ที่ซิงก์ไปเครื่องอื่น (มีกุญแจ Passkey แต่กุญแจประจำเครื่องต่างกัน) → เครื่องไม่ได้ลงทะเบียน
    expect((await check(A, thief, a.cred, 'CHECK_OUT')).r).toMatchObject({ ok: false, code: 'UNREGISTERED_DEVICE' });
    // 4) Passkey ที่ถูกโคลน (ตัวนับย้อนกลับ/ไม่เพิ่มจากครั้งที่ใช้สำเร็จล่าสุด) → ปฏิเสธ
    a.cred.counter = st.devices.find((d) => d.id === a.deviceId)!.sign_count;
    const o2 = await call(A, { action: 'check-options', event_type: 'CHECK_OUT' });
    const cloned = await call(A, { action: 'check', challenge_id: o2.challenge_id, device_public_key: a.phone.spki,
      device_signature: await a.phone.sign(deviceMessage('CHECK', o2.challenge, A, 'CHECK_OUT')), assertion: await softAssert(a.cred, ORIGIN, o2.challenge, { bumpCounter: false }) });
    expect(cloned).toMatchObject({ ok: false, code: 'SIGN_COUNT_REPLAY' });
  });

  it('เปลี่ยนเครื่องโดยได้รับอนุมัติ → เครื่องใหม่ใช้ได้ เครื่องเดิมถูกยกเลิก (มีประวัติ)', async () => {
    const a = await enrolled(A);
    const newPhone = await softDeviceKey();
    const { r, cred } = await register(A, newPhone);
    expect((await check(A, a.phone, a.cred)).r.ok).toBe(true);           // ระหว่างรออนุมัติ เครื่องเดิมยังใช้ได้
    expect((await approve(DIR, r.device.id)).message).toContain('ยกเลิกเครื่องเดิม');
    expect(st.devices.find((d) => d.id === a.deviceId)).toMatchObject({ status: 'REVOKED', revoke_reason: 'REPLACED' });
    expect((await check(A, newPhone, cred)).r.ok).toBe(true);
    expect((await check(A, a.phone, a.cred)).r).toMatchObject({ ok: false, code: 'DEVICE_REVOKED' });
    expect(lastEvent('DEVICE_CHANGE_APPROVED')).toBeTruthy();
  });

  it('อุปกรณ์สูญหาย → ระงับได้ทันที (เจ้าของแจ้งเอง หรือผู้มีอำนาจระงับ)', async () => {
    const a = await enrolled(A);
    expect((await call(A, { action: 'report-lost' })).ok).toBe(true);
    expect((await check(A, a.phone, a.cred)).r).toMatchObject({ ok: false, code: 'NO_ACTIVE_DEVICE' });
    const b = await enrolled(B);
    expect((await call(DIR, { action: 'revoke', device_id: b.deviceId, reason: 'LOST' })).ok).toBe(true);
    expect((await check(B, b.phone, b.cred)).r).toMatchObject({ ok: false, code: 'NO_ACTIVE_DEVICE' });
  });

  it('ระบบตรวจสอบอุปกรณ์ขัดข้อง → ไม่ออกบัตรผ่าน (fail closed) พร้อมแนะนำกระบวนการสำรอง', async () => {
    const a = await enrolled(A);
    failStore = true;
    const r = await call(A, { action: 'check-options', event_type: 'CHECK_IN' });
    expect(r).toMatchObject({ ok: false, code: 'SERVER_ERROR', status: 500 });
    expect(r.message).toContain('ยื่นคำขอลงเวลาด้วยเหตุจำเป็น');
    failStore = false;
    expect(st.passes).toHaveLength(0);
    expect((await check(A, a.phone, a.cred)).r.ok).toBe(true);
  });

  it('ต้องปลดล็อกเครื่อง (User Verification) ทั้งตอนลงทะเบียนและลงเวลา · ต้องเป็นเว็บไซต์นี้เท่านั้น', async () => {
    expect((await register(A, await softDeviceKey(), { uv: false })).r).toMatchObject({ ok: false, code: 'USER_NOT_VERIFIED' });
    const b = await enrolled(B);
    expect((await check(B, b.phone, b.cred, 'CHECK_IN', { uv: false })).r).toMatchObject({ ok: false, code: 'USER_NOT_VERIFIED' });
    expect((await check(B, b.phone, b.cred, 'CHECK_IN', { rpId: 'evil.example' })).r).toMatchObject({ ok: false, code: 'RPID_MISMATCH' });
    expect(await call(B, { action: 'status' }, 'https://evil.example')).toMatchObject({ status: 403 });
    expect(await call(null, { action: 'status' })).toMatchObject({ status: 401 });
  });

  it('บัตรผ่านผูกประเภทการลงเวลา · สิทธิ์ผู้อนุมัติ · อนุมัติตนเองไม่ได้ · บัญชีระงับใช้ไม่ได้', async () => {
    const a = await enrolled(A);
    expect((await check(A, a.phone, a.cred, 'CHECK_IN')).r.ok).toBe(true);
    expect(consumePass(st, A, 'CHECK_OUT')).toBe(false);
    expect((await call(A, { action: 'admin-list' })).code).toBe('NOT_AUTHORIZED');
    expect((await call(A, { action: 'set-mode', mode: 'OFF' })).code).toBe('NOT_AUTHORIZED');
    const { r } = await register(DIR, await softDeviceKey());
    expect((await approve(DIR, r.device.id)).code).toBe('SELF_APPROVAL');
    expect((await approve(ADM, r.device.id)).ok).toBe(true);           // ผู้ดูแลระบบอนุมัติเครื่องของ ผอ.
    st.profiles.find((p) => p.id === A)!.status = 'SUSPENDED';
    expect((await call(A, { action: 'status' })).code).toBe('ACCOUNT_INACTIVE');
  });

  it('บันทึกหลักฐานไม่มีข้อมูลลับ (ไม่มีกุญแจ ลายมือชื่อ challenge หรือข้อมูลชีวมิติ)', async () => {
    const a = await enrolled(A);
    await check(A, a.phone, a.cred);
    await register(B, a.phone);
    const dump = JSON.stringify(st.events);
    expect(dump).not.toContain(a.phone.spki);
    for (const c of st.challenges) expect(dump).not.toContain(c.challenge);
    for (const e of st.events) expect(Object.keys(e).sort()).toEqual(expect.arrayContaining(['event_type', 'result']));
    expect(st.events.every((e) => !e.device_ref || e.device_ref.length <= 10)).toBe(true);
  });
});

describe('คำสั่ง 037/2569: บัตรผ่านสำหรับลงเวลา OT', () => {
  it('ยืนยันโทรศัพท์สำหรับ OT_START/OT_END → บัตรผ่านผูกประเภท OT ใช้กับลงเวลาราชการไม่ได้ และกลับกัน', async () => {
    const { phone, cred } = await enrolled(A);
    expect((await check(A, phone, cred, 'OT_START')).r).toMatchObject({ ok: true, code: 'VERIFIED', event_type: 'OT_START' });
    expect(consumePass(st, A, 'CHECK_IN')).toBe(false);
    expect(consumePass(st, A, 'OT_START')).toBe(true);
    expect((await check(A, phone, cred, 'CHECK_IN')).r).toMatchObject({ ok: true, event_type: 'CHECK_IN' });
    expect(consumePass(st, A, 'OT_END')).toBe(false);
    expect((await check(A, phone, cred, 'OT_END')).r).toMatchObject({ ok: true, event_type: 'OT_END' });
    expect(consumePass(st, A, 'OT_END')).toBe(true);
  });

  it('ประเภทอื่นถูกปฏิเสธ · ลายมือชื่อที่ลงสำหรับประเภทอื่นใช้ไม่ได้', async () => {
    const { phone, cred } = await enrolled(A);
    expect(await call(A, { action: 'check-options', event_type: 'OT_FOREVER' })).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
    const o = await call(A, { action: 'check-options', event_type: 'OT_START' });
    const assertion = await softAssert(cred, ORIGIN, o.challenge);
    const r = await call(A, { action: 'check', challenge_id: o.challenge_id, device_public_key: phone.spki,
      device_signature: await phone.sign(deviceMessage('CHECK', o.challenge, A, 'CHECK_IN')), assertion });
    expect(r).toMatchObject({ ok: false, code: 'DEVICE_SIGNATURE_INVALID' });
    expect(consumePass(st, A, 'OT_START')).toBe(false);
  });
});

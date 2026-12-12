// จุดลงเวลาเครื่องกลาง: ทดสอบตรรกะ Edge Function (device-auth ฝั่งผู้ดูแล/บุคลากร + kiosk ฝั่งเครื่องกลาง) ด้วยกุญแจจริง (ECDSA P-256)
// การบันทึกเวลาในฐานข้อมูล (device_guard.kiosk_record → record_attendance) ทดสอบใน tests/integration/kiosk.test.ts
import { beforeEach, describe, expect, it } from 'vitest';
import { makeHandler, makeKioskHandler, type Profile } from '../../supabase/functions/device-auth/handler.ts';
import { deviceMessage, kioskMessage } from '../../supabase/functions/device-auth/webauthn.ts';
import { hashPin, pinProblem, verifyPin } from '../../supabase/functions/device-auth/pin.ts';
import { emptyState, memoryStore, softCreate, softDeviceKey, type MemState } from '../support/deviceAuth.ts';

const ORIGIN = 'https://yutiam15.github.io';
const ORG = 'aaaaaaaa-0000-4000-a000-000000000001';
const A = '00000000-0000-4000-a000-00000000000a';
const B = '00000000-0000-4000-a000-00000000000b';
const DIR = '00000000-0000-4000-a000-000000000002';
const person = (id: string, code: string, status = 'ACTIVE'): Profile => ({ id, organization_id: ORG, status, first_name: code, last_name: 'สมมติ', employee_code: code });
const POS = { latitude: 14.9, longitude: 100.4, accuracy: 12, timestamp: new Date().toISOString() };

let st: MemState;
let dev: (r: Request) => Promise<Response>;
let kiosk: (r: Request) => Promise<Response>;
let failStore = false;
beforeEach(() => {
  st = emptyState([person(A, 'A001'), person(B, 'B002'), person(DIR, 'D001'), person('00000000-0000-4000-a000-00000000000c', 'C003', 'SUSPENDED')],
    { [A]: ['EMPLOYEE'], [B]: ['EMPLOYEE'], [DIR]: ['EMPLOYEE', 'DIRECTOR'] });
  st.mode[ORG] = 'ENFORCE';
  failStore = false;
  const store = memoryStore(st);
  const guarded = new Proxy(store, { get: (t, k) => (failStore ? () => Promise.reject(new Error('db down')) : (t as never)[k]) });
  const env = (k: string) => (k === 'ALLOWED_ORIGIN' ? ORIGIN : undefined);
  dev = makeHandler({ env, verifyJwt: async (j) => (j.startsWith('jwt-') ? j.slice(4) : null), store: guarded });
  kiosk = makeKioskHandler({ env, store: guarded });
});

const post = async (h: (r: Request) => Promise<Response>, body: Record<string, unknown>, headers: Record<string, string> = {}) => {
  const r = await h(new Request('https://x.supabase.co/functions/v1/x', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) };
};
const asUser = (uid: string, body: Record<string, unknown>) => post(dev, body, { authorization: `Bearer jwt-${uid}` });
type Key = Awaited<ReturnType<typeof softDeviceKey>>;

async function setupKiosk(by = DIR, label = 'แท็บเล็ตธุรการ') {
  const k = await softDeviceKey();
  const o = await asUser(by, { action: 'kiosk-register-options' });
  if (!o.ok) return { k, r: o };
  const r = await asUser(by, { action: 'kiosk-register', challenge_id: o.challenge_id, kiosk_public_key: k.spki, signature: await k.sign(deviceMessage('KIOSK_REGISTER', o.challenge, by)), label });
  return { k, r };
}
async function punch(k: Key, code: string, pin: string, eventType = 'CHECK_IN', tweak: { signFor?: string; reuse?: { challenge_id: string; signature: string } } = {}) {
  const o = await post(kiosk, { action: 'options', kiosk_public_key: k.spki });
  if (!o.ok) return o;
  const idem = `idem-${Math.random().toString(36).slice(2, 12)}`;
  const body = { action: 'punch', kiosk_public_key: k.spki, challenge_id: tweak.reuse?.challenge_id ?? o.challenge_id,
    signature: tweak.reuse?.signature ?? await k.sign(kioskMessage(o.challenge, tweak.signFor ?? code, eventType, idem)),
    employee_code: code, pin, event_type: eventType, idempotency_key: idem, position: POS, client_time: new Date().toISOString() };
  return { ...(await post(kiosk, body)), _body: body };
}

describe('PIN', () => {
  it('เก็บเฉพาะค่าแฮช PBKDF2 และตรวจได้ถูกต้อง · ปฏิเสธ PIN ที่เดาง่าย', async () => {
    const h = await hashPin('482916');
    expect(h).toMatch(/^pbkdf2-sha256\$100000\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(h).not.toContain('482916');
    expect(await verifyPin('482916', h)).toBe(true);
    expect(await verifyPin('482917', h)).toBe(false);
    expect(await verifyPin('482916', null)).toBe(false);
    for (const bad of ['12345', '1234567', 'abcdef', '111111', '123456', '654321', '012345']) expect(pinProblem(bad)).not.toBeNull();
    expect(pinProblem('482916')).toBeNull();
  });
  it('บุคลากรตั้ง/ยกเลิก PIN ของตนเอง · PIN ที่เดาง่ายถูกปฏิเสธ', async () => {
    expect(await asUser(A, { action: 'kiosk-pin-set', pin: '123456' })).toMatchObject({ ok: false, code: 'PIN_WEAK' });
    expect(await asUser(A, { action: 'kiosk-pin-set', pin: '482916' })).toMatchObject({ ok: true });
    expect(st.pins).toHaveLength(1);
    expect(JSON.stringify(st)).not.toContain('"482916"');
    expect((await asUser(A, { action: 'status' })).kiosk_pin).toMatchObject({ set: true, locked: false });
    expect(await asUser(A, { action: 'kiosk-pin-clear' })).toMatchObject({ ok: true });
    expect(st.pins).toHaveLength(0);
  });
});

describe('ตั้งจุดลงเวลาเครื่องกลาง', () => {
  it('เฉพาะผู้อำนวยการ/ผู้ดูแลระบบ · ต้องพิสูจน์ว่าถือกุญแจของเครื่อง', async () => {
    expect((await setupKiosk(A)).r).toMatchObject({ ok: false, code: 'NOT_AUTHORIZED' });
    const k = await softDeviceKey(); const other = await softDeviceKey();
    const o = await asUser(DIR, { action: 'kiosk-register-options' });
    const bad = await asUser(DIR, { action: 'kiosk-register', challenge_id: o.challenge_id, kiosk_public_key: k.spki, signature: await other.sign(deviceMessage('KIOSK_REGISTER', o.challenge, DIR)), label: 'x' });
    expect(bad).toMatchObject({ ok: false, code: 'DEVICE_SIGNATURE_INVALID' });
    const { r } = await setupKiosk();
    expect(r).toMatchObject({ ok: true });
    expect(st.kiosks).toHaveLength(1);
  });
  it('โทรศัพท์ของบุคลากรตั้งเป็นเครื่องกลางไม่ได้ และเครื่องกลางลงทะเบียนเป็นโทรศัพท์ไม่ได้', async () => {
    // A ลงทะเบียนโทรศัพท์ → ผอ. พยายามใช้กุญแจเดียวกันเป็นเครื่องกลาง
    const phone = await softDeviceKey();
    const ro = await asUser(A, { action: 'register-options' });
    const { response } = await softCreate('yutiam15.github.io', ORIGIN, ro.challenge);
    expect((await asUser(A, { action: 'register', challenge_id: ro.challenge_id, device_public_key: phone.spki, device_signature: await phone.sign(deviceMessage('REGISTER', ro.challenge, A)), webauthn: response })).ok).toBe(true);
    const o = await asUser(DIR, { action: 'kiosk-register-options' });
    expect(await asUser(DIR, { action: 'kiosk-register', challenge_id: o.challenge_id, kiosk_public_key: phone.spki, signature: await phone.sign(deviceMessage('KIOSK_REGISTER', o.challenge, DIR)), label: 'x' }))
      .toMatchObject({ ok: false, code: 'KEY_IS_PHONE' });
    // เครื่องกลาง → B พยายามลงทะเบียนเป็นโทรศัพท์ตนเอง
    const { k } = await setupKiosk();
    const bo = await asUser(B, { action: 'register-options' });
    const b = await softCreate('yutiam15.github.io', ORIGIN, bo.challenge);
    expect(await asUser(B, { action: 'register', challenge_id: bo.challenge_id, device_public_key: k.spki, device_signature: await k.sign(deviceMessage('REGISTER', bo.challenge, B)), webauthn: b.response }))
      .toMatchObject({ ok: false, code: 'KEY_IS_KIOSK' });
    expect(st.events.map((e) => e.event_type)).toEqual(expect.arrayContaining(['PHONE_AS_KIOSK', 'KIOSK_KEY_AS_PHONE']));
  });
});

describe('ลงเวลาที่เครื่องกลาง', () => {
  it('รหัสบุคลากร + PIN ถูก → บันทึกเวลา (ผ่านบัตรผ่านของเครื่องกลาง) แม้โหมดบังคับใช้', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    const r = await punch(k, 'A001', '482916');
    expect(r).toMatchObject({ ok: true, code: 'RECORDED', name: 'A001 สมมติ', event_type: 'CHECK_IN' });
    expect(st.recorded).toHaveLength(1);
    expect(st.recorded[0]).toMatchObject({ user_id: A, event_type: 'CHECK_IN', latitude: POS.latitude, accuracy: POS.accuracy });
    expect(st.passes.at(-1)).toMatchObject({ user_id: A, device_id: null, kiosk_id: st.kiosks[0].id, used: true });
    expect(st.events.at(-1)).toMatchObject({ user_id: A, kiosk_id: st.kiosks[0].id, event_type: 'KIOSK_PUNCH', result: 'ALLOW' });
  });
  it('PIN ผิด / รหัสไม่มี / ยังไม่ตั้ง PIN / บัญชีระงับ → ข้อความเดียวกัน (ไม่บอกว่ามีรหัสนี้หรือไม่) และไม่บันทึกเวลา', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    for (const [code, pin] of [['A001', '482917'], ['ZZ99', '482916'], ['B002', '482916'], ['C003', '482916']]) {
      expect(await punch(k, code, pin)).toMatchObject({ ok: false, code: 'BAD_PIN', message: 'รหัสบุคลากรหรือ PIN ไม่ถูกต้อง' });
    }
    expect(st.recorded).toHaveLength(0);
    expect(st.events.filter((e) => e.event_type === 'KIOSK_PIN_FAILED')).toHaveLength(4);
  });
  it('PIN ผิด 5 ครั้ง → ล็อก 15 นาที (PIN ถูกก็ใช้ไม่ได้) → ผู้อำนวยการปลดล็อกได้', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    for (let i = 0; i < 5; i++) expect((await punch(k, 'A001', '000001')).code).toBe('BAD_PIN');
    expect(await punch(k, 'A001', '482916')).toMatchObject({ ok: false, code: 'PIN_LOCKED' });
    expect(st.recorded).toHaveLength(0);
    expect((await asUser(DIR, { action: 'admin-list' })).kiosk_pins).toEqual([expect.objectContaining({ user_id: A, locked: true })]);
    expect(await asUser(B, { action: 'kiosk-pin-unlock', user_id: A })).toMatchObject({ code: 'NOT_AUTHORIZED' });
    expect(await asUser(DIR, { action: 'kiosk-pin-unlock', user_id: A })).toMatchObject({ ok: true });
    expect(await punch(k, 'A001', '482916')).toMatchObject({ ok: true });
  });
  it('ใส่ PIN ผิดถี่ผิดปกติทั้งเครื่อง (เดาหลายรหัส) → พักเครื่องกลางชั่วคราว', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    for (let i = 0; i < 20; i++) await punch(k, `X${i}`, '482916');
    expect(await punch(k, 'A001', '482916')).toMatchObject({ ok: false, code: 'KIOSK_THROTTLED' });
  });
  it('เครื่อง/เบราว์เซอร์อื่นที่ไม่ใช่เครื่องกลาง ใช้ไม่ได้ · ลายมือชื่อปลอม/ส่งซ้ำ/แก้รหัสบุคลากรหลังลงนาม ใช้ไม่ได้', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    await asUser(B, { action: 'kiosk-pin-set', pin: '739204' });
    const stranger = await softDeviceKey();
    expect(await punch(stranger, 'A001', '482916')).toMatchObject({ ok: false, code: 'KIOSK_NOT_REGISTERED' });
    // ลงนามให้ A001 แต่ส่งเป็น B002 → ลายมือชื่อไม่ตรง
    expect(await punch(k, 'B002', '739204', 'CHECK_IN', { signFor: 'A001' })).toMatchObject({ ok: false, code: 'DEVICE_SIGNATURE_INVALID' });
    // ส่งคำขอเดิมซ้ำ (challenge ใช้ครั้งเดียว)
    const ok = await punch(k, 'A001', '482916');
    expect(ok.ok).toBe(true);
    expect(await post(kiosk, ok._body)).toMatchObject({ ok: false, code: 'CHALLENGE_INVALID' });
    // คนนอกที่ได้ลายมือชื่อเก่าไป แต่ไม่มีกุญแจเครื่องกลาง ก็ขอ challenge ใหม่แล้วลงนามไม่ได้
    expect(st.recorded).toHaveLength(1);
  });
  it('ระงับเครื่องกลาง → ใช้ไม่ได้ทันที · origin อื่นถูกปฏิเสธ · ระบบขัดข้อง = ไม่บันทึก (fail closed)', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    const r = await post(kiosk, { action: 'options', kiosk_public_key: k.spki }, { origin: 'https://evil.example' });
    expect(r).toMatchObject({ status: 403, code: 'ORIGIN' });
    failStore = true;
    expect(await punch(k, 'A001', '482916')).toMatchObject({ status: 500, ok: false, code: 'SERVER_ERROR' });
    failStore = false;
    expect(await asUser(DIR, { action: 'kiosk-revoke', kiosk_id: st.kiosks[0].id })).toMatchObject({ ok: true });
    expect(await punch(k, 'A001', '482916')).toMatchObject({ ok: false, code: 'KIOSK_REVOKED' });
    expect(st.recorded).toHaveLength(0);
  });
  it('ผลจาก record_attendance (เช่น อยู่นอกพื้นที่ / ยังไม่รับทราบประกาศความเป็นส่วนตัว) ส่งกลับไปที่เครื่องกลาง', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    st.record = () => ({ ok: false, code: 'PRIVACY_NOTICE_REQUIRED', message: 'กรุณาอ่านและรับทราบประกาศความเป็นส่วนตัวก่อนลงเวลา' });
    expect(await punch(k, 'A001', '482916')).toMatchObject({ status: 422, ok: false, code: 'PRIVACY_NOTICE_REQUIRED' });
    expect(st.events.at(-1)).toMatchObject({ event_type: 'KIOSK_PUNCH', result: 'DENY' });
    expect(st.passes.at(-1)?.used).toBe(true);
  });
});

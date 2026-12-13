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
const CT = new Date().toISOString();

let st: MemState;
let dev: (r: Request) => Promise<Response>;
let kiosk: (r: Request) => Promise<Response>;
let failStore = false;
beforeEach(() => {
  st = emptyState([person(A, 'A001'), person(B, 'B002'), person(DIR, 'D001'), person('00000000-0000-4000-a000-00000000000c', 'C003', 'SUSPENDED')],
    { [A]: ['EMPLOYEE'], [B]: ['EMPLOYEE'], [DIR]: ['EMPLOYEE', 'DIRECTOR'] });
  st.mode[ORG] = 'ENFORCE';
  st.kioskSettings[ORG] = { mode: 'ALL', pilot_user_ids: [] };   // ชุดทดสอบเดิม: เปิดใช้ทุกคน · ค่าเริ่มต้นจริง (OFF) ทดสอบแยกด้านล่าง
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
async function punch(k: Key, code: string, pin: string, eventType = 'CHECK_IN', tweak: { signFor?: string; signPos?: typeof POS; reuse?: { challenge_id: string; signature: string } } = {}) {
  const o = await post(kiosk, { action: 'options', kiosk_public_key: k.spki });
  if (!o.ok) return o;
  const idem = `idem-${Math.random().toString(36).slice(2, 12)}`;
  const ct = new Date().toISOString();
  const body = { action: 'punch', kiosk_public_key: k.spki, challenge_id: tweak.reuse?.challenge_id ?? o.challenge_id,
    signature: tweak.reuse?.signature ?? await k.sign(kioskMessage(o.challenge, tweak.signFor ?? code, eventType, idem, tweak.signPos ?? POS, ct)),
    employee_code: code, pin, event_type: eventType, idempotency_key: idem, position: POS, client_time: ct };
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
    for (const bad of ['12345', '1234567', 'abcdef', '111111', '123456', '654321', '012345', '121212', '123123', '112233', '123321', '909090']) expect(pinProblem(bad)).not.toBeNull();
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

describe('คำสั่ง 032: เปิดใช้แบบควบคุม (ปิด → นำร่อง → ทุกคน) และการป้องกันการเดา PIN เพิ่มเติม', () => {
  it('ค่าเริ่มต้น = ปิด: เครื่องกลางใช้ไม่ได้ · ตั้ง PIN ไม่ได้ (ไม่เปิดใช้อัตโนมัติหลังติดตั้ง)', async () => {
    delete st.kioskSettings[ORG];
    const { k, r } = await setupKiosk();
    expect(r).toMatchObject({ ok: true });                                   // ผอ. ตั้งเครื่องเตรียมไว้ได้
    expect(await asUser(A, { action: 'kiosk-pin-set', pin: '482916' })).toMatchObject({ ok: false, code: 'KIOSK_DISABLED' });
    expect((await asUser(A, { action: 'status' })).kiosk).toEqual({ mode: 'OFF', eligible: false });
    expect(await post(kiosk, { action: 'options', kiosk_public_key: k.spki })).toMatchObject({ status: 403, code: 'KIOSK_DISABLED' });
    expect(st.recorded).toHaveLength(0);
  });
  it('นำร่อง: เฉพาะผู้ที่ได้รับเลือก · ผู้อื่นตั้ง PIN/ลงเวลาไม่ได้ · ตั้งค่าได้เฉพาะผู้อนุมัติ', async () => {
    delete st.kioskSettings[ORG];
    expect(await asUser(A, { action: 'kiosk-settings', mode: 'ALL' })).toMatchObject({ status: 403, code: 'NOT_AUTHORIZED' });
    expect(await asUser(DIR, { action: 'kiosk-settings', mode: 'PILOT', pilot_user_ids: [] })).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
    expect(await asUser(DIR, { action: 'kiosk-settings', mode: 'PILOT', pilot_user_ids: ['00000000-0000-4000-a000-0000000000ff'] })).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
    expect(await asUser(DIR, { action: 'kiosk-settings', mode: 'PILOT', pilot_user_ids: [A] })).toMatchObject({ ok: true });
    expect((await asUser(DIR, { action: 'admin-list' })).kiosk_settings).toEqual({ mode: 'PILOT', pilot_user_ids: [A] });
    const { k } = await setupKiosk();
    expect(await asUser(A, { action: 'kiosk-pin-set', pin: '482916' })).toMatchObject({ ok: true });
    expect(await asUser(B, { action: 'kiosk-pin-set', pin: '582916' })).toMatchObject({ ok: false, code: 'KIOSK_NOT_IN_PILOT' });
    expect((await asUser(B, { action: 'status' })).kiosk).toEqual({ mode: 'PILOT', eligible: false });
    expect(await punch(k, 'A001', '482916')).toMatchObject({ ok: true, code: 'RECORDED' });
    // B เคยตั้ง PIN ไว้ตอนเปิดทุกคน แล้วถอยกลับมานำร่อง → ลงเวลาไม่ได้
    st.kioskSettings[ORG] = { mode: 'ALL', pilot_user_ids: [] };
    expect(await asUser(B, { action: 'kiosk-pin-set', pin: '582916' })).toMatchObject({ ok: true });
    expect(await asUser(DIR, { action: 'kiosk-settings', mode: 'PILOT', pilot_user_ids: [A] })).toMatchObject({ ok: true });
    expect(await punch(k, 'B002', '582916')).toMatchObject({ status: 403, code: 'KIOSK_NOT_IN_PILOT' });
    expect(st.recorded.map((x) => x.user_id)).toEqual([A]);
    expect(st.events.some((e) => e.event_type === 'KIOSK_SETTINGS_CHANGED')).toBe(true);
    // ปิดอีกครั้ง → หยุดทันที
    expect(await asUser(DIR, { action: 'kiosk-settings', mode: 'OFF' })).toMatchObject({ ok: true });
    expect(await punch(k, 'A001', '482916')).toMatchObject({ code: 'KIOSK_DISABLED' });
  });
  it('ยิงคำขอเดา PIN พร้อมกัน 12 รายการ → ตรวจ PIN จริงได้ไม่เกิน 5 ครั้ง แล้วล็อก', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    // เตรียมคำขอที่ลงนามแล้วไว้ก่อน แล้วส่งพร้อมกัน
    const bodies = [];
    for (let i = 0; i < 12; i++) {
      const o = await post(kiosk, { action: 'options', kiosk_public_key: k.spki });
      const idem = `idem-race-${i}-xxxx`; const guess = String(100000 + i * 7919).slice(0, 6);
      bodies.push({ action: 'punch', kiosk_public_key: k.spki, challenge_id: o.challenge_id, signature: await k.sign(kioskMessage(o.challenge, 'A001', 'CHECK_IN', idem, POS, CT)),
        employee_code: 'A001', pin: guess, event_type: 'CHECK_IN', idempotency_key: idem, position: POS, client_time: CT });
    }
    const res = await Promise.all(bodies.map((b) => post(kiosk, b)));
    expect(res.filter((r) => r.code === 'BAD_PIN').length).toBeLessThanOrEqual(5);
    expect(res.every((r) => ['BAD_PIN', 'PIN_LOCKED', 'BUSY'].includes(r.code))).toBe(true);
    expect(st.pins[0].locked_until).not.toBeNull();
    expect(await punch(k, 'A001', '482916')).toMatchObject({ status: 423, code: 'PIN_LOCKED' });
  });
  it('ถูกล็อกครบ 3 รอบติดกัน → ล็อกจนกว่าผู้อนุมัติปลด (เดาได้ไม่เกิน 15 ครั้งต่อคน) · ใส่ถูกแล้วนับใหม่', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    for (let round = 1; round <= 3; round++) {
      for (let i = 0; i < 5; i++) expect(await punch(k, 'A001', '000001')).toMatchObject({ code: 'BAD_PIN' });
      expect(st.pins[0].lock_count).toBe(round);
      if (round < 3) { expect(Date.parse(st.pins[0].locked_until!) - Date.now()).toBeLessThan(16 * 60000); st.pins[0].locked_until = new Date(Date.now() - 1000).toISOString(); st.events = []; }
    }
    expect(st.pins[0].locked_until).toBe('9999-12-31T00:00:00.000Z');
    const r = await punch(k, 'A001', '482916');
    expect(r).toMatchObject({ status: 423, code: 'PIN_LOCKED' });
    expect(r.message).toContain('ปลดล็อก');
    expect(await asUser(DIR, { action: 'kiosk-pin-unlock', user_id: A })).toMatchObject({ ok: true });
    expect(st.pins[0]).toMatchObject({ failed_count: 0, lock_count: 0, locked_until: null });
    expect(await punch(k, 'A001', '482916')).toMatchObject({ ok: true });
  });
});

describe('คำสั่ง 033: ลายมือชื่อครอบคลุมพิกัด/เวลา และส่ง challenge ให้ฐานข้อมูลตรวจซ้ำ', () => {
  it('แก้พิกัดหลังเครื่องกลางลงนาม (เช่น ดักแก้คำขอ) → ลายมือชื่อไม่ผ่าน ไม่ตรวจ PIN ไม่บันทึก', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    const r = await punch(k, 'A001', '482916', 'CHECK_IN', { signPos: { ...POS, latitude: 13.7563, longitude: 100.5018 } });
    expect(r).toMatchObject({ status: 403, code: 'DEVICE_SIGNATURE_INVALID' });
    expect(st.recorded).toHaveLength(0);
    expect(st.pins[0].failed_count).toBe(0);   // คำขอที่ลายมือชื่อไม่ผ่าน ไม่กินสิทธิ์ลอง PIN ของบุคลากร (กันกลั่นแกล้งให้ล็อก)
  });
  it('ส่ง challenge ที่ตรวจแล้วให้ kiosk_record (ฐานข้อมูลผูก 1 challenge = 1 รายการ)', async () => {
    const { k } = await setupKiosk();
    await asUser(A, { action: 'kiosk-pin-set', pin: '482916' });
    const r = await punch(k, 'A001', '482916');
    expect(r).toMatchObject({ ok: true });
    expect(st.recorded[0].challenge_id).toBe(r._body.challenge_id);
  });
});

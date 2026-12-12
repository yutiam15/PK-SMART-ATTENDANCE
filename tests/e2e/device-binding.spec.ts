// คำสั่ง 029/2569 — ทดสอบในเบราว์เซอร์จริง (Chromium): Web Crypto + IndexedDB + Passkey ผ่าน Virtual Authenticator ของ Chrome DevTools Protocol
// Edge Function device-auth = ตรรกะจริง (handler.ts) + ที่เก็บในหน่วยความจำ · การบังคับใช้ในฐานข้อมูลจำลองตาม Trigger (ทดสอบจริงใน tests/integration/device_binding.test.ts)
// "โทรศัพท์" แต่ละเครื่อง = Browser Context แยก (IndexedDB แยก) + Virtual Authenticator ของตัวเอง · ข้อมูลสมมติทั้งหมด
import { expect, test, type Browser, type Page } from '@playwright/test';
import { installMock, login, type MockState } from './mock';
import { emptyState, type MemState } from '../support/deviceAuth';

const ORG = '10000000-0000-4000-a000-000000000001';
const STAFF1 = '00000000-0000-4000-a000-000000000004';
const STAFF2 = '00000000-0000-4000-a000-000000000005';
const DIRECTOR = '00000000-0000-4000-a000-000000000002';
const OFFICE = { latitude: 14.9213, longitude: 100.3529, accuracy: 15 };
const p = (id: string, first: string) => ({ id, organization_id: ORG, status: 'ACTIVE', first_name: first, last_name: 'ทดสอบ', employee_code: first });
const newState = (mode: 'OFF' | 'MONITOR' | 'ENFORCE'): MemState => {
  const s = emptyState([p(STAFF1, 'สมชาย'), p(STAFF2, 'สมหญิง'), p(DIRECTOR, 'ผู้อำนวยการ')],
    { [STAFF1]: ['EMPLOYEE'], [STAFF2]: ['EMPLOYEE'], [DIRECTOR]: ['EMPLOYEE', 'DIRECTOR'] });
  s.mode[ORG] = mode; return s;
};

test.skip(({ browserName }) => browserName !== 'chromium', 'Virtual Authenticator ใช้ได้เฉพาะ Chromium');

async function phone(browser: Browser, device: MemState): Promise<{ page: Page; st: MockState }> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'th-TH', timezoneId: 'Asia/Bangkok', permissions: ['geolocation'], geolocation: OFFICE });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const st = await installMock(page, { device });
  return { page, st };
}
async function logout(page: Page) {
  await page.getByRole('link', { name: 'บัญชีของฉัน' }).click();
  await page.getByTestId('logout').click();
  await expect(page.getByRole('button', { name: 'เข้าสู่ระบบ' })).toBeVisible();
}
async function registerHere(page: Page, label: string) {
  await page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name: /^อุปกรณ์/ }).click();
  await page.getByLabel('ชื่อเรียกเครื่อง').fill(label);
  await page.getByRole('button', { name: /ลงทะเบียนเครื่องนี้|ขอเปลี่ยนเป็นเครื่องนี้/ }).click();
  await expect(page.getByText('ส่งคำขอลงทะเบียนเครื่องแล้ว')).toBeVisible();
}
async function approveAll(page: Page, names: string[]) {
  await page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name: /^อุปกรณ์/ }).click();
  for (const n of names) {
    await page.getByRole('group', { name: `คำขออุปกรณ์ของ ${n} ทดสอบ` }).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'อนุมัติแล้ว' })).toBeVisible();
  }
}
async function clockIn(page: Page, st: MockState) {
  st.today = [];
  await page.getByRole('link', { name: 'ลงเวลา', exact: true }).click();
  await page.reload();
  await page.getByTestId('btn-check-in').click();
}
const denied = async (page: Page, code: string) => expect(page.getByTestId('attendance-message')).toHaveAttribute('data-code', code);

test('เกณฑ์ตรวจรับ 029: ลงเวลาได้เฉพาะเจ้าของเครื่อง · สลับบัญชี/ล้างข้อมูล/โหมดไม่ระบุตัวตนถูกปฏิเสธ · เปลี่ยนเครื่องต้องอนุมัติ · แจ้งหายระงับทันที', async ({ browser }) => {
  test.setTimeout(120_000);
  const dev = newState('ENFORCE');
  const A = await phone(browser, dev);       // โทรศัพท์ของ สมชาย
  const B = await phone(browser, dev);       // โทรศัพท์ของ สมหญิง
  const D = await phone(browser, dev);       // เครื่องของผู้อำนวยการ

  // 1) ลงทะเบียนเครื่อง → ก่อนอนุมัติลงเวลาไม่ได้
  await login(A.page); await registerHere(A.page, 'โทรศัพท์สมชาย');
  await clockIn(A.page, A.st); await denied(A.page, 'DEVICE_PENDING');
  expect(A.st.recordCalls).toHaveLength(0);
  await login(B.page, 'staff2@demo.pksa.invalid'); await registerHere(B.page, 'โทรศัพท์สมหญิง');
  await login(D.page, 'director@demo.pksa.invalid'); await approveAll(D.page, ['สมชาย', 'สมหญิง']);

  // 2) A ลงเวลาจากเครื่อง A (ปลดล็อกเครื่องผ่าน Passkey) → อนุญาต
  await clockIn(A.page, A.st);
  await expect(A.page.getByTestId('receipt-ref')).toBeVisible();
  expect(A.st.recordCalls).toHaveLength(1);
  expect(dev.events.some((e) => e.event_type === 'DEVICE_CHECK_PASSED' && e.user_id === STAFF1)).toBe(true);

  // 3) A ออกจากระบบ → B เข้าบัญชีตนเองบนเครื่อง A → ปฏิเสธ + บันทึกเหตุผิดปกติ
  await logout(A.page);
  await login(A.page, 'staff2@demo.pksa.invalid');
  await A.page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name: /^อุปกรณ์/ }).click();
  await expect(A.page.getByLabel('สถานะเครื่องนี้')).toContainText('ลงทะเบียนกับบุคลากรอื่นแล้ว');
  await expect(A.page.getByRole('button', { name: /ลงทะเบียนเครื่องนี้/ })).toHaveCount(0);
  await clockIn(A.page, A.st); await denied(A.page, 'DEVICE_OWNED_BY_OTHER');
  expect(A.st.recordCalls).toHaveLength(1);
  expect(dev.events.filter((e) => e.event_type === 'ACCOUNT_SWITCH_BLOCKED').at(-1)).toMatchObject({ user_id: STAFF2, related_user_id: STAFF1, result: 'DENY' });

  // 4) กุญแจลับคัดลอกออกจากเบราว์เซอร์ไม่ได้ (non-extractable)
  const exportable = await A.page.evaluate(() => new Promise<string>((resolve) => {
    const r = indexedDB.open('pksa-device', 1);
    r.onsuccess = () => {
      const g = r.result.transaction('keys').objectStore('keys').get('device-key-v1');
      g.onsuccess = async () => { try { await crypto.subtle.exportKey('pkcs8', g.result.privateKey); resolve('EXPORTED'); } catch (e) { resolve(`BLOCKED:${(e as Error).name}`); } };
    };
  }));
  expect(exportable).toBe('BLOCKED:InvalidAccessError');

  // 5) ล้าง Cache/Local Storage/IndexedDB แล้วสลับบัญชี → กุญแจใหม่ที่ไม่ได้ลงทะเบียน → ปฏิเสธ
  await A.page.evaluate(() => new Promise((ok) => { localStorage.clear(); const r = indexedDB.deleteDatabase('pksa-device'); r.onsuccess = r.onerror = r.onblocked = () => ok(null); }));
  await A.page.reload();                                   // ล้างข้อมูลแล้วต้องเข้าสู่ระบบใหม่
  await login(A.page, 'staff2@demo.pksa.invalid');
  await clockIn(A.page, A.st); await denied(A.page, 'UNREGISTERED_DEVICE');
  expect(A.st.recordCalls).toHaveLength(1);

  // 6) โหมดไม่ระบุตัวตน / เบราว์เซอร์อื่น (= Context ใหม่) → ปฏิเสธ
  const X = await phone(browser, dev);
  await login(X.page, 'staff2@demo.pksa.invalid');
  await clockIn(X.page, X.st); await denied(X.page, 'UNREGISTERED_DEVICE');
  expect(X.st.recordCalls).toHaveLength(0);

  // 7) เปลี่ยนเครื่องโดยได้รับอนุมัติ → เครื่องใหม่ใช้ได้ เครื่องเดิมถูกยกเลิก
  await registerHere(X.page, 'เครื่องใหม่สมหญิง');
  await expect(X.page.getByText('ขอเปลี่ยนเครื่อง')).toBeVisible();
  await D.page.reload(); await approveAll(D.page, ['สมหญิง']);
  await clockIn(X.page, X.st); await expect(X.page.getByTestId('receipt-ref')).toBeVisible();
  await clockIn(B.page, B.st); await denied(B.page, 'DEVICE_REVOKED');

  // 8) อุปกรณ์สูญหาย → ระงับได้ทันที
  await X.page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name: /^อุปกรณ์/ }).click();
  X.page.once('dialog', (d) => d.accept());
  await X.page.getByRole('button', { name: /แจ้งเครื่องหาย/ }).click();
  await expect(X.page.getByText('ระงับเครื่องเดิมแล้ว')).toBeVisible();
  await clockIn(X.page, X.st); await denied(X.page, 'DEVICE_REVOKED');

  // 9) รายงานความผิดปกติสำหรับผู้อำนวยการ
  await D.page.reload();
  const report = D.page.getByRole('table', { name: 'บันทึกเหตุการณ์อุปกรณ์' });
  await expect(report).toContainText('สลับบัญชีบนเครื่องของผู้อื่น (ปฏิเสธ)');
  await expect(report).toContainText('ลงเวลาจากเครื่อง/เบราว์เซอร์ที่ไม่ได้ลงทะเบียน');
  await expect(report.getByRole('row').filter({ hasText: 'สลับบัญชี' }).first()).toContainText('สมชาย ทดสอบ'); // อ้างเจ้าของเครื่องเดิม
});

test('ผู้อำนวยการอนุมัติอุปกรณ์ของตนเองไม่ได้ · เปลี่ยนโหมดได้', async ({ browser }) => {
  const dev = newState('OFF');
  const D = await phone(browser, dev);
  await login(D.page, 'director@demo.pksa.invalid');
  await registerHere(D.page, 'โทรศัพท์ ผอ.');
  const g = D.page.getByRole('group', { name: 'คำขออุปกรณ์ของ ผู้อำนวยการ ทดสอบ' });
  await expect(g.getByRole('button', { name: 'อนุมัติ', exact: true })).toBeDisabled();
  await expect(g).toContainText('อนุมัติของตนเองไม่ได้');
  D.page.once('dialog', (d) => d.accept());
  await D.page.getByRole('button', { name: 'เฝ้าระวัง' }).click();
  await expect(D.page.getByRole('button', { name: 'เฝ้าระวัง' })).toHaveAttribute('aria-pressed', 'true');
  expect(dev.mode[ORG]).toBe('MONITOR');
});

test('โหมดเฝ้าระวัง: เครื่องไม่ได้ลงทะเบียนยังลงเวลาได้ แต่บันทึกเหตุผิดปกติ', async ({ browser }) => {
  const dev = newState('MONITOR');
  const A = await phone(browser, dev);
  await login(A.page);
  await clockIn(A.page, A.st);
  await expect(A.page.getByTestId('receipt-ref')).toBeVisible();
  expect(dev.events.map((e) => e.event_type)).toEqual(expect.arrayContaining(['NO_ACTIVE_DEVICE', 'NO_DEVICE_PASS']));
});

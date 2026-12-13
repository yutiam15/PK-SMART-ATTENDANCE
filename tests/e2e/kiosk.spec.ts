// จุดลงเวลาเครื่องกลาง — ทดสอบในเบราว์เซอร์จริง: ผู้อำนวยการตั้งแท็บเล็ตของสำนักงาน · บุคลากรตั้ง PIN · ลงเวลาด้วยรหัสบุคลากร + PIN
// Edge Function = ตรรกะจริง (makeKioskHandler) + ที่เก็บในหน่วยความจำ · การบันทึกในฐานข้อมูลทดสอบจริงใน tests/integration/kiosk.test.ts · ข้อมูลสมมติ
import { expect, test, type Browser, type Page } from '@playwright/test';
import { installMock, login, type MockState } from './mock';
import { emptyState, type MemState } from '../support/deviceAuth';

const ORG = '10000000-0000-4000-a000-000000000001';
const STAFF1 = '00000000-0000-4000-a000-000000000004';
const STAFF2 = '00000000-0000-4000-a000-000000000005';
const DIRECTOR = '00000000-0000-4000-a000-000000000002';
const OFFICE = { latitude: 14.9213, longitude: 100.3529, accuracy: 15 };
const p = (id: string, first: string, code: string) => ({ id, organization_id: ORG, status: 'ACTIVE', first_name: first, last_name: 'ทดสอบ', employee_code: code });
const newState = (mode: 'OFF' | 'MONITOR' | 'ENFORCE'): MemState => {
  const s = emptyState([p(STAFF1, 'สมชาย', 'E001'), p(STAFF2, 'สมหญิง', 'E002'), p(DIRECTOR, 'ผู้อำนวยการ', 'D001')],
    { [STAFF1]: ['EMPLOYEE'], [STAFF2]: ['EMPLOYEE'], [DIRECTOR]: ['EMPLOYEE', 'DIRECTOR'] });
  s.mode[ORG] = mode; return s;
};
async function machine(browser: Browser, device: MemState): Promise<{ page: Page; st: MockState }> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'th-TH', timezoneId: 'Asia/Bangkok', permissions: ['geolocation'], geolocation: OFFICE });
  const page = await context.newPage();
  const st = await installMock(page, { device });
  return { page, st };
}
const nav = (page: Page, name: RegExp | string) => page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name });
async function setPin(page: Page, pin: string) {
  await nav(page, /^อุปกรณ์/).click();
  await page.getByLabel('PIN ใหม่', { exact: true }).fill(pin);
  await page.getByLabel('ยืนยัน PIN ใหม่').fill(pin);
  await page.getByRole('button', { name: /ตั้ง PIN|เปลี่ยน PIN/ }).click();
}
async function punch(page: Page, code: string, pin: string, out = false) {
  await page.getByLabel('รหัสบุคลากร').fill(code);
  await page.getByLabel('PIN 6 หลัก').fill(pin);
  await page.getByRole('button', { name: out ? 'ลงเวลาออก' : 'ลงเวลาเข้า' }).click();
  await expect(page.getByLabel('PIN 6 หลัก')).toHaveValue('');   // ได้คำตอบแล้ว (หน้าล้าง PIN ทุกครั้ง) — กันผลเก่าค้างทำให้อ่านผิด
}
const result = (page: Page) => page.getByTestId('kiosk-result');

test('จุดลงเวลาเครื่องกลาง: ปิดเป็นค่าเริ่มต้น → ผอ. ตั้งแท็บเล็ต + เปิดนำร่อง → ผู้ที่เลือกตั้ง PIN และลงเวลา · ผู้อื่น/PIN ผิด/เครื่องอื่น/ระงับ ถูกปฏิเสธ', async ({ browser }) => {
  test.setTimeout(120_000);
  const dev = newState('ENFORCE');                    // บังคับใช้: ลงเวลาด้วยโทรศัพท์ต้องผ่านการผูกเครื่อง — เครื่องกลางเป็นทางเลือกที่ใช้ได้
  const tablet = await machine(browser, dev);
  const admin = await machine(browser, dev);
  const phoneA = await machine(browser, dev);
  const phoneB = await machine(browser, dev);

  // 1) หน้าเครื่องกลางบนเครื่องที่ยังไม่ได้ตั้ง (และเบราว์เซอร์อื่นทั่วไป) → ใช้ไม่ได้
  await tablet.page.goto('./#/kiosk');
  await expect(tablet.page.getByTestId('kiosk-not-registered')).toBeVisible();
  await admin.page.goto('./#/kiosk');
  await expect(admin.page.getByTestId('kiosk-not-registered')).toBeVisible();

  // 2) บุคลากรทั่วไปยังไม่เห็นการตั้ง PIN (ค่าเริ่มต้น = ปิด ไม่เปิดใช้อัตโนมัติ)
  await login(phoneA.page);
  await nav(phoneA.page, /^อุปกรณ์/).click();
  await expect(phoneA.page.getByRole('heading', { name: 'อุปกรณ์ที่ใช้ลงเวลา' }).or(phoneA.page.getByRole('heading', { name: /อุปกรณ์/ }).first())).toBeVisible();
  await expect(phoneA.page.getByLabel('PIN ใหม่', { exact: true })).toHaveCount(0);

  // 3) ผอ. ตั้งแท็บเล็ตเป็นจุดลงเวลา แล้วออกจากระบบบนแท็บเล็ตทันที → หน้าเครื่องกลางแจ้ง "ยังไม่เปิดใช้"
  await login(tablet.page, 'director@demo.pksa.invalid');
  await tablet.page.goto('./#/kiosk');
  await expect(tablet.page.getByRole('alert').filter({ hasText: 'ต้องออกจากระบบก่อน' })).toBeVisible();   // บัญชีค้าง → ไม่แสดงช่องลงเวลา
  await expect(tablet.page.getByLabel('PIN 6 หลัก')).toHaveCount(0);
  await tablet.page.goto('./#/devices');
  await tablet.page.getByLabel('ชื่อจุดลงเวลา').fill('แท็บเล็ตหน้าห้องธุรการ');
  tablet.page.once('dialog', (d) => d.accept());
  await tablet.page.getByRole('button', { name: 'ตั้งเครื่องนี้เป็นจุดลงเวลา' }).click();
  await expect(tablet.page.getByLabel('สถานะเครื่องกลาง')).toContainText('แท็บเล็ตหน้าห้องธุรการ');
  expect(dev.kiosks).toHaveLength(1);
  await tablet.page.getByRole('button', { name: 'ออกจากระบบและเปิดหน้าจุดลงเวลา' }).click();
  await expect(tablet.page.getByTestId('kiosk-disabled')).toBeVisible();

  // 4) ผอ. (จากเครื่องของตน) เปิด "ทดลองนำร่อง" เฉพาะ สมชาย
  await login(admin.page, 'director@demo.pksa.invalid');
  await nav(admin.page, /^อุปกรณ์/).click();
  const settings = admin.page.getByRole('group', { name: 'การเปิดใช้เครื่องกลาง' });
  await expect(settings).toContainText('ปิด (ยังไม่เปิดใช้)');
  await settings.getByLabel('ทดลองนำร่อง (เฉพาะผู้ที่เลือก)').check();
  await settings.getByLabel('สมชาย ทดสอบ').check();
  await settings.getByRole('button', { name: 'บันทึกการเปิดใช้' }).click();
  await expect(admin.page.getByText('เปิดทดลองนำร่อง 1 คน')).toBeVisible();
  expect(dev.kioskSettings[ORG]).toEqual({ mode: 'PILOT', pilot_user_ids: [STAFF1] });
  await tablet.page.reload();
  await expect(tablet.page.getByRole('heading', { name: 'จุดลงเวลา — แท็บเล็ตหน้าห้องธุรการ' })).toBeVisible();
  await expect(tablet.page.getByLabel('ทดลองนำร่อง')).toBeVisible();

  // 5) สมชาย (ผู้ทดลอง) ตั้ง PIN ของตนเอง (PIN เดาง่ายถูกปฏิเสธ) · สมหญิง (ไม่ได้เลือก) ไม่เห็นการตั้ง PIN
  await phoneA.page.reload();
  await setPin(phoneA.page, '123456');
  await expect(phoneA.page.getByRole('alert').filter({ hasText: 'เลขเรียง' })).toBeVisible();
  await setPin(phoneA.page, '482916');
  await expect(phoneA.page.getByText('ตั้ง PIN สำหรับเครื่องกลางแล้ว')).toBeVisible();
  expect(JSON.stringify(dev.pins)).not.toContain('482916');
  await login(phoneB.page, 'staff2@demo.pksa.invalid');
  await nav(phoneB.page, /^อุปกรณ์/).click();
  await expect(phoneB.page.getByRole('heading', { name: /อุปกรณ์/ }).first()).toBeVisible();
  await expect(phoneB.page.getByLabel('PIN ใหม่', { exact: true })).toHaveCount(0);

  // 6) ลงเวลาที่แท็บเล็ต: ถูก → บันทึก
  await expect(tablet.page.getByLabel('สถานะตำแหน่ง')).toContainText('±');
  await punch(tablet.page, 'E001', '482916');
  await expect(result(tablet.page)).toHaveAttribute('data-code', 'RECORDED');
  await expect(result(tablet.page)).toContainText('สมชาย ทดสอบ');
  expect(dev.recorded).toHaveLength(1);
  expect(dev.recorded[0]).toMatchObject({ user_id: STAFF1, event_type: 'CHECK_IN', latitude: OFFICE.latitude });
  await expect(tablet.page.getByLabel('รหัสบุคลากร')).toHaveValue('');      // ล้างข้อมูลหลังลงเวลา

  // 7) PIN ผิด / ผู้ที่ยังไม่ตั้ง PIN → ข้อความเดียวกัน ไม่บันทึก · กดซ้ำ (ลงเวลาเข้าซ้ำ) → ระบบเดิมปฏิเสธ
  await punch(tablet.page, 'E001', '000001');
  await expect(result(tablet.page)).toHaveAttribute('data-code', 'BAD_PIN');
  await punch(tablet.page, 'E002', '482916');
  await expect(result(tablet.page)).toHaveAttribute('data-code', 'BAD_PIN');
  expect(dev.recorded).toHaveLength(1);

  // 8) ลงเวลาออก
  await punch(tablet.page, 'E001', '482916', true);
  await expect(result(tablet.page)).toContainText('ลงเวลาออก');
  expect(dev.recorded.map((r) => r.event_type)).toEqual(['CHECK_IN', 'CHECK_OUT']);

  // 9) ผอ. ระงับเครื่องกลาง → แท็บเล็ตใช้ไม่ได้ทันที · รายงานแสดงเหตุการณ์
  await admin.page.reload();
  const row = admin.page.getByRole('table', { name: 'จุดลงเวลาเครื่องกลาง' }).getByRole('row').filter({ hasText: 'แท็บเล็ตหน้าห้องธุรการ' });
  admin.page.once('dialog', (d) => d.accept());
  await row.getByRole('button', { name: 'ระงับ' }).click();
  await expect(row).toContainText('ยกเลิก/ระงับแล้ว');
  await expect(admin.page.getByRole('table', { name: 'บันทึกเหตุการณ์อุปกรณ์' })).toContainText('เครื่องกลาง: PIN/รหัสบุคลากรไม่ถูกต้อง');
  await punch(tablet.page, 'E001', '482916');
  await expect(result(tablet.page)).toHaveAttribute('data-code', 'KIOSK_REVOKED');
  expect(dev.recorded).toHaveLength(2);
});

test('กุญแจเครื่องกลางดึงออกจากเบราว์เซอร์ไม่ได้ (non-extractable)', async ({ browser }) => {
  const dev = newState('OFF');
  const tablet = await machine(browser, dev);
  await login(tablet.page, 'director@demo.pksa.invalid');
  await nav(tablet.page, /^อุปกรณ์/).click();
  await tablet.page.getByLabel('ชื่อจุดลงเวลา').fill('เครื่องทดสอบกุญแจ');
  tablet.page.once('dialog', (d) => d.accept());
  await tablet.page.getByRole('button', { name: 'ตั้งเครื่องนี้เป็นจุดลงเวลา' }).click();
  await expect(tablet.page.getByLabel('สถานะเครื่องกลาง')).toBeVisible();
  const probe = await tablet.page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((ok, no) => { const r = indexedDB.open('pksa-device'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const names = [...db.objectStoreNames];
    const rec: { privateKey: CryptoKey } | undefined = await new Promise((ok) => { const tx = db.transaction(names[0]); const g = tx.objectStore(names[0]).get('kiosk-key-v1'); g.onsuccess = () => ok(g.result); g.onerror = () => ok(undefined); });
    if (!rec) return { found: false };
    const out: Record<string, unknown> = { found: true, extractable: rec.privateKey.extractable, usages: rec.privateKey.usages, type: rec.privateKey.type };
    for (const f of ['pkcs8', 'jwk'] as const) { try { await crypto.subtle.exportKey(f, rec.privateKey); out[f] = 'EXPORTED'; } catch (e) { out[f] = (e as Error).name; } }
    return out;
  });
  expect(probe).toMatchObject({ found: true, extractable: false, type: 'private', usages: ['sign'], pkcs8: 'InvalidAccessError', jwk: 'InvalidAccessError' });
});

test('PIN ผิด 5 ครั้ง → ล็อก · ผอ. ปลดล็อกได้', async ({ browser }) => {
  test.setTimeout(90_000);
  const dev = newState('OFF');
  dev.kioskSettings[ORG] = { mode: 'ALL', pilot_user_ids: [] };
  const tablet = await machine(browser, dev);
  await login(tablet.page, 'director@demo.pksa.invalid');
  await nav(tablet.page, /^อุปกรณ์/).click();
  await tablet.page.getByLabel('ชื่อจุดลงเวลา').fill('คอมพิวเตอร์ธุรการ');
  tablet.page.once('dialog', (d) => d.accept());
  await tablet.page.getByRole('button', { name: 'ตั้งเครื่องนี้เป็นจุดลงเวลา' }).click();
  await expect(tablet.page.getByLabel('สถานะเครื่องกลาง')).toBeVisible();
  await tablet.page.getByRole('button', { name: 'ออกจากระบบและเปิดหน้าจุดลงเวลา' }).click();
  const phone = await machine(browser, dev);
  await login(phone.page); await setPin(phone.page, '482916');
  await expect(phone.page.getByText('ตั้ง PIN สำหรับเครื่องกลางแล้ว')).toBeVisible();
  await tablet.page.goto('./#/kiosk');
  for (let i = 0; i < 5; i++) { await punch(tablet.page, 'E001', '000001'); await expect(result(tablet.page)).toHaveAttribute('data-code', 'BAD_PIN'); }
  await punch(tablet.page, 'E001', '482916');
  await expect(result(tablet.page)).toHaveAttribute('data-code', 'PIN_LOCKED');
  const admin = await machine(browser, dev);
  await login(admin.page, 'director@demo.pksa.invalid');
  await nav(admin.page, /^อุปกรณ์/).click();
  await admin.page.getByRole('button', { name: 'ปลดล็อก' }).click();
  await expect(admin.page.getByText('ปลดล็อก PIN แล้ว')).toBeVisible();
  await punch(tablet.page, 'E001', '482916');
  await expect(result(tablet.page)).toHaveAttribute('data-code', 'RECORDED');
});

test('หลัง Merge แต่ยังไม่ Deploy device-auth รุ่นใหม่: หน้าเดิมทำงานปกติ ไม่แสดงส่วนเครื่องกลาง (ไม่เปิดใช้อัตโนมัติ)', async ({ browser }) => {
  const dev = newState('MONITOR');
  dev.kioskSettings[ORG] = { mode: 'ALL', pilot_user_ids: [] };
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'th-TH', timezoneId: 'Asia/Bangkok', permissions: ['geolocation'], geolocation: OFFICE });
  const m = { page: await context.newPage() };
  await installMock(m.page, { device: dev, legacyDeviceAuth: true });
  await login(m.page, 'director@demo.pksa.invalid');
  await nav(m.page, /^อุปกรณ์/).click();
  await expect(m.page.getByRole('heading', { name: /อนุมัติอุปกรณ์/ })).toBeVisible();
  await expect(m.page.getByRole('heading', { name: 'จุดลงเวลาเครื่องกลาง' })).toHaveCount(0);
  await expect(m.page.getByLabel('PIN ใหม่', { exact: true })).toHaveCount(0);
  await m.page.goto('./#/kiosk');
  await expect(m.page.getByTestId('kiosk-not-registered')).toBeVisible();
  await expect(m.page.getByLabel('PIN 6 หลัก')).toHaveCount(0);
});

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
async function logout(page: Page) {
  await nav(page, 'บัญชีของฉัน').click();
  await page.getByTestId('logout').click();
  await expect(page.getByRole('button', { name: 'เข้าสู่ระบบ' })).toBeVisible();
}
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

test('จุดลงเวลาเครื่องกลาง: ผอ. ตั้งแท็บเล็ต → บุคลากรตั้ง PIN → ลงเวลาด้วยรหัส + PIN · PIN ผิด/เครื่องอื่น/ระงับ ถูกปฏิเสธ', async ({ browser }) => {
  test.setTimeout(120_000);
  const dev = newState('ENFORCE');                    // บังคับใช้: ลงเวลาด้วยโทรศัพท์ต้องผ่านการผูกเครื่อง — เครื่องกลางเป็นทางเลือกที่ใช้ได้
  const tablet = await machine(browser, dev);
  const phoneA = await machine(browser, dev);

  // 1) หน้าเครื่องกลางบนเครื่องที่ยังไม่ได้ตั้ง → แจ้งวิธีตั้ง
  await tablet.page.goto('./#/kiosk');
  await expect(tablet.page.getByTestId('kiosk-not-registered')).toBeVisible();

  // 2) ผอ. เข้าสู่ระบบบนแท็บเล็ต → ตั้งเป็นจุดลงเวลา
  await login(tablet.page, 'director@demo.pksa.invalid');
  await nav(tablet.page, /^อุปกรณ์/).click();
  await tablet.page.getByLabel('ชื่อจุดลงเวลา').fill('แท็บเล็ตหน้าห้องธุรการ');
  tablet.page.once('dialog', (d) => d.accept());
  await tablet.page.getByRole('button', { name: 'ตั้งเครื่องนี้เป็นจุดลงเวลา' }).click();
  await expect(tablet.page.getByLabel('สถานะเครื่องกลาง')).toContainText('แท็บเล็ตหน้าห้องธุรการ');
  expect(dev.kiosks).toHaveLength(1);
  // ยังเข้าสู่ระบบค้างอยู่ → หน้าเครื่องกลางเตือนให้ออกจากระบบก่อน
  await tablet.page.goto('./#/kiosk');
  await expect(tablet.page.getByRole('alert').filter({ hasText: 'ต้องออกจากระบบก่อน' })).toBeVisible();
  await tablet.page.getByRole('alert').getByRole('button', { name: 'ออกจากระบบ' }).click();
  await tablet.page.goto('./#/kiosk');
  await expect(tablet.page.getByRole('heading', { name: 'จุดลงเวลา — แท็บเล็ตหน้าห้องธุรการ' })).toBeVisible();

  // 3) บุคลากร A ตั้ง PIN ของตนเอง (PIN เดาง่ายถูกปฏิเสธ)
  await login(phoneA.page);
  await setPin(phoneA.page, '123456');
  await expect(phoneA.page.getByRole('alert').filter({ hasText: 'เลขเรียง' })).toBeVisible();
  await setPin(phoneA.page, '482916');
  await expect(phoneA.page.getByText('ตั้ง PIN สำหรับเครื่องกลางแล้ว')).toBeVisible();
  expect(JSON.stringify(dev.pins)).not.toContain('482916');

  // 4) ลงเวลาที่แท็บเล็ต: ถูก → บันทึก
  await expect(tablet.page.getByLabel('สถานะตำแหน่ง')).toContainText('±');
  await punch(tablet.page, 'E001', '482916');
  await expect(result(tablet.page)).toHaveAttribute('data-code', 'RECORDED');
  await expect(result(tablet.page)).toContainText('สมชาย ทดสอบ');
  expect(dev.recorded).toHaveLength(1);
  expect(dev.recorded[0]).toMatchObject({ user_id: STAFF1, event_type: 'CHECK_IN', latitude: OFFICE.latitude });
  await expect(tablet.page.getByLabel('รหัสบุคลากร')).toHaveValue('');      // ล้างข้อมูลหลังลงเวลา
  await expect(tablet.page.getByLabel('PIN 6 หลัก')).toHaveValue('');

  // 5) PIN ผิด / ผู้ที่ยังไม่ตั้ง PIN → ข้อความเดียวกัน ไม่บันทึก
  await punch(tablet.page, 'E001', '000001');
  await expect(result(tablet.page)).toHaveAttribute('data-code', 'BAD_PIN');
  await punch(tablet.page, 'E002', '482916');
  await expect(result(tablet.page)).toHaveAttribute('data-code', 'BAD_PIN');
  expect(dev.recorded).toHaveLength(1);

  // 6) เบราว์เซอร์อื่น (ไม่ใช่แท็บเล็ตที่ตั้งไว้) เปิดหน้าเครื่องกลาง → ใช้ไม่ได้
  const other = await machine(browser, dev);
  await other.page.goto('./#/kiosk');
  await expect(other.page.getByTestId('kiosk-not-registered')).toBeVisible();

  // 7) ลงเวลาออก
  await punch(tablet.page, 'E001', '482916', true);
  await expect(result(tablet.page)).toContainText('ลงเวลาออก');
  expect(dev.recorded.map((r) => r.event_type)).toEqual(['CHECK_IN', 'CHECK_OUT']);

  // 8) ผอ. ระงับเครื่องกลาง (จากเครื่องอื่น) → แท็บเล็ตใช้ไม่ได้ทันที · รายงานแสดงเหตุการณ์
  await login(other.page, 'director@demo.pksa.invalid');
  await nav(other.page, /^อุปกรณ์/).click();
  const row = other.page.getByRole('table', { name: 'จุดลงเวลาเครื่องกลาง' }).getByRole('row').filter({ hasText: 'แท็บเล็ตหน้าห้องธุรการ' });
  other.page.once('dialog', (d) => d.accept());
  await row.getByRole('button', { name: 'ระงับ' }).click();
  await expect(row).toContainText('ยกเลิก/ระงับแล้ว');
  await expect(other.page.getByRole('table', { name: 'บันทึกเหตุการณ์อุปกรณ์' })).toContainText('เครื่องกลาง: PIN/รหัสบุคลากรไม่ถูกต้อง');
  await punch(tablet.page, 'E001', '482916');
  await expect(result(tablet.page)).toHaveAttribute('data-code', 'KIOSK_REVOKED');
  expect(dev.recorded).toHaveLength(2);
});

test('PIN ผิด 5 ครั้ง → ล็อก · ผอ. ปลดล็อกได้', async ({ browser }) => {
  test.setTimeout(90_000);
  const dev = newState('OFF');
  const tablet = await machine(browser, dev);
  await login(tablet.page, 'director@demo.pksa.invalid');
  await nav(tablet.page, /^อุปกรณ์/).click();
  await tablet.page.getByLabel('ชื่อจุดลงเวลา').fill('คอมพิวเตอร์ธุรการ');
  tablet.page.once('dialog', (d) => d.accept());
  await tablet.page.getByRole('button', { name: 'ตั้งเครื่องนี้เป็นจุดลงเวลา' }).click();
  await expect(tablet.page.getByLabel('สถานะเครื่องกลาง')).toBeVisible();
  await logout(tablet.page);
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

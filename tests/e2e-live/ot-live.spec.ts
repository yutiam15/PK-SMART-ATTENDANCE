// E2E ผ่านหน้าเว็บกับ Supabase โครงการทดสอบจริง (คำสั่งตรวจรับเพิ่มเติม PR #25 ข้อ 4)
// บัญชีสาธิต @demo.pksa.invalid (ข้อมูลสมมติ) · รหัสผ่านสุ่มใน CI ทุกครั้ง · ภาพหน้าจอเก็บเป็นหลักฐานใน evidence/
import { expect, test, type Browser, type Page } from '@playwright/test';

const PW = process.env.DEMO_PASSWORD!;
const RUN = process.env.GITHUB_RUN_ID ?? `local-${Date.now()}`;
const TITLE = `ตรวจรับ E2E ${RUN} (ทดสอบ)`;
const OFFICE = { latitude: 14.9213, longitude: 100.3529, accuracy: 15 };
const shot = (page: Page, name: string) => page.screenshot({ path: `evidence/screens/${name}.png`, fullPage: true });

// เวลาไทย (Asia/Bangkok) สำหรับกรอกฟอร์ม
const bkk = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

async function login(browser: Browser, who: string, geo = false) {
  const ctx = await browser.newContext(geo ? { geolocation: OFFICE, permissions: ['geolocation'] } : {});
  const page = await ctx.newPage();
  await page.goto('./');
  await page.getByLabel('อีเมล').fill(`${who}@demo.pksa.invalid`);
  await page.getByLabel('รหัสผ่าน').fill(PW);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
  await expect(page.getByRole('link', { name: 'ใบลา' })).toBeVisible();
  await page.goto('./#/privacy');
  const ack = page.getByTestId('ack-privacy');
  if (await ack.isVisible({ timeout: 5_000 }).catch(() => false)) { await ack.click(); await expect(ack).toHaveCount(0); }
  return page;
}
const openOt = async (page: Page) => {
  await page.goto('./#/');
  await page.getByRole('link', { name: 'ปฏิบัติงานนอกเวลา (OT)' }).click();
  await expect(page.getByTestId('ot-state')).toBeVisible();
};

test.describe.serial('OT บนโครงการทดสอบ (หน้าเว็บจริง)', () => {
  test('1. ผอ. เปิดใช้ระบบ OT และสร้างคำสั่ง (ช่วงเวลาปัจจุบัน) ให้ สมชาย', async ({ browser }) => {
    const page = await login(browser, 'director');
    await openOt(page);
    await page.getByRole('tab', { name: 'ตั้งค่า OT' }).click();
    await page.getByLabel('เปิดใช้การลงเวลา OT').check();
    await page.getByLabel(/วันสิ้นสุดการเปิดใช้/).fill('');
    await page.getByRole('button', { name: 'บันทึกการตั้งค่า' }).click();
    await expect(page.getByText('บันทึกการตั้งค่า OT แล้ว')).toBeVisible();

    const s = bkk(new Date(Date.now() - 5 * 60_000)); const e = bkk(new Date(Date.now() + 55 * 60_000));
    await page.getByRole('tab', { name: 'คำสั่ง OT' }).click();
    await page.getByLabel('เรื่อง / งานที่มอบหมาย').fill(TITLE);
    await page.getByLabel('เลขที่คำสั่ง/หนังสืออนุมัติ').fill(`ทดสอบ ${RUN}`);
    await page.getByLabel('วันที่').fill(s.date);
    await page.getByLabel('เริ่ม', { exact: true }).fill(s.time);
    await page.getByLabel('สิ้นสุด', { exact: true }).fill(e.time);
    await page.getByLabel(/สมชาย ทดสอบ/).check();
    await page.getByRole('button', { name: 'บันทึกคำสั่ง OT' }).click();
    await expect(page.getByText(/สร้างคำสั่ง OT แล้ว: 1 ช่วงเวลา · 1 คน/)).toBeVisible();
    await shot(page, '1-director-order');
    await page.context().close();
  });

  test('2. บุคลากรที่ไม่มีรายชื่อ (สมหญิง) ไม่เห็นช่วงเวลาของคำสั่งนี้', async ({ browser }) => {
    const page = await login(browser, 'staff2', true);
    await openOt(page);
    await expect(page.locator('[data-testid^="ot-slot-"]', { hasText: TITLE })).toHaveCount(0);
    await shot(page, '2-staff2-no-slot');
    await page.context().close();
  });

  test('3. สมชาย เริ่ม → สิ้นสุด (ต้องระบุรายละเอียดงาน) · เวลาเซิร์ฟเวอร์ · พิกัดสำนักงาน', async ({ browser }) => {
    const page = await login(browser, 'staff1', true);
    await openOt(page);
    const card = page.locator('[data-testid^="ot-slot-"]', { hasText: TITLE });
    await expect(card).toHaveCount(1);
    await card.getByRole('button', { name: 'เริ่มปฏิบัติงาน OT' }).click();
    await expect(page.getByText('บันทึกเวลาเริ่มปฏิบัติงาน OT แล้ว (เวลาเซิร์ฟเวอร์)')).toBeVisible();
    await card.getByRole('button', { name: 'สิ้นสุดการปฏิบัติงาน OT' }).click();
    await expect(page.getByText('กรุณาระบุรายละเอียดงานที่ปฏิบัติ')).toBeVisible();
    await card.getByLabel('รายละเอียดงานที่ปฏิบัติ').fill('ตรวจทานร่างรายงานผลการตรวจสอบ (ทดสอบ)');
    await card.getByRole('button', { name: 'สิ้นสุดการปฏิบัติงาน OT' }).click();
    await expect(page.getByText('บันทึกเวลาสิ้นสุดแล้ว — รอผู้มีอำนาจรับรอง')).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: TITLE })).toContainText('สำนักงาน');
    await shot(page, '3-staff1-start-end');
    await page.context().close();
  });

  test('4. ผอ. รับรอง (ไม่รับรองโดยไม่มีเหตุผลถูกปฏิเสธ) · รายงานรายเดือน + Excel', async ({ browser }) => {
    const page = await login(browser, 'director');
    await openOt(page);
    await page.getByRole('tab', { name: 'รับรองรายการ' }).click();
    const row = page.getByRole('row').filter({ hasText: TITLE });
    await expect(row).toContainText('สมชาย ทดสอบ');
    await row.getByRole('button', { name: 'ไม่รับรอง' }).click();
    await expect(page.getByText('กรุณาระบุเหตุผลที่ไม่รับรอง')).toBeVisible();
    await row.getByRole('button', { name: 'รับรอง', exact: true }).click();
    await expect(page.getByText('รับรองรายการของ สมชาย ทดสอบ แล้ว')).toBeVisible();
    await shot(page, '4-director-certify');

    await page.getByRole('tab', { name: 'รายงาน OT' }).click();
    await page.getByLabel('ประเภทรายงาน').selectOption('MONTH');
    await page.getByRole('button', { name: 'แสดงรายงาน' }).click();
    await expect(page.getByTestId('ot-report')).toContainText('สมชาย ทดสอบ');
    await expect(page.getByTestId('ot-report')).not.toContainText('บาท');
    const dl = page.waitForEvent('download');
    await page.getByTestId('ot-export-xlsx').click();
    expect((await dl).suggestedFilename()).toMatch(/^PKSA-OT-MONTH-.*\.xlsx$/);
    await shot(page, '5-director-report');
    await page.context().close();
  });

  test('5. สมชาย เห็นสถานะ "รับรองแล้ว" ในประวัติของตนเอง', async ({ browser }) => {
    const page = await login(browser, 'staff1', true);
    await openOt(page);
    await expect(page.getByRole('row').filter({ hasText: TITLE })).toContainText('รับรองแล้ว');
    await shot(page, '6-staff1-history');
    await page.context().close();
  });
});

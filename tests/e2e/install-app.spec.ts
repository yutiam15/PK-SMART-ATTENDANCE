import { devices, expect, test } from '@playwright/test';
import { installMock, login } from './mock';

test('หน้า “บัญชีของฉัน” มีวิธีติดตั้งเป็นแอปครบทุกอุปกรณ์', async ({ page }) => {
  await installMock(page);
  await login(page, 'admin@demo.pksa.invalid');
  await page.getByRole('link', { name: 'บัญชีของฉัน' }).click();
  await expect(page.getByRole('heading', { name: 'ติดตั้งเป็นแอป' })).toBeVisible();
  for (const t of ['iPhone / iPad', 'มือถือ/แท็บเล็ต Android', 'โน้ตบุ๊ก/คอมพิวเตอร์']) await expect(page.getByText(t, { exact: false }).first()).toBeVisible();
});

test.describe('iPhone (Safari ไม่มีปุ่มติดตั้งอัตโนมัติ)', () => {
  test.use({ userAgent: devices['iPhone 15'].userAgent });
  test('แสดงแถบแนะนำ → วิธีติดตั้ง → ไว้ทีหลังแล้วซ่อน', async ({ page }) => {
    await installMock(page);
    await login(page, 'admin@demo.pksa.invalid');
    await page.getByRole('button', { name: 'วิธีติดตั้ง' }).click();
    await expect(page.getByText('เพิ่มไปยังหน้าจอโฮม').first()).toBeVisible();
    await page.getByRole('button', { name: 'ไว้ทีหลัง' }).click();
    await expect(page.getByRole('button', { name: 'วิธีติดตั้ง' })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('button', { name: 'ไว้ทีหลัง' })).toHaveCount(0);
  });
});

test.describe('เปิดจากในแอป LINE (Android)', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 Line/14.20.0' });
  test('แจ้งให้เปิดใน Chrome พร้อมลิงก์ openExternalBrowser และวิธีติดตั้ง Android', async ({ page }) => {
    await installMock(page);
    await login(page, 'admin@demo.pksa.invalid');
    await expect(page.getByText(/ติดตั้งเป็นแอปจากในแอป LINE ไม่ได้/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'เปิดใน Chrome' })).toHaveAttribute('href', /openExternalBrowser=1/);
    await page.getByRole('button', { name: 'วิธีติดตั้ง' }).click();
    await expect(page.getByText(/เพิ่มลงในหน้าจอหลัก/).first()).toBeVisible();
  });
});

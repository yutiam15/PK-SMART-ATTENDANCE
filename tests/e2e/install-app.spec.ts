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

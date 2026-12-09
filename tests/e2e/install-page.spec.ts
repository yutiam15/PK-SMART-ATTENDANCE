import { expect, test } from '@playwright/test';

test('หน้าติดตั้ง install.html: โลโก้ ปุ่มเปิดแอป และวิธีติดตั้งครบ 3 อุปกรณ์ ไม่มีสคริปต์', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('install.html');
  await expect(page.getByRole('img', { name: 'โลโก้ PK Smart Attendance' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'เปิดแอปและติดตั้ง' })).toHaveAttribute('href', './');
  for (const t of ['iPhone / iPad', 'Android', 'โน้ตบุ๊ก / คอมพิวเตอร์']) await expect(page.getByRole('heading', { name: new RegExp(t) })).toBeVisible();
  expect(await page.locator('script').count()).toBe(0);
  expect(await page.evaluate(() => (document.querySelector('img') as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

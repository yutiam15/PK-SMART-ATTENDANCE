import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

test.describe('โลโก้ PK Smart Attendance', () => {
  test('มุมบนขวาเป็นโลโก้โปรแกรม (ไม่ใช่ตรา สตง.) · หน้าเข้าสู่ระบบและไอคอนแอปใช้โลโก้เดียวกัน', async ({ page, request }) => {
    await installMock(page);
    await page.goto('./');
    await expect(page.locator('img[src$="icons/pk-smart-logo.webp"]').first()).toBeVisible();
    await login(page);
    const emblem = page.getByTestId('header-emblem').locator('img');
    await expect(emblem).toBeVisible();
    await expect(emblem).toHaveAttribute('src', /icons\/pk-smart-logo\.webp$/);
    await expect(emblem).toHaveAttribute('alt', 'โลโก้ PK Smart Attendance');
    await expect(emblem).toHaveJSProperty('complete', true);
    expect(await emblem.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('img[src*="sao-emblem"]')).toHaveCount(0);
    await expect(page.locator('header .logo')).toHaveCount(0);
    for (const p of ['icons/pk-smart-logo.webp', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'favicon.png']) {
      expect((await request.get(p)).status(), p).toBe(200);
    }
  });
});

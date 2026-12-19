import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

test.describe('โลโก้ PK Smart Attendance', () => {
  test('โลโก้อยู่มุมบนซ้าย (มุมขวาไม่มีตรา) · หน้าเปิดโปรแกรม หน้าเข้าสู่ระบบ และไอคอนแอปใช้โลโก้ใหม่', async ({ page, request }) => {
    // หน้าเปิดโปรแกรม (ก่อน JavaScript โหลด) มีโลโก้ใหม่
    const html = await (await request.get('./')).text();
    expect(html).toContain('icons/pk-smart-logo.webp');
    expect(html).toContain('href="icons/pk-apple-touch-180.png"');
    expect(html).toContain('href="pk-favicon.png"');
    const manifest = await (await request.get('manifest.webmanifest')).json();
    expect(manifest.icons.map((i: { src: string }) => i.src)).toEqual(['icons/pk-icon-192.png', 'icons/pk-icon-512.png', 'icons/pk-maskable-512.png']);
    // ไม่บังคับการหมุนจอ ("any" ทำให้แอปที่ติดตั้งหมุนตามเซนเซอร์แม้ผู้ใช้ล็อกแนวตั้งไว้) → ให้เป็นไปตามการตั้งค่าหมุนจอของโทรศัพท์
    expect(manifest.orientation).toBeUndefined();

    await installMock(page);
    await page.goto('./');
    await expect(page.locator('img[src$="icons/pk-smart-logo.webp"]').first()).toBeVisible();
    await login(page);
    const logo = page.getByTestId('header-logo');
    await expect(logo).toBeVisible();
    await expect(logo).toHaveAttribute('src', /icons\/pk-smart-logo\.webp$/);
    await expect(logo).toHaveAttribute('alt', 'โลโก้ PK Smart Attendance');
    expect(await logo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    const lb = (await logo.boundingBox())!;
    const hb = (await page.locator('header.header').boundingBox())!;
    expect(lb.x - hb.x).toBeLessThan(hb.width / 4);
    await expect(page.getByTestId('header-emblem')).toHaveCount(0);
    await expect(page.locator('header')).not.toContainText('สตง.');
    for (const p of ['icons/pk-smart-logo.webp', 'icons/pk-icon-192.png', 'icons/pk-icon-512.png', 'icons/pk-maskable-512.png', 'icons/pk-apple-touch-180.png', 'pk-favicon.png']) {
      expect((await request.get(p)).status(), p).toBe(200);
    }
  });
});

import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

test.describe('คู่มือการใช้งาน', () => {
  test('เปิดคู่มือได้จากหน้าเข้าสู่ระบบ เมนู และท้ายหน้า · มีหัวข้อหลักครบ · กลับไปโปรแกรมได้', async ({ page }) => {
    await installMock(page);
    await page.goto('./');
    await expect(page.getByTestId('login-manual')).toHaveAttribute('href', /manual\.html$/);
    await login(page);
    await expect(page.getByTestId('footer-manual')).toHaveAttribute('href', /manual\.html$/);
    await page.getByTestId('nav-manual').click();
    await expect(page).toHaveURL(/manual\.html$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('คู่มือการใช้งาน PK Smart Attendance');
    for (const id of ['start', 'install', 'menu', 'checkin', 'worktype', 'audit', 'gps', 'correction', 'leave', 'history', 'device', 'account', 'status', 'director', 'hr', 'admin', 'faq']) {
      await expect(page.locator(`section#${id} h2`)).toBeVisible();
      await expect(page.locator(`nav a[href="#${id}"]`)).toHaveCount(1);
    }
    expect(await page.locator('header img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('body')).not.toContainText(/[๐-๙]/);
    await page.getByRole('link', { name: '← กลับไปที่โปรแกรม' }).click();
    await expect(page.getByRole('heading', { name: /สวัสดี/ })).toBeVisible();
  });
});

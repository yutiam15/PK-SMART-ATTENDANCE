// สร้างภาพหน้าจอเป็นหลักฐานประกอบ TEST_REPORT (ข้อมูลสมมติจาก mock) — รันด้วย SCREENSHOTS=1
import { test } from '@playwright/test';
import { installMock, login } from './mock';

test.skip(!process.env.SCREENSHOTS, 'ตั้ง SCREENSHOTS=1 เพื่อสร้างภาพหน้าจอ');

test('screens', async ({ page, context }, info) => {
  const tag = info.project.name;
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 14.9213, longitude: 100.3529, accuracy: 12 });
  await installMock(page);
  await page.goto('./');
  await page.getByLabel('อีเมล').waitFor();
  await page.screenshot({ path: `docs/screenshots/${tag}-01-login.png`, fullPage: true });
  await login(page);
  await page.getByTestId('btn-check-in').waitFor();
  await page.screenshot({ path: `docs/screenshots/${tag}-02-home.png`, fullPage: true });
  await page.getByTestId('btn-check-in').click();
  await page.getByTestId('receipt').waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `docs/screenshots/${tag}-03-receipt.png`, fullPage: true });
  await page.getByRole('link', { name: 'คำขอแก้ไข' }).click();
  await page.getByRole('heading', { name: /ยื่นคำขอแก้ไข/ }).waitFor();
  await page.screenshot({ path: `docs/screenshots/${tag}-04-corrections.png`, fullPage: true });
});

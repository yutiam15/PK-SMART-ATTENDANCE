import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

// ข้อมูลจำลองทั้งหมด
test('Dashboard: กด "แผนที่" แล้วแผนที่ลอยกลางจอทันที (มองเห็นโดยไม่ต้องเลื่อน) · ปิดได้ · เปิดไม่ได้มีข้อความแจ้ง', async ({ page }) => {
  await installMock(page);
  await login(page, 'director@demo.pksa.invalid');
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await page.getByRole('row').filter({ hasText: 'สมชาย' }).getByRole('button', { name: 'แผนที่' }).click();
  const dlg = page.getByRole('dialog', { name: 'สมชาย สาธิต · ลงเวลาเข้า' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('region', { name: 'แผนที่ตำแหน่งลงเวลา' })).toBeInViewport();
  await expect(dlg).toContainText('ห่างสำนักงาน 12 ม.');
  await expect(dlg).toContainText('PKSA-20261207-000001');
  await dlg.getByRole('button', { name: 'ปิด' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('row').filter({ hasText: 'มานะ' }).getByRole('button', { name: 'แผนที่' }).click();
  const err = page.getByRole('dialog').getByRole('alert');
  await expect(err).toHaveText('ไม่พบรายการนี้ หรือท่านไม่มีสิทธิ์ดูตำแหน่งของรายการนี้');
  await expect(err).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

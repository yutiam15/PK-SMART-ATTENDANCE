import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

// ข้อมูลจำลองทั้งหมด (ไม่ใช่บุคลากรจริง)
const T = '\t';
const table = [
  'รายชื่อข้าราชการและลูกจ้าง',
  ['ลำดับ', 'รหัส', 'ชื่อ', 'นามสกุล', 'ตำแหน่ง', 'เบอร์โทร', 'E-mail', 'หมายเหตุ'].join(T),
  ['1', '20001', 'นายสมมุติ', 'หนึ่ง', 'นตง.', '0800000000', 'one@example.invalid', ''].join(T),
  ['2', 'ส 101', 'นางสาวลูกจ้าง', 'สอง', 'พสต.3', '', 'two@example.invalid', ''].join(T),
  ['3', '', 'นายไม่มี', 'อีเมล', 'พขร.', '', '', ''].join(T),
].join('\n');

test.describe('เชิญหลายคนพร้อมกัน', () => {
  test('วางตารางจาก Excel → ตรวจ → เชิญเฉพาะแถวที่พร้อม ไม่ส่งเบอร์โทร', async ({ page }) => {
    const st = await installMock(page);
    await login(page, 'admin@demo.pksa.invalid');
    await page.getByRole('link', { name: 'ตั้งค่าระบบ' }).click();
    await page.getByPlaceholder('วางตารางจาก Excel ที่นี่').fill(table);
    await page.getByRole('button', { name: 'ตรวจรายการ', exact: true }).click();
    await expect(page.getByText('แปลงรหัส "ส 101" เป็น "S101"')).toBeVisible();
    await expect(page.getByText('ข้าม: ไม่มีอีเมล · ไม่มีรหัส')).toBeVisible();
    await page.getByRole('button', { name: 'เชิญ 2 คนที่พร้อม' }).click();
    await expect(page.getByText('ส่งคำเชิญถึง two@example.invalid แล้ว')).toBeVisible({ timeout: 10_000 });
    expect(st.inviteCalls.map((b) => [b.email, b.employee_code, b.first_name, b.last_name, b.roles])).toEqual([
      ['one@example.invalid', '20001', 'สมมุติ', 'หนึ่ง', ['EMPLOYEE']],
      ['two@example.invalid', 'S101', 'ลูกจ้าง', 'สอง', ['EMPLOYEE']],
    ]);
    expect(JSON.stringify(st.inviteCalls)).not.toContain('0800000000');
  });

  test('ระบบอีเมลจำกัดจำนวน → หยุด และกดใหม่ส่งเฉพาะคนที่ยังไม่สำเร็จ', async ({ page }) => {
    const st = await installMock(page);
    await login(page, 'admin@demo.pksa.invalid');
    await page.getByRole('link', { name: 'ตั้งค่าระบบ' }).click();
    await page.getByPlaceholder('วางตารางจาก Excel ที่นี่').fill([
      ['1', '30001', 'นายก', 'ก', '', '', 'ok@example.invalid'].join(T),
      ['2', '30002', 'นายข', 'ข', '', '', 'limit@example.invalid'].join(T),
      ['3', '30003', 'นายค', 'ค', '', '', 'later@example.invalid'].join(T),
    ].join('\n'));
    await page.getByRole('button', { name: 'ตรวจรายการ', exact: true }).click();
    await page.getByRole('button', { name: 'เชิญ 3 คนที่พร้อม' }).click();
    await expect(page.getByText(/จำกัดจำนวนการส่งต่อชั่วโมง/)).toBeVisible({ timeout: 10_000 });
    expect(st.inviteCalls.map((b) => b.email)).toEqual(['ok@example.invalid', 'limit@example.invalid']);
    await expect(page.getByRole('button', { name: 'เชิญ 2 คนที่พร้อม' })).toBeEnabled();
  });
});

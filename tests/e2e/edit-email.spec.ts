import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

// ข้อมูลจำลองทั้งหมด (ไม่ใช่บุคลากรจริง)
const staff = () => [
  { id: '00000000-0000-4000-a000-0000000000a1', employee_code: '20001', first_name: 'สมมุติ', last_name: 'หนึ่ง', email: 'one@agency.invalid', status: 'ACTIVE' },
  { id: '00000000-0000-4000-a000-0000000000a2', employee_code: 'S101', first_name: 'ลูกจ้าง', last_name: 'สอง', email: 'two@agency.invalid', status: 'ACTIVE' },
];

test('แก้อีเมลหลายคนจาก Excel: จับคู่รหัส (รวม ส 101) → ส่งเฉพาะแถวที่พร้อม → อีเมลซ้ำแสดงสาเหตุ', async ({ page }) => {
  const st = await installMock(page, { profiles: staff() });
  await login(page, 'admin@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ตั้งค่าระบบ' }).click();
  await page.getByPlaceholder('วางตาราง รหัส + อีเมลใหม่ ที่นี่').fill([
    'รหัส\tชื่อ\tอีเมลใหม่', '20001\tสมมุติ หนึ่ง\tone.new@example.invalid', 'ส 101\tลูกจ้าง สอง\ttaken@example.invalid', '99999\tไม่มี\tx@example.invalid',
  ].join('\n'));
  await page.getByRole('button', { name: 'ตรวจรายการอีเมล' }).click();
  await expect(page.getByText('ข้าม: ไม่พบรหัสนี้ในระบบ')).toBeVisible();
  await page.getByRole('button', { name: 'แก้อีเมลและส่งลิงก์ 2 คน' }).click();
  await expect(page.getByText('อีเมลนี้มีบัญชีอื่นใช้อยู่แล้ว').first()).toBeVisible({ timeout: 10_000 });
  const calls = st.inviteCalls.filter((b) => b.action === 'update_email').map((b) => [b.user_id.slice(-2), b.email]);
  expect(calls).toEqual([['a1', 'one.new@example.invalid'], ['a2', 'taken@example.invalid']]);
  expect(st.inviteCalls.every((b) => String(b.redirect_to).endsWith('#/set-password'))).toBe(true);
});

test('แก้อีเมลรายคน และส่งลิงก์ตั้งรหัสผ่านซ้ำ จากตารางบุคลากร', async ({ page }) => {
  const st = await installMock(page, { profiles: staff() });
  await login(page, 'admin@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ตั้งค่าระบบ' }).click();
  page.once('dialog', (d) => d.accept('two.new@example.invalid'));
  await page.getByRole('button', { name: 'แก้อีเมล' }).nth(1).click();
  await expect(page.getByRole('status').filter({ hasText: 'แก้อีเมลเป็น two.new@example.invalid' }).first()).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'ส่งลิงก์ตั้งรหัสผ่าน' }).first().click();
  // ข้อความของขั้น "แก้อีเมล" มีคำว่า "ส่งลิงก์ตั้งรหัสผ่านแล้ว" อยู่ก่อน — รอจนคำขอ send_reset ถูกส่งจริง ไม่ใช่แค่ข้อความเดิมบนจอ
  await expect.poll(() => st.inviteCalls.map((b) => b.action)).toEqual(['update_email', 'send_reset']);
  await expect(page.getByRole('status').filter({ hasText: /^ส่งลิงก์ตั้งรหัสผ่านแล้ว/ }).first()).toBeVisible();
});

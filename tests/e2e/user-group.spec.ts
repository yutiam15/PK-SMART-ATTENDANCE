import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

// ข้อมูลจำลองทั้งหมด (ไม่ใช่บุคลากรจริง)
const staff = () => [
  { id: '00000000-0000-4000-a000-0000000000b1', employee_code: '30001', first_name: 'ใหม่', last_name: 'ยังไม่มีกลุ่ม', position: 'นักวิชาการ (สมมติ)', email: 'new@agency.invalid', status: 'ACTIVE', work_group_id: null },
  { id: '00000000-0000-4000-a000-0000000000b2', employee_code: '30002', first_name: 'เดิม', last_name: 'มีกลุ่ม', position: null, email: 'old@agency.invalid', status: 'ACTIVE', work_group_id: 'g1' },
];
const groups = [
  { id: 'g1', name: 'กลุ่มตรวจสอบที่ 1 (สมมติ)', is_active: true },
  { id: 'g2', name: 'กลุ่มบริหารงานทั่วไป (สมมติ)', is_active: true },
  { id: 'g-off', name: 'กลุ่มที่ปิดแล้ว (สมมติ)', is_active: false },
];

test('ผู้ดูแลระบบกำหนดกลุ่มให้บุคลากรที่ยังไม่มีกลุ่มจากดรอปดาวน์ · คงชื่อและตำแหน่งเดิม · ยกเลิกกลุ่มได้', async ({ page }) => {
  const st = await installMock(page, { profiles: staff(), groups });
  await login(page, 'admin@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ตั้งค่าระบบ' }).click();
  const sel = page.getByLabel('กลุ่มของ ใหม่ ยังไม่มีกลุ่ม');
  await expect(sel).toHaveValue('');
  await expect(sel.locator('option')).toHaveText(['— ยังไม่กำหนดกลุ่ม —', 'กลุ่มตรวจสอบที่ 1 (สมมติ)', 'กลุ่มบริหารงานทั่วไป (สมมติ)']);  // ไม่แสดงกลุ่มที่ปิดแล้ว
  await sel.selectOption('g2');
  await expect(page.getByText('กำหนดกลุ่ม “กลุ่มบริหารงานทั่วไป (สมมติ)” แล้ว')).toBeVisible();
  await expect(sel).toHaveValue('g2');
  await page.getByLabel('กลุ่มของ เดิม มีกลุ่ม').selectOption('');
  await expect(page.getByText('ยกเลิกกลุ่มแล้ว')).toBeVisible();
  expect(st.profileCalls).toEqual([
    { p_user: '00000000-0000-4000-a000-0000000000b1', p_first_name: 'ใหม่', p_last_name: 'ยังไม่มีกลุ่ม', p_position: 'นักวิชาการ (สมมติ)', p_work_group_id: 'g2' },
    { p_user: '00000000-0000-4000-a000-0000000000b2', p_first_name: 'เดิม', p_last_name: 'มีกลุ่ม', p_position: null, p_work_group_id: null },
  ]);
});

import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

// คำสั่ง 042/2569 · ข้อมูลจำลองทั้งหมด (ไม่ใช่บุคลากรหรือพิกัดจริง)
const people = () => [
  { id: '00000000-0000-4000-a000-000000000002', employee_code: 'DIR001', first_name: 'ผู้อำนวยการ', last_name: 'สาธิต', position: null, email: 'director@demo.pksa.invalid', status: 'ACTIVE' },
  { id: '00000000-0000-4000-a000-0000000000c1', employee_code: 'T-01', first_name: 'ทดลอง', last_name: 'เพิ่มผิด', position: null, email: 't1@agency.invalid', status: 'ACTIVE' },
  { id: '00000000-0000-4000-a000-0000000000c2', employee_code: 'T-02', first_name: 'ทดลอง', last_name: 'มีประวัติ', position: null, email: 't2@agency.invalid', status: 'ACTIVE', has_history: true },
  { id: '00000000-0000-4000-a000-0000000000c3', employee_code: 'T-03', first_name: 'เคย', last_name: 'นำออกแล้ว', position: null, email: 't3@agency.invalid', status: 'DISABLED', removed_at: '2026-12-01T00:00:00Z' },
];
const office = (id: string, code: string, lat: number, lng: number, extra: Record<string, unknown> = {}) => ({
  id, office_code: code, name: `สำนักงานสาธิต ${code}`, latitude: lat, longitude: lng, radius_m: 150, boundary: null,
  version: 1, effective_from: '2026-01-01', effective_to: null, is_confirmed: true, ...extra,
});

test('ผอ.ลบรายชื่อ: ไม่มีประวัติ → ลบถาวร · มีประวัติ → นำออก · ต้องระบุเหตุผล · รายชื่อที่นำออกแล้วไม่แสดง', async ({ page }) => {
  const st = await installMock(page, { profiles: people() });
  await login(page, 'director@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ตั้งค่าระบบ' }).click();
  const card = page.getByTestId('director-people');
  await expect(card).toBeVisible();
  await expect(card.getByText('นำออกแล้ว')).toHaveCount(0);                 // removed_at ไม่แสดง
  await expect(page.getByTestId('remove-person-DIR001')).toHaveCount(0);    // ลบตนเองไม่ได้ (ไม่มีปุ่ม)

  // เหตุผลสั้นเกินไป → ไม่ส่งคำขอ
  let reason = 'ซ้ำ';
  const seen: string[] = [];
  page.on('dialog', (d) => { seen.push(d.type()); void d.accept(d.type() === 'prompt' ? reason : undefined); });
  await page.getByTestId('remove-person-T-01').click();
  await expect.poll(() => seen).toEqual(['prompt', 'alert']);
  expect(st.removals).toHaveLength(0);

  reason = 'เพิ่มรายชื่อผิด (ทดสอบ)';
  await page.getByTestId('remove-person-T-01').click();
  await expect(page.getByText('ลบรายชื่อ ทดลอง เพิ่มผิด ออกจากระบบแล้ว')).toBeVisible();
  await expect(page.getByTestId('remove-person-T-01')).toHaveCount(0);

  await page.getByTestId('remove-person-T-02').click();
  await expect(page.getByText(/นำ ทดลอง มีประวัติ ออกจากรายชื่อแล้ว \(มีประวัติในระบบ/)).toBeVisible();
  await expect(page.getByTestId('remove-person-T-02')).toHaveCount(0);

  expect(st.removals).toEqual([
    { organization_id: expect.any(String), target_kind: 'PERSON', target_id: '00000000-0000-4000-a000-0000000000c1', reason: 'เพิ่มรายชื่อผิด (ทดสอบ)' },
    { organization_id: expect.any(String), target_kind: 'PERSON', target_id: '00000000-0000-4000-a000-0000000000c2', reason: 'เพิ่มรายชื่อผิด (ทดสอบ)' },
  ]);
});

test('ผอ.ลบพิกัดสำนักงานที่ซ้ำ ให้เหลือ 1 รายการ · รายการสุดท้ายลบไม่ได้ · ผู้ดูแลระบบไม่เห็นปุ่มลบ', async ({ page }) => {
  const st = await installMock(page, { profiles: people(), offices: [
    office('o1', 'HQ', 14.95, 100.4, { has_history: true }), office('o2', 'HQ2', 14.951, 100.401), office('o0', 'OLD', 14.9, 100.3, { removed_at: '2026-12-01T00:00:00Z' }),
  ] });
  await login(page, 'director@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ตั้งค่าระบบ' }).click();
  await expect(page.getByTestId('remove-office-OLD-v1')).toHaveCount(0);    // ที่นำออกแล้วไม่แสดง
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'พิกัดซ้ำ บันทึกผิด' : undefined));
  await page.getByTestId('remove-office-HQ2-v1').click();
  await expect(page.getByText('ลบพิกัด HQ2 v1 แล้ว')).toBeVisible();
  await expect(page.getByTestId('remove-office-HQ2-v1')).toHaveCount(0);
  await page.getByTestId('remove-office-HQ-v1').click();
  await expect(page.getByText('ลบไม่สำเร็จ: ต้องเหลือพิกัดสำนักงานที่ใช้งานอยู่อย่างน้อย 1 รายการ')).toBeVisible();
  await expect(page.getByTestId('remove-office-HQ-v1')).toBeVisible();
  expect(st.removals.map((r) => [r.target_kind, r.target_id])).toEqual([['OFFICE', 'o2'], ['OFFICE', 'o1']]);
});

test('ผู้ดูแลระบบ (ไม่ใช่ผอ.) ไม่มีปุ่มลบรายชื่อ/พิกัด', async ({ page }) => {
  await installMock(page, { profiles: people(), offices: [office('o1', 'HQ', 14.95, 100.4)] });
  await login(page, 'admin@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ตั้งค่าระบบ' }).click();
  await expect(page.getByText('สำนักงานสาธิต HQ')).toBeVisible();
  await expect(page.getByTestId('director-people')).toHaveCount(0);
  await expect(page.getByTestId('remove-office-HQ-v1')).toHaveCount(0);
});

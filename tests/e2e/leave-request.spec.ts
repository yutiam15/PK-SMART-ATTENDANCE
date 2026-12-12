import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

// ข้อมูลสมมติทั้งหมด (ไม่ใช่บุคลากรจริง)
const DIRECTOR = '00000000-0000-4000-a000-000000000002';
const STAFF1 = '00000000-0000-4000-a000-000000000004';
const people = () => [
  { id: STAFF1, first_name: 'สมชาย', last_name: 'ทดสอบ' },
  { id: 'u2', first_name: 'สมมติ', last_name: 'สอง' },
  { id: DIRECTOR, first_name: 'ผู้อำนวยการ', last_name: 'สมมติ' },
];
const pending = (id: string, user: string, over: Record<string, any> = {}) => ({
  id, user_id: user, leave_type: 'PERSONAL', start_date: '2026-12-14', end_date: '2026-12-15', days: 2, reason: 'ธุระส่วนตัว',
  contact: '081-000-0000', status: 'PENDING', decided_by: null, decided_at: null, decision_note: null, created_at: '2026-12-12T01:00:00Z', ...over,
});

test('บุคลากรยื่นใบลา → เห็นสถานะรอพิจารณา → ยกเลิกได้', async ({ page }) => {
  const st = await installMock(page);
  await login(page);
  await page.getByRole('link', { name: 'ใบลา' }).click();
  await page.getByLabel('ประเภทการลา').selectOption('PERSONAL');
  await page.getByLabel('ลาตั้งแต่วันที่').fill('2026-12-14');
  await page.getByLabel('ลาถึงวันที่').fill('2026-12-15');
  await expect(page.getByRole('button', { name: 'ส่งใบลา (2 วัน)' })).toBeDisabled(); // ยังไม่มีเหตุผล
  await page.getByLabel('เหตุผลการลา').fill('ธุระส่วนตัว');
  await page.getByLabel('ติดต่อได้ที่').fill('ที่บ้าน');
  await page.getByRole('button', { name: 'ส่งใบลา (2 วัน)' }).click();
  await expect(page.getByText('ส่งใบลาแล้ว — รอผู้อำนวยการพิจารณา')).toBeVisible();
  expect(st.requests).toHaveLength(1);
  expect(st.requests[0]).toMatchObject({ leave_type: 'PERSONAL', start_date: '2026-12-14', end_date: '2026-12-15', days: 2, reason: 'ธุระส่วนตัว', contact: 'ที่บ้าน' });
  expect(st.requests[0]).not.toHaveProperty('status', 'APPROVED');
  const mine = page.getByRole('table', { name: 'ใบลาของฉัน' });
  await expect(mine).toContainText('รอผู้อำนวยการพิจารณา');
  page.once('dialog', (d) => d.accept());
  await mine.getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(page.getByText('ยกเลิกใบลาแล้ว')).toBeVisible();
  await expect(mine).toContainText('ยกเลิกแล้ว');
  expect(st.requests[0].status).toBe('CANCELLED');
});

test('ครึ่งวัน: ลาวันเดียวติ๊กครึ่งวัน → ส่ง 0.5 วัน', async ({ page }) => {
  const st = await installMock(page);
  await login(page);
  await page.getByRole('link', { name: 'ใบลา' }).click();
  await page.getByLabel('ลาตั้งแต่วันที่').fill('2026-12-16');
  await page.getByText('ลาครึ่งวัน').click();
  await page.getByLabel('เหตุผลการลา').fill('ไปพบแพทย์');
  await page.getByRole('button', { name: 'ส่งใบลา (0.5 วัน)' }).click();
  await expect(page.getByText('ส่งใบลาแล้ว')).toBeVisible();
  expect(st.requests[0]).toMatchObject({ leave_type: 'SICK', start_date: '2026-12-16', end_date: '2026-12-16', days: 0.5 });
});

test('ผอ. เห็นจำนวนใบลารอพิจารณาที่เมนู → อนุมัติ (บันทึกวันลาอัตโนมัติ) และไม่อนุมัติ', async ({ page }) => {
  const st = await installMock(page, {
    profiles: people(),
    requests: [pending('rq1', STAFF1), pending('rq2', 'u2', { leave_type: 'VACATION', start_date: '2026-12-21', end_date: '2026-12-21', days: 1 })],
    leaves: [{ id: 'old1', user_id: STAFF1, leave_type: 'SICK', start_date: '2026-11-30', end_date: '2026-12-01', days: 2, source: 'MANUAL' }],
  });
  await login(page, 'director@demo.pksa.invalid');
  await expect(page.getByLabel('รอพิจารณา 2 ใบ')).toBeVisible();
  await page.getByRole('link', { name: /ใบลา/ }).click();
  const card = page.getByRole('group', { name: 'ใบลาของ สมชาย ทดสอบ' });
  await expect(card).toContainText('ลากิจส่วนตัว');
  await expect(card).toContainText('ติดต่อได้ที่: 081-000-0000');
  await expect(card).toContainText(/ลามาแล้วในปีงบประมาณ \d+: .*1 ครั้ง 2 วัน/);
  await card.getByLabel('หมายเหตุใบลาของ สมชาย ทดสอบ').fill('อนุญาต');
  await card.getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await expect(page.getByText('อนุมัติใบลาของ สมชาย ทดสอบ และบันทึกวันลาแล้ว')).toBeVisible();
  expect(st.requests[0]).toMatchObject({ status: 'APPROVED', decided_by: DIRECTOR, decision_note: 'อนุญาต' });
  expect(st.leaves.find((r) => r.request_id === 'rq1')).toMatchObject({ user_id: STAFF1, leave_type: 'PERSONAL', start_date: '2026-12-14', end_date: '2026-12-15', days: 2, source: 'REQUEST' });

  page.once('dialog', (d) => d.accept()); // ไม่อนุมัติโดยไม่ระบุเหตุผล → ยืนยัน
  await page.getByRole('group', { name: 'ใบลาของ สมมติ สอง' }).getByRole('button', { name: 'ไม่อนุมัติ' }).click();
  await expect(page.getByText('ไม่อนุมัติใบลาของ สมมติ สอง แล้ว')).toBeVisible();
  expect(st.requests[1].status).toBe('REJECTED');
  expect(st.leaves.some((r) => r.request_id === 'rq2')).toBe(false);
  await expect(page.getByText('ไม่มีใบลารอพิจารณา')).toBeVisible();
  const done = page.getByRole('table', { name: 'ใบลาที่พิจารณาแล้ว' });
  await expect(done).toContainText('อนุมัติแล้ว');
  await expect(done).toContainText('ไม่อนุมัติ');
});

test('ผอ.: อนุมัติแล้วแต่บันทึกวันลาซ้ำกับที่ HR บันทึกไว้ → แจ้งชัดเจน ไม่บันทึกซ้ำ', async ({ page }) => {
  const st = await installMock(page, {
    profiles: people(),
    requests: [pending('rq1', STAFF1)],
    leaves: [{ id: 'hr1', user_id: STAFF1, leave_type: 'PERSONAL', start_date: '2026-12-14', end_date: '2026-12-15', days: 2, source: 'MANUAL' }],
  });
  await login(page, 'director@demo.pksa.invalid');
  await page.getByRole('link', { name: /ใบลา/ }).click();
  await page.getByRole('group', { name: 'ใบลาของ สมชาย ทดสอบ' }).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await expect(page.getByText(/อนุมัติแล้ว แต่ยังบันทึกวันลาไม่สำเร็จ: มีบันทึกวันลาช่วงนี้อยู่แล้ว/)).toBeVisible();
  expect(st.leaves).toHaveLength(1);
});

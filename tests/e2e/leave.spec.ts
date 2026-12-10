import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

// ข้อมูลสมมติทั้งหมด (ไม่ใช่บุคลากรจริง)
const HR = '00000000-0000-4000-a000-000000000003';
const STAFF1 = '00000000-0000-4000-a000-000000000004';
const people = () => [
  { id: 'u1', employee_code: 'T001', first_name: 'นางสาวทดสอบ', last_name: 'หนึ่ง', status: 'ACTIVE' },
  { id: 'u2', employee_code: 'T002', first_name: 'สมมติ', last_name: 'สอง', status: 'ACTIVE' },
  { id: 'u3a', employee_code: 'T003', first_name: 'นายซ้ำ', last_name: 'ชื่อเดียว', status: 'ACTIVE' },
  { id: 'u3b', employee_code: 'T004', first_name: 'ซ้ำ', last_name: 'ชื่อเดียว', status: 'ACTIVE' },
  { id: HR, employee_code: 'T900', first_name: 'เจ้าหน้าที่', last_name: 'บุคคล', status: 'ACTIVE' },
];
const sample = readFileSync('tests/fixtures/r0703-sample.tsv', 'utf8');

test('นำเข้ารายงานการลารายบุคคล (R0703): ตรวจ → เลือกบัญชีชื่อซ้ำ → ข้ามรายการที่มีแล้ว → นำเข้า → สรุปรายบุคคล', async ({ page }) => {
  const st = await installMock(page, { profiles: people(), leaves: [{ id: 'old1', user_id: 'u1', leave_type: 'SICK', start_date: '2026-11-30', end_date: '2026-12-01', days: 2, source: 'MANUAL' }] });
  await login(page, 'hr@demo.pksa.invalid');
  await page.getByRole('link', { name: 'วันหยุด/ลา/ภารกิจ' }).click();
  await page.getByPlaceholder('วางรายงานการลารายบุคคล (R0703) ที่นี่').fill(sample);
  await page.getByRole('button', { name: 'ตรวจรายงานการลา' }).click();
  const check = page.getByRole('table', { name: 'ตรวจรายงานการลา' });
  await expect(page.getByText('ผลรวมตรงกับแถว “รวม” ของรายงาน')).toBeVisible();
  await expect(check.getByText('มีในระบบแล้ว (ข้าม)')).toBeVisible();
  await expect(check.getByText('ไม่พบชื่อนี้ในระบบ')).toBeVisible();
  await expect(check.getByText('ไม่ใช่การลา (มาสาย/ขาดราชการ) — ไม่นำเข้า')).toBeVisible();
  await expect(page.getByRole('button', { name: 'นำเข้าการลา 2 รายการ' })).toBeVisible();
  await page.getByLabel('เลือกบัญชีของ นายซ้ำ ชื่อเดียว').selectOption('u3b');
  await page.getByRole('button', { name: 'นำเข้าการลา 3 รายการ' }).click();
  await expect(page.getByText('นำเข้าการลา 3 รายการแล้ว')).toBeVisible();
  const added = st.leaves.filter((r) => r.source === 'IMPORT').map((r) => [r.user_id, r.leave_type, r.start_date, r.days]);
  expect(added).toEqual([['u1', 'VACATION', '2026-10-07', 0.5], ['u2', 'VACATION', '2026-11-17', 4], ['u3b', 'PERSONAL', '2026-10-02', 1]]);
  const sum = page.getByRole('table', { name: 'สรุปการลารายบุคคล' });
  const row1 = sum.getByRole('row').filter({ hasText: 'นางสาวทดสอบ หนึ่ง' });
  await expect(row1).toContainText('1 ครั้ง / 2 วัน');      // ป่วย (รายการเดิม)
  await expect(row1).toContainText('1 ครั้ง / 0.5 วัน');    // พักผ่อนครึ่งวัน (นำเข้า)
  await expect(row1.getByRole('cell').last()).toHaveText('2.5');
  // นำเข้าซ้ำ → ทุกรายการ "มีในระบบแล้ว"
  await page.getByPlaceholder('วางรายงานการลารายบุคคล (R0703) ที่นี่').fill(sample);
  await page.getByRole('button', { name: 'ตรวจรายงานการลา' }).click();
  await expect(page.getByRole('button', { name: 'นำเข้าการลา 0 รายการ' })).toBeDisabled();
});

test('บันทึกลาครึ่งวัน · บุคลากรเห็นสรุปการลาของตนเองในหน้าประวัติ', async ({ page }) => {
  const st = await installMock(page, { profiles: people() });
  await login(page, 'hr@demo.pksa.invalid');
  await page.getByRole('link', { name: 'วันหยุด/ลา/ภารกิจ' }).click();
  await page.getByLabel('บุคลากร').first().selectOption('u2');
  await page.getByLabel('ประเภทการลา').selectOption('PERSONAL');
  await page.getByLabel('ตั้งแต่').first().fill('2026-11-16');
  await page.getByLabel('ลาครึ่งวัน').check();
  await page.getByRole('button', { name: 'บันทึกการลา' }).click();
  await expect(page.getByText('บันทึกการลาแล้ว')).toBeVisible();
  expect(st.leaves.map((r) => [r.user_id, r.leave_type, r.start_date, r.end_date, r.days])).toEqual([['u2', 'PERSONAL', '2026-11-16', '2026-11-16', 0.5]]);

  await installMock(page, { leaves: [
    { id: 'a', user_id: STAFF1, leave_type: 'VACATION', start_date: '2026-10-07', end_date: '2026-10-07', days: 0.5 },
    { id: 'b', user_id: STAFF1, leave_type: 'VACATION', start_date: '2026-11-13', end_date: '2026-11-13', days: 1 },
    { id: 'c', user_id: STAFF1, leave_type: 'SICK', start_date: '2026-11-17', end_date: '2026-11-20', days: null },
  ] });
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await login(page, 'staff1@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ประวัติของฉัน' }).click();
  const mine = page.getByRole('table', { name: 'สรุปการลาของฉัน' });
  const cells = (t: string) => mine.getByRole('row').filter({ hasText: t }).getByRole('cell');
  await expect(cells('ลาพักผ่อน')).toHaveText(['ลาพักผ่อน', '2', '1.5']);
  await expect(cells('ลาป่วย')).toHaveText(['ลาป่วย', '1', '4']);          // รายการเก่าไม่มีจำนวนวัน → นับวันทำการ (17–20 พ.ย. = 4)
  await expect(cells('ลากิจส่วนตัว')).toHaveText(['ลากิจส่วนตัว', '0', '0']);
  await expect(cells('รวม')).toHaveText(['รวม', '3', '5.5']);
});

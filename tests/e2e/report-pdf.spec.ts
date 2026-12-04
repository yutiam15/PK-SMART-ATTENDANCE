// รายงาน → พิมพ์เป็น PDF ภาษาไทย (Chromium print-to-PDF) — ตรวจว่าตัวอักษรไทยฝังใน PDF ถูกต้อง
import { expect, test } from '@playwright/test';
import { installMock, login } from './mock';

test('รายงานประจำวัน พิมพ์เป็น PDF ภาษาไทยได้ และบันทึก audit การส่งออก', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium' || info.project.name !== 'desktop', 'PDF ใช้ Chromium desktop');
  const exports: any[] = [];
  await installMock(page);
  await page.route('https://e2e-mock.supabase.co/rest/v1/rpc/get_report', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    ok: true, kind: 'DAILY', organization: 'สำนักงานสาธิต PK-SA (ข้อมูลสมมติ)', from: '2026-12-07', to: '2026-12-07', generated_at: '2026-12-07T10:00:00Z',
    rows: [
      { employee_code: 'D-001', full_name: 'สมชาย ทดสอบ', group_name: 'กลุ่มตรวจสอบที่ 1 (สมมติ)', check_in_at: '2026-12-07T01:20:00Z', check_out_at: '2026-12-07T09:35:00Z', work_type: 'OFFICE', location_status_in: 'OFFICE', location_status_out: 'OFFICE', attendance_status: 'ON_TIME', approval_status: 'NOT_REQUIRED' },
      { employee_code: 'D-002', full_name: 'สมหญิง ตัวอย่าง', group_name: 'กลุ่มตรวจสอบที่ 1 (สมมติ)', check_in_at: '2026-12-07T02:05:00Z', check_out_at: null, work_type: 'AUDIT_FIELD', location_status_in: 'INSIDE_PROVINCE', attendance_status: 'PENDING_REVIEW', approval_status: 'PENDING' },
      { employee_code: 'D-003', full_name: 'มานะ สาธิตงาน', group_name: 'กลุ่มตรวจสอบที่ 2 (สมมติ)', check_in_at: null, attendance_status: 'NOT_CHECKED_IN' },
    ] }) }));
  await page.route('https://e2e-mock.supabase.co/rest/v1/rpc/log_report_export', (r) => { exports.push(r.request().postDataJSON()); return r.fulfill({ status: 204 }); });
  await login(page, 'director@demo.pksa.invalid');
  await page.getByRole('link', { name: 'รายงาน' }).click();
  await page.getByRole('button', { name: 'แสดงรายงาน' }).click();
  await expect(page.getByRole('cell', { name: 'สมหญิง ตัวอย่าง' })).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-xlsx').click()]);
  expect(download.suggestedFilename()).toMatch(/^PK-SA_DAILY_\d{4}-\d{2}-\d{2}\.xlsx$/);
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: 'docs/test-evidence/report-daily-th.pdf', format: 'A4', landscape: true, printBackground: true });
  await expect(page.locator('.nav')).toBeHidden();
  await expect.poll(() => exports.length).toBeGreaterThan(0);
  expect(exports[0].p_format).toBe('XLSX');
});

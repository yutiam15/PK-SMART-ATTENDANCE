import { expect, test } from '@playwright/test';
import { eventFor, installMock, login } from './mock';

// คำสั่ง 039/2569: "ออกตรวจ ณ หน่วยรับตรวจ" — แสดงข้อเท็จจริง ไม่มีข้อความ/สีที่สื่อว่ามาสายหรือออกก่อน · ข้อมูลจำลองทั้งหมด
const FIELD = { latitude: 14.9461, longitude: 100.3287, accuracy: 15 };

test('ลงเวลาออกตรวจ 09:15: ใบรับแสดงเวลา ประเภทงาน และหน่วยรับตรวจ ไม่มีข้อความมาสาย (แม้ข้อมูลเก่ามีธง LATE)', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(FIELD);
  const st = await installMock(page, {
    recordHandler: (body, route) => {
      if (body.p_work_type === 'OFFICE') {
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: false, code: 'WORK_TYPE_REQUIRED', message: 'ท่านอยู่นอกสำนักงาน กรุณาเลือกประเภทการปฏิบัติราชการและระบุรายละเอียด' }) });
      }
      const ev = eventFor(body, { server_timestamp: '2026-12-07T02:15:00Z', effective_time: '2026-12-07T02:15:00Z', location_status: 'INSIDE_PROVINCE',
        approval_status: 'NOT_REQUIRED', attendance_flags: ['LATE', 'NON_WORKING_DAY', 'COVERED_BY_ASSIGNMENT'] });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, code: 'RECORDED', event: ev }) });
    },
  });
  await login(page);
  await page.getByTestId('btn-check-in').click();
  await expect(page.getByLabel('ประเภทการปฏิบัติราชการ')).toHaveValue('AUDIT_FIELD');
  await page.getByLabel(/หน่วยรับตรวจ/).fill('ตรวจสอบ อบต.ตัวอย่าง (สมมติ)');
  await page.getByTestId('btn-check-in').click();
  const receipt = page.getByTestId('receipt');
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText('09:15');
  await expect(receipt).toContainText('ออกตรวจสอบ ณ หน่วยรับตรวจ');
  await expect(receipt).toContainText('มีคำสั่ง/ภารกิจอนุมัติแล้ว');
  await expect(receipt).not.toContainText(/หลังเวลา|ก่อนเวลา|วันหยุด|มาสาย/);
  expect(st.recordCalls.at(-1)).toMatchObject({ p_work_type: 'AUDIT_FIELD', p_work_detail: 'ตรวจสอบ อบต.ตัวอย่าง (สมมติ)' });
});

test('Dashboard: ออกตรวจไม่ถูกนับเป็นมาสาย · มีตัวเลขและรายชื่อ "ออกตรวจ" / "รอตรวจสอบประเภทการปฏิบัติงาน" แยก', async ({ page }) => {
  await installMock(page);
  await page.route('https://e2e-mock.supabase.co/rest/v1/rpc/get_dashboard', (route) => {
    const row = (id: string, first: string, extra: Record<string, unknown>) => ({ id, first_name: first, last_name: 'สาธิต', employee_code: id.toUpperCase(),
      position: 'ผู้ตรวจสอบ (สมมติ)', group_name: 'กลุ่มตรวจสอบที่ 1 (สมมติ)', check_in_at: null, check_out_at: null, work_type: null,
      location_status_in: null, location_status_out: null, approval_status: null, attendance_status: 'NOT_CHECKED_IN', pending_items: 0, ...extra });
    const rows = [
      row('d-001', 'สมชาย', { check_in_at: '2026-12-07T02:15:00Z', check_out_at: '2026-12-07T08:45:00Z', work_type: 'AUDIT_FIELD', location_status_in: 'INSIDE_PROVINCE', approval_status: 'NOT_REQUIRED', attendance_status: 'FIELD_AUDIT' }),
      row('d-002', 'สมหญิง', { check_in_at: '2026-12-07T02:45:00Z', work_type: 'OFFICE', location_status_in: 'OFFICE', approval_status: 'NOT_REQUIRED', attendance_status: 'LATE' }),
      row('d-003', 'มานะ', { check_in_at: '2026-12-07T03:05:00Z', work_type: 'AUDIT_FIELD', location_status_in: 'INSIDE_PROVINCE', approval_status: 'PENDING', attendance_status: 'FIELD_AUDIT_REVIEW', pending_items: 1 }),
    ];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, date: '2026-12-07', is_working_day: true, rows,
      counts: { total: 3, checked_in: 3, not_checked_in: 0, late: 1, early_leave: 0, at_office: 1, inside_province: 2, outside_province: 0, on_leave: 0, offsite: 2,
        official_duty: 0, pending_approval: 1, pending_today: 1, pending_total: 1, not_approved: 0, location_unverified: 0 } }) });
  });
  await login(page, 'director@demo.pksa.invalid');
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.locator('[data-kpi="late"] b')).toHaveText('1');
  await expect(page.locator('[data-kpi="field_audit"] b')).toHaveText('1');
  await expect(page.locator('[data-kpi="field_audit_review"] b')).toHaveText('1');
  const somchai = page.getByRole('row').filter({ hasText: 'สมชาย' });
  await expect(somchai).toContainText('ออกตรวจ ณ หน่วยรับตรวจ');
  await expect(somchai).toContainText('09:15');
  await expect(somchai).not.toContainText(/หลังเวลา|ก่อนเวลา|มาสาย/);
  await expect(somchai.locator('.tone-warning, .tone-danger')).toHaveCount(0);
  // คำสั่ง 041/2569: เวลาเข้า–ออกจริง พร้อมหมายเหตุให้ผู้อำนวยการพิจารณาเอง (ไม่จัดเป็นมาสาย/ออกก่อนอัตโนมัติ)
  await expect(somchai).toContainText('15:45');
  await expect(somchai.getByTestId('fa-time-note')).toHaveCount(2);
  await expect(page.getByTestId('fa-dash-note')).toContainText('ผู้อำนวยการพิจารณาเอง');
  await expect(page.getByRole('row').filter({ hasText: 'สมหญิง' }).getByTestId('fa-time-note')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'มานะ' })).toContainText('รอตรวจสอบประเภทการปฏิบัติงาน');
  await page.locator('[data-kpi="late"]').click();
  await expect(page.getByTestId('dash-list-title')).toContainText('(1 คน)');
  await expect(page.getByRole('row').filter({ hasText: 'สมชาย' })).toHaveCount(0);
  await page.locator('[data-kpi="field_audit"]').click();
  await expect(page.getByRole('row').filter({ hasText: 'สมชาย' })).toHaveCount(1);
});

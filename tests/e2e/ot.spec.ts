// คำสั่ง 037/2569 — หน้าจอปฏิบัติงานนอกเวลาราชการ (OT) · ข้อมูลสมมติทั้งหมด
import { expect, test } from '@playwright/test';
import { installMock, login, otMock } from './mock';

const DIRECTOR = '00000000-0000-4000-a000-000000000002';
const STAFF1 = '00000000-0000-4000-a000-000000000004';
const OFFICE = { latitude: 14.9213, longitude: 100.3529, accuracy: 15 };
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const ON = { organization_id: 'o1', enabled: true, active_until: null, start_early_minutes: 30, cap_workday_minutes: null, cap_holiday_minutes: null, round_down_hour: false, rule_note: null };
const order = { id: 'ord1', title: 'จัดทำรายงานผลการตรวจสอบ (สมมติ)', order_ref: 'คำสั่งที่ 1/2569 (สมมติ)', detail: null, status: 'ACTIVE', approved_by: DIRECTOR, approved_at: iso(-86400_000), cancel_reason: null, cancelled_at: null };
const slot = () => ({ id: 'slot1', order_id: 'ord1', start_at: iso(-30 * 60_000), end_at: iso(2 * 3600_000), work_date: '2026-12-16' });

test('ก่อนติดตั้ง (Production ปัจจุบัน): ไม่มีเมนู OT · เปิดหน้าโดยตรงแจ้งว่ายังไม่ติดตั้ง · หน้าอื่นทำงานปกติ', async ({ page }) => {
  await installMock(page);
  await login(page, 'director@demo.pksa.invalid');
  await expect(page.getByRole('link', { name: 'ใบลา' })).toBeVisible();
  await expect(page.getByRole('link', { name: /นอกเวลา/ })).toHaveCount(0);
  await page.goto('./#/ot');
  await expect(page.getByText('ระบบ OT ยังไม่ได้ติดตั้งบนฐานข้อมูลนี้')).toBeVisible();
});

test('ติดตั้งแล้วแต่ยังไม่เปิดใช้: บุคลากรทั่วไปไม่เห็นเมนู · ผอ. เห็นและเปิดใช้/กำหนดวันสิ้นสุดได้', async ({ page, browser }) => {
  const st = await installMock(page, { ot: otMock() });
  await login(page, 'director@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ปฏิบัติงานนอกเวลา (OT)' }).click();
  await expect(page.getByTestId('ot-state')).toContainText('ยังไม่เปิดใช้');
  await page.getByRole('tab', { name: 'ตั้งค่า OT' }).click();
  await page.getByLabel('เปิดใช้การลงเวลา OT').check();
  await page.getByLabel(/วันสิ้นสุดการเปิดใช้/).fill('2027-03-31');
  await page.getByRole('button', { name: 'บันทึกการตั้งค่า' }).click();
  await expect(page.getByText('บันทึกการตั้งค่า OT แล้ว')).toBeVisible();
  expect(st.ot!.posts.ot_settings[0]).toMatchObject({ enabled: true, active_until: '2027-03-31', cap_workday_minutes: null, cap_holiday_minutes: null, round_down_hour: false });

  const ctx = await browser.newContext(); const p2 = await ctx.newPage();
  await installMock(p2, { ot: otMock() });
  await login(p2);
  await expect(p2.getByRole('link', { name: 'ใบลา' })).toBeVisible();
  await expect(p2.getByRole('link', { name: /นอกเวลา/ })).toHaveCount(0);
  await ctx.close();
});

test('ผอ. สร้างคำสั่ง OT: ช่วงข้ามเที่ยงคืน + รายชื่อ → ส่งเวลาเป็น ISO (สิ้นสุดวันถัดไป)', async ({ page }) => {
  const st = await installMock(page, { ot: otMock({ settings: ON }), profiles: [
    { id: STAFF1, first_name: 'สมชาย', last_name: 'ทดสอบ', employee_code: 'D-001', status: 'ACTIVE' },
    { id: 'u2', first_name: 'สมหญิง', last_name: 'ตัวอย่าง', employee_code: 'D-002', status: 'ACTIVE' },
  ] });
  await login(page, 'director@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ปฏิบัติงานนอกเวลา (OT)' }).click();
  await page.getByRole('tab', { name: 'คำสั่ง OT' }).click();
  await page.getByLabel('เรื่อง / งานที่มอบหมาย').fill('ตรวจนับพัสดุประจำปี (สมมติ)');
  await page.getByLabel('เลขที่คำสั่ง/หนังสืออนุมัติ').fill('สมมติ 9/2569');
  await page.getByLabel('วันที่').fill('2026-12-18');
  await page.getByLabel('เริ่ม', { exact: true }).fill('22:00');
  await page.getByLabel('สิ้นสุด', { exact: true }).fill('02:00');
  await expect(page.getByTestId('slot-preview')).toContainText('สิ้นสุด 19 ธันวาคม 2569');
  await expect(page.getByRole('button', { name: 'บันทึกคำสั่ง OT' })).toBeDisabled();   // ยังไม่เลือกรายชื่อ
  await page.getByLabel(/สมชาย ทดสอบ/).check();
  await page.getByRole('button', { name: 'บันทึกคำสั่ง OT' }).click();
  await expect(page.getByText('สร้างคำสั่ง OT แล้ว: 1 ช่วงเวลา · 1 คน')).toBeVisible();
  expect(st.ot!.posts.ot_orders[0]).toEqual({ organization_id: 'o1', title: 'ตรวจนับพัสดุประจำปี (สมมติ)', order_ref: 'สมมติ 9/2569', detail: null });
  expect(st.ot!.posts.ot_slots[0]).toEqual({ organization_id: 'o1', order_id: 'ord1', start_at: '2026-12-18T15:00:00.000Z', end_at: '2026-12-18T19:00:00.000Z' });
  expect(st.ot!.posts.ot_members[0]).toEqual({ organization_id: 'o1', order_id: 'ord1', user_id: STAFF1 });
  // ไม่มีการส่งผู้อนุมัติ/เวลาอนุมัติจากหน้าเว็บ (เซิร์ฟเวอร์ประทับเอง)
  expect(Object.keys(st.ot!.posts.ot_orders[0])).not.toContain('approved_by');
});

test('บุคลากรลงเวลาเริ่ม → สิ้นสุด (ต้องระบุรายละเอียดงาน) · ไม่ส่งเวลา/ผู้ลงเวลาจากเครื่อง', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(OFFICE);
  const st = await installMock(page, { ot: otMock({ settings: ON, orders: [order], slots: [slot()], members: [{ order_id: 'ord1', user_id: STAFF1 }] }) });
  await login(page);
  await page.getByRole('link', { name: 'ปฏิบัติงานนอกเวลา (OT)' }).click();
  await expect(page.getByTestId('ot-state')).toContainText('เปิดใช้อยู่');
  await page.getByRole('button', { name: 'เริ่มปฏิบัติงาน OT' }).click();
  await expect(page.getByText('บันทึกเวลาเริ่มปฏิบัติงาน OT แล้ว')).toBeVisible();
  const start = st.ot!.posts.ot_events[0];
  expect(start).toMatchObject({ organization_id: 'o1', slot_id: 'slot1', event_type: 'START', latitude: OFFICE.latitude, longitude: OFFICE.longitude, work_detail: null });
  for (const k of ['user_id', 'server_timestamp', 'location_status', 'order_id', 'flags']) expect(Object.keys(start)).not.toContain(k);

  await page.getByRole('button', { name: 'สิ้นสุดการปฏิบัติงาน OT' }).click();
  await expect(page.getByText('กรุณาระบุรายละเอียดงานที่ปฏิบัติ')).toBeVisible();
  expect(st.ot!.posts.ot_events).toHaveLength(1);
  await page.getByLabel('รายละเอียดงานที่ปฏิบัติ').fill('ตรวจทานร่างรายงาน 3 ฉบับ');
  await page.getByRole('button', { name: 'สิ้นสุดการปฏิบัติงาน OT' }).click();
  await expect(page.getByText('บันทึกเวลาสิ้นสุดแล้ว — รอผู้มีอำนาจรับรอง')).toBeVisible();
  expect(st.ot!.posts.ot_events[1]).toMatchObject({ event_type: 'END', work_detail: 'ตรวจทานร่างรายงาน 3 ฉบับ' });
  expect(st.ot!.posts.ot_events[0].idempotency_key).not.toBe(st.ot!.posts.ot_events[1].idempotency_key);
  await expect(page.getByText('รอผู้มีอำนาจรับรอง').first()).toBeVisible();
});

test('ระบบ OT ปิด/สิ้นสุดแล้ว: ปุ่มลงเวลาใช้ไม่ได้ แต่ยังเห็นประวัติ', async ({ page }) => {
  await installMock(page, { ot: otMock({ settings: { ...ON, active_until: '2026-01-31' }, orders: [order], slots: [slot()], members: [{ order_id: 'ord1', user_id: STAFF1 }],
    records: [{ slot_id: 'old', user_id: STAFF1, order_title: 'คำสั่งเดิม (สมมติ)', order_ref: null, slot_start: '2026-01-10T09:30:00Z', slot_end: '2026-01-10T13:30:00Z',
      start_at: '2026-01-10T09:35:00Z', end_at: '2026-01-10T13:00:00Z', actual_minutes: 205, within_minutes: 205, work_detail: 'งานเดิม', start_location_status: 'OFFICE',
      end_location_status: 'OFFICE', flags: [], status: 'CERTIFIED', review_note: null, first_name: 'สมชาย', last_name: 'ทดสอบ', employee_code: 'D-001' }] }) });
  await login(page, 'director@demo.pksa.invalid');   // ผอ. เห็นเมนูเสมอ (ดูประวัติ/รายงาน)
  await page.getByRole('link', { name: 'ปฏิบัติงานนอกเวลา (OT)' }).click();
  await expect(page.getByTestId('ot-state')).toContainText('สิ้นสุดการเปิดใช้แล้ว');
  await expect(page.getByRole('button', { name: 'เริ่มปฏิบัติงาน OT' })).toHaveCount(0);
});

test('รับรอง: ไม่รับรองต้องมีเหตุผล · รับรองแล้วบันทึกผู้รับรองฝั่งเซิร์ฟเวอร์', async ({ page }) => {
  const rec = (user: string, first: string) => ({ organization_id: 'o1', order_id: 'ord1', order_title: order.title, order_ref: order.order_ref, slot_id: 'slot1',
    slot_start: '2026-12-16T09:00:00Z', slot_end: '2026-12-16T13:00:00Z', work_date: '2026-12-16', user_id: user, employee_code: 'D-00X', first_name: first, last_name: 'สมมติ',
    start_at: '2026-12-16T09:10:00Z', end_at: '2026-12-16T13:30:00Z', actual_minutes: 260, within_minutes: 230, work_detail: 'ตรวจทานรายงาน', start_location_status: 'OFFICE',
    end_location_status: 'OFFICE', flags: ['END_AFTER_WINDOW'], status: 'SUBMITTED', review_note: null });
  const st = await installMock(page, { ot: otMock({ settings: ON, records: [rec(STAFF1, 'สมชาย'), rec(DIRECTOR, 'ผู้อำนวยการ')] }) });
  await login(page, 'director@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ปฏิบัติงานนอกเวลา (OT)' }).click();
  await page.getByRole('tab', { name: 'รับรองรายการ' }).click();
  await expect(page.getByText('สมชาย สมมติ (D-00X)')).toBeVisible();
  await expect(page.getByText('ผู้อำนวยการ สมมติ (D-00X)')).toHaveCount(0);   // รายการของตนเองไม่แสดง
  await expect(page.getByText('สิ้นสุดหลังเวลาที่อนุมัติ')).toBeVisible();
  await page.getByRole('button', { name: 'ไม่รับรอง' }).click();
  await expect(page.getByText('กรุณาระบุเหตุผลที่ไม่รับรอง')).toBeVisible();
  await page.getByRole('button', { name: 'รับรอง', exact: true }).click();
  await expect(page.getByText('รับรองรายการของ สมชาย สมมติ แล้ว')).toBeVisible();
  expect(st.ot!.posts.ot_reviews.at(-1)).toEqual({ organization_id: 'o1', slot_id: 'slot1', user_id: STAFF1, decision: 'CERTIFIED', note: null });
});

test('รายงานรายเดือนและสรุปทั้งสำนัก → ส่งออก Excel ได้ · ไม่มีจำนวนเงิน', async ({ page }) => {
  const Y = new Date().getFullYear();
  const daily = [
    { user_id: STAFF1, day: `${Y}-01-07`, day_kind: 'WORKDAY', sessions: 1, actual_minutes: 320, within_minutes: 290, official_minutes: 80, certified_candidate_minutes: 210, pending_sessions: 0, cap_minutes: null, claimable_minutes: 210 },
    { user_id: STAFF1, day: `${Y}-01-10`, day_kind: 'HOLIDAY', sessions: 1, actual_minutes: 510, within_minutes: 510, official_minutes: 0, certified_candidate_minutes: 510, pending_sessions: 0, cap_minutes: null, claimable_minutes: 510 },
  ];
  await installMock(page, { ot: otMock({ settings: ON, daily }), profiles: [{ id: STAFF1, first_name: 'สมชาย', last_name: 'ทดสอบ', employee_code: 'D-001' }] });
  await login(page, 'director@demo.pksa.invalid');
  await page.getByRole('link', { name: 'ปฏิบัติงานนอกเวลา (OT)' }).click();
  await page.getByRole('tab', { name: 'รายงาน OT' }).click();
  await page.getByLabel('ประเภทรายงาน').selectOption('MONTH');
  await page.getByLabel('เดือน').selectOption('1');
  await page.getByRole('button', { name: 'แสดงรายงาน' }).click();
  const t = page.getByTestId('ot-report');
  await expect(t).toContainText('สมชาย ทดสอบ');
  await expect(t).toContainText('12');      // 720 นาที = 12 ชม. (อาจใช้ประกอบการเบิก)
  await expect(t).not.toContainText('บาท');
  const dl = page.waitForEvent('download');
  await page.getByTestId('ot-export-xlsx').click();
  expect((await dl).suggestedFilename()).toMatch(/^PKSA-OT-MONTH-\d{4}-01-01_\d{4}-01-31\.xlsx$/);
  await page.getByLabel('ประเภทรายงาน').selectOption('ORG');
  await page.getByRole('button', { name: 'แสดงรายงาน' }).click();
  await expect(t).toContainText('รวมทั้งหมด');
  await expect(t).toContainText('วันหยุด');
});

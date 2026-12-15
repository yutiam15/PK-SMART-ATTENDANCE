// คำสั่ง 040/2569: ลงเวลาสำรองกรณี GPS ขัดข้อง — พฤติกรรมหน้าจอ (Backend จำลองใน mock.ts · ตรรกะจริงทดสอบใน tests/integration/gps_fallback.test.ts)
// ผลทดสอบนี้เป็น "ผลจำลอง" (Chromium + User-Agent ของ Samsung Galaxy S25 Ultra สมมติ) ไม่ใช่ผลบนอุปกรณ์จริง
import { expect, test, type Page } from '@playwright/test';
import { installMock, login } from './mock';

const S25_SAMSUNG_UA = 'Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36';

async function gpsFails(page: Page, code: 1 | 2 | 3, opts: { pwa?: boolean } = {}) {
  await page.addInitScript(([c, pwa]) => {
    navigator.geolocation.getCurrentPosition = (_ok, err) => err?.({ code: c, message: 'sim', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
    if (pwa) {
      const mm = window.matchMedia.bind(window);
      window.matchMedia = (q: string) => (q.includes('display-mode: standalone') ? ({ matches: true, media: q } as MediaQueryList) : mm(q));
    }
  }, [code, Boolean(opts.pwa)] as const);
}

test.describe('ลงเวลาสำรอง (Samsung Internet จำลอง)', () => {
  test.use({ userAgent: S25_SAMSUNG_UA });

  test('ไม่อนุญาตตำแหน่ง (PWA) → คำแนะนำ Samsung · บันทึกเหตุขัดข้องโดยไม่มีพิกัด · ยื่นคำขอ → "รอพิจารณา" ไม่ใช่ลงเวลาสำเร็จ', async ({ page }) => {
    await gpsFails(page, 1, { pwa: true });
    const st = await installMock(page);
    await login(page);
    await page.getByTestId('btn-check-in').click();
    const msg = page.getByTestId('attendance-message');
    await expect(msg).toHaveAttribute('data-code', 'PERMISSION_DENIED');
    const guide = page.getByTestId('gps-guidance');
    await expect(guide).toContainText('Samsung Internet');
    await expect(guide).toContainText('PWA');
    await expect(msg.getByRole('link', { name: 'ยื่นคำขอลงเวลาด้วยเหตุจำเป็น' })).toBeVisible();   // ช่องทางเดิมยังอยู่

    await expect.poll(() => st.gpsReports.length).toBe(1);
    const rep = st.gpsReports[0];
    expect(rep).toMatchObject({ event_type: 'CHECK_IN', error_code: 'PERMISSION_DENIED', platform: 'SAMSUNG_INTERNET', is_pwa: true });
    expect(Object.keys(rep).filter((k) => /^(lat|latitude|lng|lon|longitude|coords?|position.*|location)$/i.test(k))).toEqual([]);

    await page.getByTestId('btn-gps-fallback').click();
    const send = page.getByTestId('btn-gps-fallback-send');
    await expect(send).toBeDisabled();                                            // เหตุผลยังไม่ครบ 10 ตัวอักษร
    await page.getByLabel(/เหตุผล\/สถานที่ปฏิบัติงาน/).fill('อยู่ห้องประชุมชั้น 3 โทรศัพท์อ่านพิกัดไม่ได้');
    await send.click();
    const done = page.getByTestId('gps-fallback-done');
    await expect(done).toContainText('รอผู้บังคับบัญชาพิจารณา');
    await expect(done).toContainText('ยังไม่ถือเป็นการลงเวลาสำเร็จ');
    await expect(done).toContainText('เวลารับแจ้งเหตุ');
    await expect(done).toContainText('เวลารับคำขอ');
    await expect(done).toContainText('รอผู้อนุมัติรับรอง');
    expect(st.recordCalls).toHaveLength(0);                                       // ไม่มีการลงเวลาด้วยพิกัดเทียม
    expect(st.gpsCalls).toHaveLength(1);
    const body = st.gpsCalls[0];
    for (const k of ['submitted_at', 'failure_reported_at', 'certified_time', 'certified_basis', 'review_flags', 'user_id', 'latitude', 'longitude'])
      expect(body, k).not.toHaveProperty(k);                                      // ผู้ใช้ส่งเวลา/ผลรับรองเองไม่ได้
    await expect(page.getByTestId('receipt')).toHaveCount(0);
  });

  test('เน็ตหลุดระหว่างส่งคำขอ → ส่งซ้ำด้วยคีย์เดิม (ไม่เกิดคำขอซ้ำ)', async ({ page }) => {
    await gpsFails(page, 3);
    let n = 0;
    const st = await installMock(page, {
      gpsSubmitHandler: async (body, route) => {
        n++;
        if (n === 1) return route.abort('internetdisconnected');
        const now = new Date().toISOString();
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'g1', event_type: body.event_type, error_code: body.error_code,
          failure_reported_at: null, submitted_at: now, certified_time: null, review_flags: ['NO_PRIOR_GPS_FAILURE'], correction_request_id: 'c1' }) });
      },
    });
    await login(page);
    await page.getByTestId('btn-check-in').click();
    await expect(page.getByTestId('attendance-message')).toHaveAttribute('data-code', 'TIMEOUT', { timeout: 20_000 });
    await page.getByTestId('btn-gps-fallback').click();
    await page.getByLabel(/เหตุผล\/สถานที่ปฏิบัติงาน/).fill('สัญญาณ GPS ในอาคารใช้ไม่ได้ทั้งชั้น');
    await page.getByTestId('btn-gps-fallback-send').click();
    await expect(page.getByTestId('gps-fallback-error')).toContainText('ยังไม่ทราบผล');
    await page.getByRole('button', { name: 'ส่งคำขออีกครั้ง' }).click();
    await expect(page.getByTestId('gps-fallback-done')).toBeVisible();
    expect(st.gpsCalls).toHaveLength(2);
    expect(st.gpsCalls[1].idempotency_key).toBe(st.gpsCalls[0].idempotency_key);
    await expect(page.getByTestId('gps-fallback-done')).toContainText('ไม่พบบันทึกเหตุขัดข้องก่อนยื่น');
  });

  test('ออฟไลน์ → ปุ่มลงเวลาสำรองใช้ไม่ได้ (ไม่เก็บคำขอไว้ส่งภายหลัง)', async ({ page, context }) => {
    await gpsFails(page, 2);
    await installMock(page);
    await login(page);
    await page.getByTestId('btn-check-in').click();
    await expect(page.getByTestId('attendance-message')).toHaveAttribute('data-code', 'POSITION_UNAVAILABLE', { timeout: 20_000 });
    await expect(page.getByTestId('gps-guidance')).toContainText('ประหยัดพลังงาน');
    await context.setOffline(true);
    await expect(page.getByTestId('btn-gps-fallback')).toBeDisabled();
    await context.setOffline(false);
    await expect(page.getByTestId('btn-gps-fallback')).toBeEnabled();
  });
});

test.describe('ผู้อนุมัติ: รับรองเวลาก่อนอนุมัติ + Dashboard แยกรายการ', () => {
  const seed = (st: Awaited<ReturnType<typeof installMock>>) => {
    const t = (h: number, m: number) => { const d = new Date(); d.setUTCHours(h - 7, m, 0, 0); return d.toISOString(); };
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    st.gpsFallbacks.push({ id: 'g1', user_id: 'd-001', // = id แถวของ get_dashboard (mock) — ระบบจริงคือ profiles.id
      work_date: today, event_type: 'CHECK_IN', error_code: 'TIMEOUT',
      platform: 'SAMSUNG_INTERNET', is_pwa: true, permission_state: 'granted', best_accuracy_m: 320, failure_reported_at: t(8, 5), submitted_at: t(8, 20),
      certified_basis: null, certified_time: null, review_flags: [], correction_request_id: 'c1', reason: 'อ่านพิกัดไม่ได้ในอาคาร' });
    st.corrections.push({ id: 'c1', user_name: 'สมชาย สาธิต', request_type: 'GPS_UNAVAILABLE', work_date: today, requested_event_type: 'CHECK_IN', requested_time: t(8, 20),
      requested_work_type: 'OFFICE', reason: 'อ่านพิกัดไม่ได้ในอาคาร', review_flags: ['GPS_TIMEOUT'], submitted_at: t(8, 20), status: 'PENDING', original_data: null });
  };

  test('อนุมัติไม่ได้จนกว่าจะเลือกเวลาที่รับรอง · เวลา 3 ค่าแสดงแยกกัน', async ({ page }) => {
    const st = await installMock(page);
    seed(st);
    await login(page, 'director@demo.pksa.invalid');
    await page.goto('./#/approvals');
    const box = page.getByTestId('gps-certify');
    await expect(box).toContainText('เวลารับแจ้งเหตุ');
    await expect(box).toContainText('08:05');
    await expect(box).toContainText('08:20');
    await expect(page.getByTestId('gps-certified')).toContainText('ยังไม่รับรอง');
    const row = page.locator('tr', { has: box });
    await expect(row.getByRole('button', { name: 'อนุมัติ', exact: true })).toBeDisabled();
    await expect(page.getByTestId('btn-gps-certify')).toBeDisabled();             // ไม่มีค่าเริ่มต้น
    await box.getByLabel('เวลารับแจ้งเหตุ (GPS ขัดข้อง)').check();
    await expect(page.getByTestId('btn-gps-certify')).toBeDisabled();             // ยังไม่มีเหตุผล/หลักฐาน
    await box.getByLabel(/เหตุผลการรับรอง/).fill('ตรวจสอบแล้วว่าปฏิบัติงานอยู่ที่สำนักงานจริง');
    await expect(page.getByTestId('btn-gps-certify')).toBeDisabled();
    await box.getByLabel(/หลักฐานที่ใช้ตรวจสอบ/).fill('หัวหน้ากลุ่มยืนยัน');
    await page.getByTestId('btn-gps-certify').click();
    await expect(box).toContainText('หัวหน้ากลุ่มยืนยัน');
    await expect(page.getByTestId('gps-certified')).toContainText('08:05');
    await expect(row.getByRole('button', { name: 'อนุมัติ', exact: true })).toBeEnabled();
    await row.getByRole('button', { name: 'อนุมัติ', exact: true }).click();
    await expect.poll(() => st.decideCalls.length).toBe(1);
    expect(st.decideCalls[0]).toMatchObject({ p_id: 'c1', p_decision: 'APPROVED' });
    expect(st.gpsFallbacks[0]).toMatchObject({ certified_basis: 'REPORTED', certified_evidence: 'หัวหน้ากลุ่มยืนยัน' });
  });

  test('Dashboard: GPS ขัดข้องรอพิจารณาแสดงแยก และไม่นับใน "ลงเวลาแล้ว"', async ({ page }) => {
    const st = await installMock(page);
    seed(st);
    await login(page, 'director@demo.pksa.invalid');
    await page.goto('./#/dashboard');
    const sec = page.getByTestId('gps-pending');
    await expect(sec).toContainText('GPS ขัดข้อง — รอพิจารณา (1 รายการ)');
    await expect(sec).toContainText('ยังไม่ถือเป็นการลงเวลาสำเร็จ');
    await expect(sec).toContainText('สมชาย สาธิต');
    await expect(page.locator('[data-kpi="checked_in"] b')).toHaveText('3');     // ตัวเลขจาก get_dashboard เดิม ไม่เพิ่มจากคำขอสำรอง
  });
});

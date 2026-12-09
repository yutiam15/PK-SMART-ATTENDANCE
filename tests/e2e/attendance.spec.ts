import { expect, test } from '@playwright/test';
import { eventFor, installMock, login } from './mock';

const OFFICE = { latitude: 14.9213, longitude: 100.3529, accuracy: 15 };

test.describe('Authentication', () => {
  test('Login ด้วยบัญชีไม่ถูกต้อง → แสดงข้อความผิดพลาด', async ({ page }) => {
    await installMock(page);
    await login(page, 'staff1@demo.pksa.invalid', 'wrong-password');
    await expect(page.getByRole('alert')).toContainText('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
  });

  test('Login ด้วยบัญชีถูกต้อง → หน้าหลักแสดงชื่อ วันที่ และปุ่มลงเวลา', async ({ page }) => {
    await installMock(page);
    await login(page);
    await expect(page.getByRole('heading', { name: /สวัสดี คุณสมชาย/ })).toBeVisible();
    await expect(page.getByTestId('btn-check-in')).toBeEnabled();
    await expect(page.getByTestId('btn-check-out')).toBeDisabled();
    await expect(page.locator('body')).toContainText('2569');
    await expect(page.locator('body')).not.toContainText(/[๐-๙]/);
    await expect(page.locator('.demo-ribbon')).toBeVisible();
  });

  test('บัญชีถูกระงับ → ไม่เข้าหน้าลงเวลา', async ({ page }) => {
    await installMock(page);
    await login(page, 'suspended@demo.pksa.invalid');
    await expect(page.getByText('บัญชีของท่านถูกระงับ')).toBeVisible();
    await expect(page.getByTestId('btn-check-in')).toHaveCount(0);
  });

  test('ไม่มีปุ่มสมัครสมาชิกเอง', async ({ page }) => {
    await installMock(page);
    await page.goto('./');
    await expect(page.getByText('ไม่เปิดให้สมัครสมาชิกเอง')).toBeVisible();
    await expect(page.getByRole('button', { name: /สมัคร/ })).toHaveCount(0);
  });

  test('Logout', async ({ page }) => {
    await installMock(page);
    await login(page);
    await page.getByRole('link', { name: 'บัญชีของฉัน' }).click();
    await page.getByTestId('logout').click();
    await expect(page.getByRole('button', { name: 'เข้าสู่ระบบ' })).toBeVisible();
  });
});

test.describe('Check-in', () => {
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(OFFICE);
  });

  test('ไม่แสดงว่าสำเร็จจนกว่า Backend ยืนยัน แล้วแสดงเลขอ้างอิง', async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const st = await installMock(page, {
      recordHandler: async (body, route) => {
        await gate;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, code: 'RECORDED', event: eventFor(body) }) });
      },
    });
    await login(page);
    await page.getByTestId('btn-check-in').click();
    await expect(page.getByText('กำลังส่งข้อมูลไปยังเซิร์ฟเวอร์')).toBeVisible();
    await expect(page.getByTestId('receipt')).toHaveCount(0);
    release();
    await expect(page.getByTestId('receipt-ref')).toHaveText('PKSA-20261207-000123');
    await expect(page.getByTestId('receipt')).toContainText('ในสำนักงาน');
    const call = st.recordCalls[0];
    expect(call.p_event_type).toBe('CHECK_IN');
    expect(call.p_latitude).toBeCloseTo(14.9213, 4);
    expect(call.p_accuracy).toBe(15);
    expect(call.p_idempotency_key).toMatch(/^[0-9a-f-]{32,36}$/);
  });

  test('ผู้ใช้ปฏิเสธ GPS → ข้อความแนะนำ และลิงก์ยื่นคำขอลงเวลาด้วยเหตุจำเป็น', async ({ page, context }) => {
    await context.clearPermissions();
    const st = await installMock(page);
    await login(page);
    await page.getByTestId('btn-check-in').click();
    const msg = page.getByTestId('attendance-message');
    await expect(msg).toHaveAttribute('data-code', 'PERMISSION_DENIED');
    await expect(msg.getByRole('link', { name: 'ยื่นคำขอลงเวลาด้วยเหตุจำเป็น' })).toBeVisible();
    expect(st.recordCalls).toHaveLength(0);
  });

  test('พิกัดคลาดเคลื่อนสูงทุกครั้ง → ไม่ส่งข้อมูล และแจ้งเกณฑ์', async ({ page }) => {
    // จำลอง GPS ที่คืนค่าความแม่นยำต่ำทันทีทุกครั้ง (Chromium emulation รอ timeout ในการเรียกครั้งถัดไป)
    await page.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = (ok) => ok({ coords: { latitude: 14.9213, longitude: 100.3529, accuracy: 500 }, timestamp: Date.now() } as any);
    });
    const st = await installMock(page);
    await login(page);
    await page.getByTestId('btn-check-in').click();
    await expect(page.getByTestId('attendance-message')).toHaveAttribute('data-code', 'ACCURACY_TOO_LOW', { timeout: 20_000 });
    await expect(page.getByTestId('attendance-message')).toContainText('เกณฑ์ 100 ม.');
    expect(st.recordCalls).toHaveLength(0);
  });

  test('อินเทอร์เน็ตขัดข้องระหว่างบันทึก → ส่งซ้ำด้วยคีย์เดิม (ไม่บันทึกซ้ำ)', async ({ page }) => {
    let n = 0;
    const st = await installMock(page, {
      recordHandler: async (body, route) => {
        n++;
        if (n === 1) return route.abort('internetdisconnected');
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, code: 'REPLAYED', event: eventFor(body) }) });
      },
    });
    await login(page);
    await page.getByTestId('btn-check-in').click();
    await expect(page.getByTestId('attendance-message')).toContainText('ยังไม่ทราบผลการบันทึก');
    await page.getByRole('button', { name: 'ส่งอีกครั้ง' }).click();
    await expect(page.getByTestId('receipt')).toBeVisible();
    expect(st.recordCalls).toHaveLength(2);
    expect(st.recordCalls[1].p_idempotency_key).toBe(st.recordCalls[0].p_idempotency_key);
  });

  test('อยู่นอกสำนักงาน → Backend ขอประเภทภารกิจ → แสดงช่องรายละเอียด', async ({ page }) => {
    await installMock(page, {
      recordHandler: (_b, route) => route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: false, code: 'WORK_TYPE_REQUIRED', message: 'ท่านอยู่นอกสำนักงาน กรุณาเลือกประเภทการปฏิบัติราชการและระบุรายละเอียด' }) }),
    });
    await login(page);
    await page.getByTestId('btn-check-in').click();
    await expect(page.getByTestId('attendance-message')).toHaveAttribute('data-code', 'WORK_TYPE_REQUIRED');
    await expect(page.getByLabel(/รายละเอียดภารกิจ/)).toBeVisible();
    await expect(page.getByLabel('ประเภทการปฏิบัติราชการ')).toHaveValue('AUDIT_FIELD');
    await expect(page.getByTestId('receipt')).toHaveCount(0);
  });

  test('Offline → แสดงสถานะและปิดปุ่มลงเวลา', async ({ page, context }) => {
    await installMock(page);
    await login(page);
    await expect(page.getByTestId('btn-check-in')).toBeEnabled();
    await context.setOffline(true);
    await expect(page.locator('.offline-bar')).toBeVisible();
    await expect(page.getByTestId('btn-check-in')).toBeDisabled();
    await context.setOffline(false);
    await expect(page.getByTestId('btn-check-in')).toBeEnabled();
  });

  test('ยังไม่รับทราบ Privacy Notice → พาไปหน้าประกาศก่อน', async ({ page }) => {
    await installMock(page, { privacyAck: false });
    await login(page);
    await page.getByTestId('btn-check-in').click();
    await expect(page.getByRole('heading', { name: /ประกาศความเป็นส่วนตัว/ })).toBeVisible();
    await page.getByTestId('ack-privacy').click();
    await expect(page.getByTestId('btn-check-in')).toBeVisible();
  });
});

test.describe('สิทธิ์และ PWA', () => {
  test('พนักงานทั่วไปไม่เห็นเมนู Dashboard/ตั้งค่า และเข้าหน้าตรงไม่ได้', async ({ page }) => {
    await installMock(page);
    await login(page);
    await expect(page.getByRole('link', { name: 'ลงเวลา', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Dashboard' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'ตั้งค่าระบบ' })).toHaveCount(0);
    await page.goto('./#/dashboard');
    await expect(page.getByText('ไม่มีสิทธิ์เข้าถึงหน้านี้')).toBeVisible();
  });

  test('Dashboard ผู้อำนวยการ: แตะตัวเลขแล้วแสดงรายชื่อ · แยกรออนุมัติวันนี้/สะสม', async ({ page }) => {
    await installMock(page);
    await login(page, 'director@demo.pksa.invalid');
    await page.getByRole('link', { name: 'Dashboard' }).click();
    await expect(page.locator('[data-kpi="pending_today"] b')).toHaveText('1');
    await expect(page.locator('[data-kpi="pending_total"] b')).toHaveText('4');
    await page.locator('[data-kpi="late"]').click();
    await expect(page.getByTestId('dash-list-title')).toContainText('(1 คน)');
    await expect(page.locator('tbody')).toContainText('สมหญิง');
    await page.locator('[data-kpi="outside_province"]').click();
    await expect(page.locator('tbody')).toContainText('มานะ');
    await expect(page.locator('tbody')).not.toContainText('สมหญิง');
    await page.locator('[data-kpi="not_checked_in"]').click();
    await expect(page.locator('tbody')).toContainText('ปิติ');
  });

  test('T035: พิกัดสำนักงานยังไม่ยืนยัน / ไม่มีขอบเขตจังหวัด → แจ้งเตือนชัดเจน และผู้อำนวยการมีลิงก์ไปยืนยัน', async ({ page }) => {
    await installMock(page, { officeSetup: { confirmed: false, pending: 1, boundary: false } });
    await login(page, 'director@demo.pksa.invalid');
    const w = page.getByTestId('setup-warning');
    await expect(w).toContainText('ยังไม่มีพิกัดสำนักงานที่ผู้อำนวยการยืนยัน');
    await expect(w).toContainText('ยังไม่ได้นำเข้าขอบเขตจังหวัด');
    await expect(w.getByRole('link', { name: 'ไปยืนยันพิกัดสำนักงาน' })).toBeVisible();
  });

  test('Director เห็นเมนู อนุมัติ และ Dashboard', async ({ page }) => {
    await installMock(page);
    await login(page, 'director@demo.pksa.invalid');
    await expect(page.getByRole('link', { name: 'อนุมัติ' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Dashboard' })).toBeVisible();
  });

  test('มี Web App Manifest, ไอคอน, version.json และ Service Worker ลงทะเบียนสำเร็จ', async ({ page, request }) => {
    await installMock(page);
    await page.goto('./');
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
    const m = await (await request.get(manifestHref!.startsWith('/') ? manifestHref! : `/PK-SMART-ATTENDANCE/${manifestHref}`)).json();
    expect(m.short_name).toBe('PK-SA');
    expect(m.display).toBe('standalone');
    expect(m.icons.map((i: any) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    const v = await (await request.get('/PK-SMART-ATTENDANCE/version.json')).json();
    expect(v.version).toBe('1.0.1');
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    expect(scope).toContain('/PK-SMART-ATTENDANCE/');
    const sw = await (await request.get('/PK-SMART-ATTENDANCE/sw.js')).text();
    expect(sw).toContain("const VERSION = '1.0.1+");
  });

  test('หน้าเว็บมี Content-Security-Policy ที่จำกัดปลายทาง', async ({ page }) => {
    await installMock(page);
    await page.goto('./');
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain('https://e2e-mock.supabase.co');
  });
});

// ลิงก์จากอีเมลของ Supabase Auth: เชิญบุคลากร (implicit — โทเคนใน #fragment) / ลิงก์หมดอายุ / รีเซ็ตรหัสผ่าน (PKCE ?code=)
// ข้อบกพร่องเดิม: client ตั้ง flowType 'pkce' → supabase-js ปฏิเสธลิงก์เชิญแบบ implicit ("Not a valid PKCE flow url")
//   ผู้ถูกเชิญจึงเข้าสู่ระบบ/ตั้งรหัสผ่านไม่ได้ และโทเคนค้างอยู่ในแถบที่อยู่
import { expect, test } from '@playwright/test';
import { USERS, fakeJwt, installMock } from './mock';

const INVITED = 'staff1@demo.pksa.invalid';
const tokens = (type: string) => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `access_token=${fakeJwt(USERS[INVITED].id)}&expires_at=${exp}&expires_in=3600&refresh_token=r-invite&token_type=bearer&type=${type}`;
};

for (const [name, hash] of [
  ['GoTrue แทนที่ fragment ด้วยโทเคน', () => `#${tokens('invite')}`],
  ['GoTrue ต่อโทเคนหลัง #/set-password', () => `#/set-password#${tokens('invite')}`],
] as const) {
  test(`ลิงก์เชิญ (${name}) → หน้า "ตั้งรหัสผ่านใหม่" และลบโทเคนออกจากแถบที่อยู่`, async ({ page }) => {
    await installMock(page, { user: { ...USERS[INVITED], email: INVITED } });
    await page.goto(`./${hash()}`);
    await expect(page.getByRole('heading', { name: 'ตั้งรหัสผ่านใหม่' })).toBeVisible();
    expect(page.url()).not.toContain('access_token');
    expect(page.url()).not.toContain('refresh_token');
    await page.fill('#p1', 'NewPass-2026x'); await page.fill('#p2', 'NewPass-2026x');
    await page.getByRole('button', { name: 'บันทึกรหัสผ่าน' }).click();
    await expect(page.getByText('ตั้งรหัสผ่านใหม่เรียบร้อย')).toBeVisible();
  });
}

test('ลิงก์รีเซ็ตรหัสผ่านแบบ implicit (type=recovery) → หน้า "ตั้งรหัสผ่านใหม่"', async ({ page }) => {
  await installMock(page, { user: { ...USERS[INVITED], email: INVITED } });
  await page.goto(`./#${tokens('recovery')}`);
  await expect(page.getByRole('heading', { name: 'ตั้งรหัสผ่านใหม่' })).toBeVisible();
  expect(page.url()).not.toContain('access_token');
});

test('ลิงก์หมดอายุ/ถูกใช้แล้ว → หน้าเข้าสู่ระบบพร้อมคำแนะนำ (ไม่ค้างหน้าว่าง)', async ({ page }) => {
  await installMock(page);
  await page.goto('./#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  await expect(page.getByRole('button', { name: 'เข้าสู่ระบบ' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('ลิงก์');
  expect(page.url()).not.toContain('error_description');
});

test('ลิงก์รีเซ็ตแบบ PKCE เปิดในเบราว์เซอร์อื่น (แลก code ไม่สำเร็จ) → แจ้งให้ขอลิงก์ใหม่บนเครื่องเดียวกัน', async ({ page }) => {
  await installMock(page);
  await page.goto('./?code=00000000-0000-4000-8000-000000000000#/set-password');
  await expect(page.getByRole('button', { name: 'เข้าสู่ระบบ' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('ลืมรหัสผ่าน');
  expect(page.url()).not.toContain('code=');
});

test.describe('MFA ตอนเข้าสู่ระบบ (UAT U10)', () => {
  const FACTORS = [{ id: 'f-main', friendly_name: 'โทรศัพท์', factor_type: 'totp', status: 'verified' }, { id: 'f-backup', friendly_name: 'แท็บเล็ต', factor_type: 'totp', status: 'verified' }];
  const aalJwt = (sub: string, aal: string) => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, role: 'authenticated', aal, amr: [{ method: 'password', timestamp: 1 }], exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
  };
  test('บัญชีที่ตั้ง MFA แล้ว: รหัสผ่านถูก → ต้องกรอกรหัส 6 หลัก (เลือกอุปกรณ์สำรองได้) · รหัสผิดเข้าไม่ได้ · รหัสถูกเข้าหน้าหลัก', async ({ page }) => {
    const st = await installMock(page);
    const u = USERS['director@demo.pksa.invalid'];
    const user = { id: u.id, aud: 'authenticated', role: 'authenticated', email: 'director@demo.pksa.invalid', factors: FACTORS, app_metadata: {}, user_metadata: {} };
    let verifiedWith = '';
    await page.route('https://e2e-mock.supabase.co/auth/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname;
      const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (p === '/auth/v1/token') {
        st.user = { ...u, email: user.email };
        return json(200, { access_token: aalJwt(u.id, 'aal1'), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user });
      }
      if (p === '/auth/v1/user') return json(200, user);
      if (p === '/auth/v1/factors') return json(200, { all: FACTORS, totp: FACTORS });
      if (/\/factors\/[^/]+\/challenge$/.test(p)) return json(200, { id: 'ch1', type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 });
      if (/\/factors\/[^/]+\/verify$/.test(p)) {
        const body = route.request().postDataJSON();
        if (body.code !== '123456') return json(422, { code: 422, error_code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' });
        verifiedWith = p.split('/')[4];
        return json(200, { access_token: aalJwt(u.id, 'aal2'), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r2', user });
      }
      return route.fallback();
    });
    await page.goto('./');
    await page.getByLabel('อีเมล').fill(user.email);
    await page.getByLabel('รหัสผ่าน').fill('Demo-Pass-2026');
    await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
    await expect(page.getByRole('heading', { name: 'ยืนยันตัวตนสองขั้น (MFA)' })).toBeVisible();
    await expect(page.getByTestId('btn-check-in')).toHaveCount(0);
    await page.getByLabel('อุปกรณ์').selectOption('f-backup');
    await page.getByLabel('รหัส 6 หลัก').fill('000000');
    await page.getByRole('button', { name: 'ยืนยัน' }).click();
    await expect(page.getByRole('alert')).toContainText('รหัสยืนยันไม่ถูกต้อง');
    await page.getByLabel('รหัส 6 หลัก').fill('123456');
    await page.getByRole('button', { name: 'ยืนยัน' }).click();
    await expect(page.getByTestId('btn-check-in')).toBeVisible();
    expect(verifiedWith).toBe('f-backup');
  });
});

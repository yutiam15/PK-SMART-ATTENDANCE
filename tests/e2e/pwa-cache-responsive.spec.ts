// ข้อ 4: Service Worker / Cache หลัง Login จริง และการแสดงผลบนหน้าจอขนาดต่าง ๆ
// หมายเหตุ: จำลองขนาดหน้าจอด้วย Chromium (ไม่ใช่ Safari/Samsung Internet จริง) — ต้องทำ UAT บนอุปกรณ์จริงเพิ่ม
import { expect, test, type Page } from '@playwright/test';
import { eventFor, installMock, login } from './mock';

const OFFICE = { latitude: 14.9213, longitude: 100.3529, accuracy: 15 };

async function cacheSnapshot(page: Page) {
  return page.evaluate(async () => {
    const out: { cache: string; url: string; method: string }[] = [];
    for (const name of await caches.keys()) {
      const c = await caches.open(name);
      for (const r of await c.keys()) out.push({ cache: name, url: r.url, method: r.method });
    }
    const ls = Object.keys(localStorage).map((k) => [k, localStorage.getItem(k) ?? '']);
    const ss = Object.keys(sessionStorage).map((k) => [k, sessionStorage.getItem(k) ?? '']);
    const idb = (indexedDB as any).databases ? (await (indexedDB as any).databases()).map((d: any) => d.name) : [];
    return { entries: out, ls, ss, idb };
  });
}

test.describe('Service Worker และ Cache หลังเข้าสู่ระบบ', () => {
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(OFFICE);
  });

  test('หลัง Login → ลงเวลา → Dashboard → รายงาน: Cache มีเฉพาะไฟล์ Static ของแอป ไม่มี API/ข้อมูลบุคคล/พิกัด', async ({ page, baseURL }) => {
    await installMock(page, {
      recordHandler: (body, route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, code: 'RECORDED', event: eventFor(body) }) }),
    });
    await page.goto('./');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();   // ให้ Service Worker ควบคุมหน้า (เหมือนผู้ใช้เปิดแอปครั้งที่สอง)
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

    await login(page, 'director@demo.pksa.invalid');
    await page.getByTestId('btn-check-in').click();
    await expect(page.getByTestId('receipt-ref')).toHaveText('PKSA-20261207-000123');
    await page.getByRole('link', { name: 'Dashboard' }).click();
    await expect(page.locator('[data-kpi="pending_today"] b')).toHaveText('1');
    await page.getByRole('link', { name: 'รายงาน' }).first().click();
    await expect(page).toHaveURL(/reports/);
    await page.getByRole('link', { name: 'บัญชีของฉัน' }).first().click().catch(() => {});

    const snap = await cacheSnapshot(page);
    const origin = new URL(baseURL!).origin;
    expect(snap.entries.length).toBeGreaterThan(0);
    for (const e of snap.entries) {
      expect(e.cache).toMatch(/^pksa-static-1\.0\.1\+/);
      expect(e.method).toBe('GET');
      expect(e.url.startsWith(`${origin}/PK-SMART-ATTENDANCE/`), e.url).toBe(true);
      expect(e.url, e.url).not.toMatch(/supabase|\/rest\/v1|\/auth\/v1|\/functions\/v1|version\.json|sw\.js|tile\.openstreetmap/);
      const path = new URL(e.url).pathname;
      expect(path, path).toMatch(/(\/|index\.html|\.(js|css|woff2?|ttf|png|svg|webp|ico|webmanifest))$/);
    }
    // เนื้อหา HTML ที่ cache ไว้ไม่มีข้อมูลบุคลากร/พิกัด
    const html = await page.evaluate(async () => { const r = await caches.match('index.html'); return r ? r.text() : ''; });
    expect(html).not.toMatch(/ผู้อำนวยการ|14\.9213|PKSA-2026/);
    // ที่เก็บในเบราว์เซอร์: มีเฉพาะ session ของ Supabase Auth — ไม่มีพิกัด/เลขอ้างอิง/รายชื่อ
    const stored = JSON.stringify([snap.ls, snap.ss]);
    expect(stored).not.toMatch(/14\.9213|100\.3529|PKSA-2026|สมหญิง|มานะ|ปิติ/);
    // คำสั่ง 029: อนุญาตเฉพาะ IndexedDB 'pksa-device' ที่เก็บกุญแจประจำเครื่องชนิดคัดลอกออกไม่ได้ (ไม่มีข้อมูลบุคคล/พิกัด)
    expect(snap.idb.filter((n: string) => n !== 'pksa-device')).toEqual([]);
    if (snap.idb.includes('pksa-device')) {
      const content = await page.evaluate(() => new Promise<unknown>((ok) => {
        const r = indexedDB.open('pksa-device', 1);
        r.onsuccess = () => { const all = r.result.transaction('keys').objectStore('keys').getAll(); all.onsuccess = () => ok((all.result as { privateKey?: CryptoKey }[]).map((v) => ({ fields: Object.keys(v).sort(), privExtractable: v.privateKey?.extractable }))); };
        r.onerror = () => ok('ERR');
      }));
      expect(Array.isArray(content) ? content.every((c: { fields: string[]; privExtractable: boolean }) => c.fields.every((f) => ['privateKey', 'spki', 'created'].includes(f)) && c.privExtractable === false) : false).toBe(true);
    }
    test.info().attach('cache-entries.json', { body: JSON.stringify(snap.entries, null, 2), contentType: 'application/json' });
    test.info().attach('storage-keys.json', { body: JSON.stringify({ localStorage: snap.ls.map(([k]) => k), sessionStorage: snap.ss.map(([k]) => k), indexedDB: snap.idb }), contentType: 'application/json' });
  });

  test('Logout แล้ว: ไม่มี session ค้างใน localStorage', async ({ page }) => {
    await installMock(page);
    await login(page);
    await expect(page.getByTestId('btn-check-in')).toBeVisible();
    await page.getByRole('link', { name: 'บัญชีของฉัน' }).first().click();
    await page.getByRole('button', { name: /ออกจากระบบ/ }).first().click();
    await expect(page.getByLabel('อีเมล')).toBeVisible();
    const ls = await page.evaluate(() => Object.keys(localStorage).filter((k) => /auth|sb-/.test(k) && (localStorage.getItem(k) ?? '').includes('access_token')));
    expect(ls).toEqual([]);
  });
});

// อุปกรณ์เป้าหมายของ UAT (ขนาด CSS pixel โดยประมาณ)
const SCREENS = [
  { name: 'samsung-s25-ultra', width: 412, height: 915, mobile: true },
  { name: 'iphone', width: 390, height: 844, mobile: true },
  { name: 'android-tablet', width: 800, height: 1280, mobile: true },
  { name: 'ipad', width: 820, height: 1180, mobile: true },
  { name: 'windows-notebook', width: 1366, height: 768, mobile: false },
];
const PAGES = ['ลงเวลา', 'ประวัติของฉัน', 'คำขอแก้ไข', 'อนุมัติ', 'Dashboard', 'รายงาน', 'ตั้งค่าระบบ', 'บัญชีของฉัน'];

for (const s of SCREENS) {
  test.describe(`การแสดงผล ${s.name} (${s.width}×${s.height})`, () => {
    test.use({ viewport: { width: s.width, height: s.height }, isMobile: s.mobile, hasTouch: s.mobile, deviceScaleFactor: 1 });
    test('ทุกเมนูหลักไม่ต้องเลื่อนแนวนอน และปุ่มลงเวลาอยู่ในจอ', async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'รันครั้งเดียวต่อขนาดจอ');
      await installMock(page);
      await login(page, 'director@demo.pksa.invalid');
      await expect(page.getByTestId('btn-check-in')).toBeVisible();
      const box = await page.getByTestId('btn-check-in').boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(s.width);
      const overflow: string[] = [];
      for (const name of PAGES) {
        await page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name, exact: true }).click();
        await page.waitForTimeout(400);
        const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
        if (w.sw > w.cw + 1) overflow.push(`${name}: ${w.sw}>${w.cw}`);
        if (await page.getByText('หน้านี้เกิดข้อผิดพลาด').count()) overflow.push(`${name}: หน้าแสดงข้อผิดพลาด`);
        if (name === 'Dashboard' || name === 'รายงาน') await page.screenshot({ path: `docs/test-evidence/v1.0.1/screens/${s.name}-${name === 'Dashboard' ? 'dashboard' : 'reports'}.png`, fullPage: false });
      }
      await page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name: 'ลงเวลา', exact: true }).click();
      await page.screenshot({ path: `docs/test-evidence/v1.0.1/screens/${s.name}-home.png` });
      expect(overflow).toEqual([]);
    });
  });
}

test.describe('ความทนทานของหน้าจอ', () => {
  test('หน้าอนุมัติได้ผลลัพธ์ผิดรูปแบบ → แสดงข้อความ ไม่ล้ม · เปลี่ยนเมนูแล้วหน้าอื่นใช้ได้ตามปกติ', async ({ page }) => {
    await installMock(page);
    await page.route('https://e2e-mock.supabase.co/rest/v1/rpc/list_pending_approvals', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'X', message: 'ทดสอบข้อผิดพลาด' }) }));
    await login(page, 'director@demo.pksa.invalid');
    const nav = page.getByRole('navigation', { name: 'เมนูหลัก' });
    await nav.getByRole('link', { name: 'อนุมัติ', exact: true }).click();
    await expect(page.getByText('ทดสอบข้อผิดพลาด')).toBeVisible();
    await expect(page.getByText('หน้านี้เกิดข้อผิดพลาด')).toHaveCount(0);
    await nav.getByRole('link', { name: 'Dashboard', exact: true }).click();
    await expect(page.locator('[data-kpi="pending_today"] b')).toHaveText('1');
  });
});

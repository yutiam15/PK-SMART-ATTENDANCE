// จำลองผู้ใช้ที่เคยเปิด v1.0.0 (Demo · มี Service Worker + cache) → Deploy v1.0.1 → ออฟไลน์ → Rollback กลับ v1.0.0
// ใช้: V100_ROOT=<โฟลเดอร์ที่มี PK-SMART-ATTENDANCE/ ของ v1.0.0> V101_ROOT=<โฟลเดอร์ของ build v1.0.1> node scripts/pwa-upgrade-test.mjs
//   (v1.0.0 = สำเนาเว็บ Production เดิม · v1.0.1 = npx vite build --outDir <V101_ROOT>/PK-SMART-ATTENDANCE โดยตั้ง VITE_BASE_PATH=/PK-SMART-ATTENDANCE/)
const V100 = process.env.V100_ROOT || '/var/tmp/v100', V101 = process.env.V101_ROOT || '/var/tmp/pksa-dist';
/* global caches, document -- โค้ดใน pg.evaluate() ทำงานในเบราว์เซอร์ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
let ROOT = V100;
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.ttf': 'font/ttf' };
// จำลอง GitHub Pages: Cache-Control max-age=600 ทุกไฟล์
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'max-age=600' }); fs.createReadStream(f).pipe(r); }).listen(4174);
const URL_ = 'http://localhost:4174/PK-SMART-ATTENDANCE/';
(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'pw-upgrade-')), { executablePath: process.env.PW_CHROMIUM || undefined, viewport: { width: 412, height: 915 } });
  const pg = ctx.pages()[0] || await ctx.newPage();
  const state = async (label) => {
    const t = await pg.locator('body').innerText();
    const v = (t.match(/v1\.0\.[01]/) || ['?'])[0];
    const caches_ = await pg.evaluate(async () => (await caches.keys()));
    const sw = await pg.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL ? 'active' : 'none');
    const scripts = await pg.evaluate(() => [...document.scripts].map((x) => x.src.split('/').pop()).join(','));
    const row = { step: label, scripts, version_shown: v, demo_ribbon: /DEMO|ระบบสาธิต/.test(t), login_page: t.includes('เข้าสู่ระบบ'), sw, caches: caches_ };
    console.log(JSON.stringify(row)); return row;
  };
  await pg.goto(URL_, { waitUntil: 'networkidle' }); await pg.waitForTimeout(1500); await pg.reload({ waitUntil: 'networkidle' });
  const a = await state('1. ผู้ใช้เปิด v1.0.0 (Production ปัจจุบัน) · SW ติดตั้ง + cache');
  ROOT = V101;  // Deploy v1.0.1
  await pg.reload({ waitUntil: 'networkidle' });
  const b = await state('2. หลัง Deploy v1.0.1 → เปิดแอปครั้งแรก (reload ปกติ)');
  await pg.waitForTimeout(1500);
  await pg.goto('about:blank'); await pg.goto(URL_, { waitUntil: 'networkidle' });
  const c = await state('3. ปิดแล้วเปิดแอปใหม่ (navigation ปกติ ไม่ใช่ reload)');
  await ctx.setOffline(true);
  await pg.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await pg.waitForTimeout(1500);
  const d = await state('4. ออฟไลน์ (ไม่มีอินเทอร์เน็ต)');
  await ctx.setOffline(false);
  ROOT = V100;  // Rollback หน้าเว็บ
  await pg.reload({ waitUntil: 'networkidle' }); await pg.waitForTimeout(1000); await pg.reload({ waitUntil: 'networkidle' });
  const e = await state('5. Rollback หน้าเว็บกลับ v1.0.0');
  await ctx.close(); srv.close();
  const ok = a.version_shown === 'v1.0.0' && b.version_shown === 'v1.0.1' && !b.demo_ribbon && c.version_shown === 'v1.0.1' && !c.demo_ribbon && d.version_shown === 'v1.0.1' && !d.demo_ribbon && e.version_shown === 'v1.0.0';
  process.exitCode = ok ? 0 : 1;
  console.log(ok ? 'RESULT: PASS — หลัง Deploy ผู้ใช้เดิมได้ v1.0.1 ทันที ไม่ค้างหน้า Demo · Rollback ได้' : 'RESULT: FAIL');
})();

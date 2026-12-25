// ทดสอบ build VIP Demo ในเบราว์เซอร์ (Chromium จำลองจอ Samsung S25 Ultra) — ผลเป็น "ผลจำลอง" ไม่ใช่ผลบนเครื่องจริง
// ใช้: VIP_URL=<url ลงท้าย /> VIP_CODE=<รหัสเชิญ> S=<ที่เก็บภาพ> node scripts/vipdemo-smoke.mjs
// ตรวจ: ข้อความระบบทดลองทุกหน้า · ไม่มีการเชื่อมต่อออกนอก origin · ลงเวลา/Dashboard/อนุมัติ/รายงาน/ใบลา/Audit · รหัสผิด/เพิกถอน/หมดอายุ/ปิดระบบ → เข้าไม่ได้
//      · หมดอายุ/เพิกถอนระหว่างใช้งาน → ออกจากระบบ · Service Worker/Cache/IndexedDB/localStorage แยกจากระบบจริง
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
const BANNER = 'ระบบทดลอง — ข้อมูลจำลอง ไม่ใช่ข้อมูลการปฏิบัติราชการจริง';
const base = process.env.VIP_URL || 'http://localhost:8766/pksa-vip-demo/';
const code = process.env.VIP_CODE;
const S = process.env.S || '.';
if (!code) { console.error('ต้องกำหนด VIP_CODE'); process.exit(2); }
let fails = 0;
const ok = (cond, m) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${m}`); if (!cond) fails++; };
(async () => {
  const exe = process.env.PW_CHROMIUM_PATH ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
  const b = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await b.newContext({ viewport: { width: 384, height: 832 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'th-TH', timezoneId: 'Asia/Bangkok',
    userAgent: 'Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36' });
  const page = await ctx.newPage();
  await page.clock.install();   // ควบคุมเวลาเพื่อทดสอบหมดอายุ/รอบตรวจซ้ำ (เดินตามเวลาจริงจนกว่าจะสั่งเลื่อน)
  const origin = new URL(base).origin;
  const ext = [];
  const tiles = [];
  page.on('request', (r) => { const u = r.url(); if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:')) return; if (/^https:\/\/([a-c]\.)?tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/.test(u) && r.resourceType() === 'image') tiles.push(u); else ext.push(u.slice(0, 80)); });
  await page.route(/tile\.openstreetmap\.org/, (r) => r.abort());   // แผนที่พื้นหลัง (ภาพ) — ไม่ใช่ข้อมูล · ตัดออกในการทดสอบ
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (okf) => okf({ coords: { latitude: 14.5, longitude: 100.6, accuracy: 15 }, timestamp: Date.now() });
    navigator.geolocation.watchPosition = (okf) => { okf({ coords: { latitude: 14.5, longitude: 100.6, accuracy: 15 }, timestamp: Date.now() }); return 1; };
  });
  const banner = async (where) => ok((await page.getByTestId('vip-demo-banner').innerText().catch(() => '')) === BANNER, `ข้อความระบบทดลอง: ${where}`);
  const login = async (email, pw) => { await page.getByLabel('อีเมล').fill(email); await page.getByLabel('รหัสผ่าน').fill(pw); await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click(); };
  const DISC = 'ระบบทดลองส่วนบุคคล ใช้ข้อมูลจำลองเท่านั้น ไม่ใช่ระบบที่หน่วยงานราชการรับรองอย่างเป็นทางการ';
  const AGENCY = /สิงห์บุรี|ตรวจเงินแผ่นดิน|ผตจ|สตจ|นายประยุทธ|SAO Digital Audit/;
  const go = async (h) => { await page.goto(base + '#/' + h); await page.waitForTimeout(700); };
  const ack = async () => { await page.waitForTimeout(500); if (await page.getByTestId('ack-privacy').count()) { await page.getByTestId('ack-privacy').click(); await page.waitForTimeout(500); } };
  const logout = async () => { await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('sb-') || k === 'pksa.vipdemo.v1.session') localStorage.removeItem(k); }); await page.goto(base); await page.waitForTimeout(500); };

  await page.goto(base);
  await page.getByTestId('vip-demo-bar').waitFor();
  await banner('หน้าเข้าสู่ระบบ');
  await page.screenshot({ path: `${S}/vip-0-login.png` });
  await login('vip.director@demo.pksa.invalid', 'VIP-WRONG-CODE');
  await page.waitForTimeout(600);
  ok(/ไม่ถูกต้อง/.test(await page.locator('body').innerText()), 'รหัสเชิญผิด → เข้าไม่ได้');

  // ฝั่งบุคลากร: ลงเวลา
  await login('vip.staff@demo.pksa.invalid', code);
  await page.waitForTimeout(900); await ack(); await go('');
  await banner('หน้าลงเวลา (บุคลากร)');
  await page.getByTestId('btn-check-in').click();
  await page.waitForTimeout(800);
  if (await page.getByTestId('ack-privacy').count()) { await page.getByTestId('ack-privacy').click(); await page.waitForTimeout(600); await go(''); await page.getByTestId('btn-check-in').click(); }
  await page.getByTestId('receipt').waitFor({ timeout: 15000 }).catch(() => {});
  ok(await page.getByTestId('receipt').count() > 0, 'ลงเวลาเข้า (ข้อมูลจำลอง) สำเร็จ · ' + (await page.getByTestId('receipt-ref').innerText().catch(() => '-')));
  await page.screenshot({ path: `${S}/vip-1-checkin.png` });
  await go('admin');   // D4: บัญชีบุคลากรเปิดหน้าผู้ดูแล → ข้อความของระบบทดลอง (ไม่อ้างการตรวจที่ฐานข้อมูล)
  { const t = await page.locator('main').innerText(); ok(/ไม่มีสิทธิ์เข้าถึงหน้านี้/.test(t) && /ระบบทดลองตรวจสิทธิ์ในเบราว์เซอร์ด้วยข้อมูลจำลอง/.test(t) && !/ตรวจสอบที่ฐานข้อมูล/.test(t), 'บัญชีบุคลากรเปิดหน้าผู้ดูแล → ปฏิเสธ พร้อมข้อความของระบบทดลอง (D4)'); }
  await go('');
  await logout();

  // ฝั่งผู้อำนวยการ VIP
  await login('vip.director@demo.pksa.invalid', code);
  await page.waitForTimeout(900); await ack();
  ok(await page.getByTestId('vip-expires').count() === 1, 'แถบแสดงวันสิ้นสุดสิทธิ์: ' + await page.getByTestId('vip-expires').innerText().catch(() => '-'));
  for (const [h, name] of [['dashboard', 'Dashboard'], ['approvals', 'อนุมัติ'], ['reports', 'รายงาน'], ['leave', 'ใบลา'], ['history', 'ประวัติ'], ['corrections', 'คำขอแก้ไข'], ['hr', 'งานบุคคล'], ['admin', 'ตั้งค่า/บุคลากร'], ['ot', 'OT'], ['account', 'บัญชี']]) {
    await go(h); await banner(name);
    const body = await page.locator('body').innerText();
    ok(!/เกิดข้อผิดพลาด|Unexpected Application Error/.test(body), `หน้า ${name} ไม่ error`);
    ok(!AGENCY.test(body), `หน้า ${name} ไม่มีชื่อหน่วยงาน/ตำแหน่งราชการจริง`);
  }
  ok((await page.getByTestId('vip-disclaimer').innerText().catch(() => '')) === DISC && /Prayut Iamsroy/.test(await page.locator('footer').innerText()), 'ส่วนท้าย: เครดิต Prayut Iamsroy + ข้อความระบบทดลองส่วนบุคคล');
  await go('account');
  ok((await page.getByTestId('vip-about').innerText().catch(() => '')).includes(DISC), 'หน้าเกี่ยวกับโปรแกรม: Public Synthetic Demo + ข้อความระบบทดลองส่วนบุคคล');
  await page.goto(base + 'manual.html'); await page.waitForTimeout(500);
  { const m = await page.locator('body').innerText(); ok(m.includes(DISC) && /Prayut Iamsroy/.test(m) && !AGENCY.test(m), 'คู่มือ: มีข้อความระบบทดลองส่วนบุคคล + เครดิต · ไม่มีชื่อหน่วยงานจริง'); }
  await go('dashboard');
  const dash = await page.locator('main').innerText();
  ok(/DEMO-001|กานดา/.test(dash) && !/หน่วยงานอื่น/.test(dash), 'Dashboard: มีบุคลากรจำลอง ไม่มีข้อมูลหน่วยงานอื่น');
  await page.screenshot({ path: `${S}/vip-2-dashboard.png`, fullPage: true });

  await go('approvals');
  const approveBtn = page.getByRole('button', { name: /^อนุมัติ/ }).first();
  const nBefore = await page.getByRole('button', { name: /^อนุมัติ/ }).count();
  ok(nBefore > 0, `รายการรออนุมัติ: ${nBefore} ปุ่ม`);
  await page.screenshot({ path: `${S}/vip-3-approvals.png`, fullPage: true });
  if (nBefore) { await approveBtn.click(); await page.waitForTimeout(800); }
  ok(/อนุมัติแล้ว|สำเร็จ/.test(await page.locator('body').innerText()), 'อนุมัติคำขอ (ข้อมูลจำลอง)');

  await go('reports');
  await page.getByRole('button', { name: /แสดงรายงาน|ดูรายงาน|สร้างรายงาน/ }).first().click().catch(() => {});
  await page.waitForTimeout(900);
  const rep = await page.locator('main').innerText();
  ok(rep.includes(BANNER) || rep.includes('ข้อมูลจำลอง'), 'รายงานระบุว่าเป็นข้อมูลจำลองในหัวรายงาน');
  await page.screenshot({ path: `${S}/vip-4-report.png`, fullPage: true });

  await go('leave');
  ok(/ข้อมูลสมมติ/.test(await page.locator('main').innerText()), 'ใบลารอพิจารณา (ข้อมูลสมมติ) แสดง');

  await go('admin');
  const adm = await page.locator('main').innerText();
  ok(/VIP_LOGIN/.test(adm) && /ATTENDANCE_RECORDED/.test(adm), 'Audit Log ของ Demo บันทึกการเข้าใช้/ลงเวลา');
  ok(await page.locator('table input[type=checkbox]').count() === 0, 'ตารางบุคลากรไม่มีตัวเลือกกำหนดสิทธิ์ (ไม่มีเมนูผู้ดูแลระบบ)');
  await page.getByRole('button', { name: 'บันทึกการตั้งค่า' }).click(); await page.waitForTimeout(700);
  ok(/ปิดในระบบทดลอง ไม่ส่งพิกัดออกภายนอก ไม่ใช่ระบบขัดข้อง/.test(await page.getByTestId('vip-geocode-off').innerText().catch(() => '')), 'ตั้งค่า: ค้นชื่อสถานที่แจ้งว่าปิดในระบบทดลอง (ไม่ใช่ระบบขัดข้อง)');
  ok(/VIP_FORBIDDEN|เปลี่ยนค่าระบบไม่ได้/.test(await page.locator('main').innerText()), 'กดบันทึกค่าระบบ → ถูกปฏิเสธ (VIP_FORBIDDEN)');
  await page.screenshot({ path: `${S}/vip-5-admin.png`, fullPage: true });

  // หมดอายุระหว่างใช้งาน (เดินนาฬิกาเบราว์เซอร์ไป 31 วัน) → ถูกออกจากระบบ
  await page.clock.fastForward(31 * 864e5);
  await go('dashboard'); await page.waitForTimeout(1200);
  ok(await page.getByLabel('อีเมล').count() > 0 && await page.getByTestId('vip-ended').count() === 1, 'ครบ 30 วันระหว่างใช้งาน → ถูกออกจากระบบ พร้อมข้อความแจ้ง');
  await page.clock.setSystemTime(Date.now());
  await logout();
  // ไฟล์สิทธิ์ (vip-grants.json) ถูกแก้: เพิกถอน / หมดอายุ / ปิดทั้งระบบ → เข้าใหม่ไม่ได้
  // ไฟล์สิทธิ์ต้นฉบับอ่านผ่านเบราว์เซอร์ (ใช้เครือข่ายเดียวกับหน้าเว็บ) แล้วตอบกลับฉบับที่แก้ — ไม่แก้ไฟล์บนเว็บไซต์
  const original = await page.evaluate(async (u) => (await fetch(u + 'vip-grants.json?t=' + Date.now(), { cache: 'no-store' })).text(), base);
  const grantsAs = async (f) => { await page.unroute(/vip-grants\.json/); await page.route(/vip-grants\.json/, async (r) => { const j = JSON.parse(original); f(j); await r.fulfill({ json: j }); }); };
  for (const [name, f, re] of [
    ['เพิกถอนรหัส', (j) => j.grants.forEach((g) => { g.revoked_at = new Date().toISOString(); }), /เพิกถอน/],
    ['รหัสหมดอายุ', (j) => j.grants.forEach((g) => { g.issued_at = new Date(Date.now() - 31 * 864e5).toISOString(); g.expires_at = new Date(Date.now() - 864e5).toISOString(); }), /หมดอายุ/],
    ['ปิดระบบทดลองทั้งหมด (enabled=false)', (j) => { j.enabled = false; }, /ปิดระบบทดลอง/],
  ]) {
    await grantsAs(f); await go(''); await login('vip.director@demo.pksa.invalid', code); await page.waitForTimeout(800);
    ok(re.test(await page.locator('body').innerText()) && await page.getByLabel('อีเมล').count() > 0, `${name} → เข้าไม่ได้ พร้อมข้อความ`);
  }
  await page.unroute(/vip-grants\.json/);
  // เพิกถอนระหว่างใช้งาน: เข้าได้ → ไฟล์ถูกแก้ → ภายในรอบตรวจ 5 นาทีถูกออกจากระบบ
  await login('vip.director@demo.pksa.invalid', code); await page.waitForTimeout(900); await ack();
  ok(await page.getByTestId('vip-expires').count() === 1, 'เข้าใหม่ได้เมื่อสิทธิ์ปกติ');
  await grantsAs((j) => j.grants.forEach((g) => { g.revoked_at = new Date().toISOString(); }));
  await page.clock.fastForward(6 * 60e3);
  await go('dashboard'); await page.waitForTimeout(1200);
  ok(await page.getByLabel('อีเมล').count() > 0 && await page.getByTestId('vip-ended').count() === 1, 'เพิกถอนระหว่างใช้งาน → ถูกออกจากระบบภายในรอบตรวจ พร้อมข้อความแจ้ง');
  await page.unroute(/vip-grants\.json/);

  // Service Worker / Cache / Storage (ป้องกันผลกระทบข้ามระบบ)
  const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker?.getRegistrations?.() ?? []; return { scopes: r.map((x) => x.scope), caches: await globalThis.caches.keys(), idb: (await globalThis.indexedDB.databases?.())?.map((d) => d.name) ?? [], session: Object.keys(sessionStorage) }; });
  ok(sw.scopes.every((x) => x.startsWith(base)), 'Service Worker scope อยู่ใต้ path ของ Demo: ' + (sw.scopes.join(', ') || '(ยังไม่ลงทะเบียน)'));
  ok(sw.caches.every((c) => c.startsWith('pksa-vip-static-')), 'Cache Storage เฉพาะ pksa-vip-static-*: ' + (sw.caches.join(', ') || '(ว่าง)'));
  ok(sw.idb.every((n) => n === 'pksa-vipdemo-device'), 'IndexedDB เฉพาะ pksa-vipdemo-device: ' + (sw.idb.join(', ') || '(ว่าง)'));
  ok(!JSON.stringify(sw).includes('ldtzsacbkaoolyyvfyhw'), 'ไม่มีร่องรอยโปรเจกต์ Supabase จริงใน storage');

  ok(ext.length === 0, `ไม่มีการเชื่อมต่อข้อมูลออกนอก origin (${ext.length})${ext.length ? ': ' + [...new Set(ext)].join(' | ') : ''}`);
  console.log(`INFO ภาพแผนที่พื้นหลัง OpenStreetMap (GET ภาพเท่านั้น ไม่มีข้อมูลบุคคล): ${tiles.length} คำขอ`);
  const ls = await page.evaluate(() => Object.keys(localStorage));
  ok(ls.every((k) => k.startsWith('pksa.vipdemo.') || k.startsWith('pksa-vipdemo') || k.startsWith('sb-vipdemo')) && !ls.some((k) => k.includes('ldtzsacbkaoolyyvfyhw')), 'localStorage: เฉพาะคีย์ของ VIP Demo · ' + ls.join(', '));
  await b.close();
  console.log(fails ? `RESULT: FAIL (${fails})` : 'RESULT: PASS');
  process.exit(fails ? 1 : 0);
})();

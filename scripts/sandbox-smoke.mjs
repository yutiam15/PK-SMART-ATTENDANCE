// ทดสอบ build Sandbox แบบอัตโนมัติ (Chromium จำลอง Samsung S25 Ultra) — ใช้: SBX_URL=<url> S=<ที่เก็บผล> node scripts/sandbox-smoke.mjs
// ผลเป็น "ผลจำลอง" ไม่ใช่ผลบนเครื่องจริง
import { chromium, devices } from 'playwright';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
(async () => {
  const out = [];
  const log = (m) => { out.push(m); console.log(m); };
  const exe = process.env.PW_CHROMIUM_PATH ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
  const b = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await b.newContext({ ...devices['Galaxy S9+'], userAgent: 'Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36', locale: 'th-TH', timezoneId: 'Asia/Bangkok', acceptDownloads: true });
  const page = await ctx.newPage();
  const ext = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.hostname !== 'localhost') ext.push(u.hostname); });
  await page.addInitScript(() => { navigator.geolocation.getCurrentPosition = (_ok, err) => err({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }); });
  const base = process.env.SBX_URL || 'http://localhost:8765/pksa-040-sandbox/';
  await page.goto(base);
  await page.getByTestId('sandbox-bar').waitFor();
  log('1 แถบ SANDBOX แสดง: ' + (await page.getByTestId('sandbox-bar').innerText()).split('\n')[0]);
  const login = async (email) => { await page.getByLabel('อีเมล').fill(email); await page.getByLabel('รหัสผ่าน').fill('Sandbox-2026'); await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click(); };
  await login('staff@sandbox.pksa.invalid');
  // ประกาศความเป็นส่วนตัว (ครั้งแรก)
  await page.waitForTimeout(800);
  if (page.url().includes('privacy')) { await page.getByRole('button', { name: /รับทราบ/ }).click(); await page.goto(base + '#/'); }
  await page.getByTestId('btn-check-in').click();
  await page.waitForTimeout(600);
  if (page.url().includes('privacy')) { await page.getByRole('checkbox').first().check().catch(() => {}); await page.getByRole('button', { name: /รับทราบ|ยอมรับ/ }).click(); await page.waitForTimeout(500); await page.goto(base + '#/'); await page.getByTestId('btn-check-in').click(); }
  await page.getByTestId('gps-guidance').waitFor();
  log('2 รหัส: ' + await page.getByTestId('attendance-message').getAttribute('data-code') + ' · คำแนะนำ: ' + (await page.getByTestId('gps-guidance').innerText()).split('\n')[0]);
  await page.getByTestId('btn-gps-fallback').click();
  await page.getByLabel(/เหตุผล\/สถานที่ปฏิบัติงาน/).fill('ทดสอบ Sandbox: อยู่ห้องประชุมชั้น 3');
  await page.screenshot({ path: (process.env.S || ".") + '/sbx-1-form.png' });
  // ทดสอบเน็ตหลุด: ออฟไลน์ก่อนส่ง → ปุ่มใช้ไม่ได้
  await ctx.setOffline(true); await page.waitForTimeout(300);
  log('3 ออฟไลน์ ปุ่มส่งใช้ได้? ' + await page.getByTestId('btn-gps-fallback-send').isEnabled());
  await ctx.setOffline(false); await page.waitForTimeout(300);
  await page.getByTestId('btn-gps-fallback-send').click();
  await page.getByTestId('gps-fallback-done').waitFor();
  log('4 ผลยื่น: ' + (await page.getByTestId('gps-fallback-done').innerText()).replace(/\s+/g, ' ').slice(0, 160));
  await page.screenshot({ path: (process.env.S || ".") + '/sbx-2-submitted.png' });
  // ผู้อนุมัติบนเครื่องเดียวกัน
  await page.goto(base + '#/account').catch(() => {});
  await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('sb-')); if (k) localStorage.removeItem(k); const s = JSON.parse(localStorage.getItem('pksa.sandbox.v1')); s.session = null; localStorage.setItem('pksa.sandbox.v1', JSON.stringify(s)); });
  await page.goto(base); await page.reload();
  await login('director@sandbox.pksa.invalid');
  await page.waitForTimeout(800);
  if (page.url().includes('privacy')) { await page.getByRole('button', { name: /รับทราบ/ }).click(); }
  await page.goto(base + '#/approvals');
  const box = page.getByTestId('gps-certify'); await box.waitFor();
  const row = page.locator('tr', { has: box });
  log('5 ปุ่มอนุมัติก่อนรับรองใช้ได้? ' + await row.getByRole('button', { name: 'อนุมัติ', exact: true }).isEnabled());
  await box.getByLabel('เวลารับแจ้งเหตุ (GPS ขัดข้อง)').check();
  await box.getByLabel(/เหตุผลการรับรอง/).fill('ตรวจสอบแล้วว่าปฏิบัติงานอยู่จริง (Sandbox)');
  await box.getByLabel(/หลักฐานที่ใช้ตรวจสอบ/).fill('หัวหน้ากลุ่มยืนยัน (สมมติ)');
  await page.getByTestId('btn-gps-certify').click();
  await page.waitForTimeout(500);
  log('6 เวลาที่รับรอง: ' + await page.getByTestId('gps-certified').innerText());
  await row.getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await page.waitForTimeout(500);
  log('7 ข้อความ: ' + await page.getByRole('status').first().innerText());
  await page.goto(base + '#/dashboard'); await page.waitForTimeout(800);
  log('8 Dashboard ส่วน GPS รอพิจารณา: ' + await page.getByTestId('gps-pending').count() + ' (หลังอนุมัติควรเป็น 0)');
  await page.getByTestId('sandbox-bar').getByRole('button', { name: 'เครื่องมือทดสอบ' }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('sandbox-export').click()]);
  const p = (process.env.S || ".") + '/sbx-evidence.json'; await dl.saveAs(p);
  const j = JSON.parse(readFileSync(p, 'utf8'));
  log('9 ส่งออก: ' + j.kind + ' · log ' + j.log.map((x) => x.action).join(',') + ' · มีคำว่า latitude? ' + JSON.stringify(j).includes('latitude'));
  log('10 คำขอออกนอกเครื่อง: ' + (ext.length ? [...new Set(ext)].join(',') : 'ไม่มี'));
  writeFileSync((process.env.S || ".") + '/sbx-run.txt', out.join('\n') + '\n');
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });

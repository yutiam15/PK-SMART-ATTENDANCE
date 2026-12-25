/* global document, scrollTo, scrollY, innerWidth, innerHeight, getComputedStyle */
// ตรวจ D3: แถบ "ระบบทดลอง" มองเห็นตลอดการเลื่อนหน้า อยู่เหนือแถบหัวแอป ไม่บังเมนู/ปุ่ม · 3 ขนาดจอ (S25 Ultra แนวตั้ง/แนวนอน · Desktop)
// ใช้: VIP_URL=<url ลงท้าย /> VIP_CODE=<รหัสเชิญ> S=<ที่เก็บภาพ> node scripts/vipdemo-layout.mjs
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
const base = process.env.VIP_URL; const code = process.env.VIP_CODE; const S = process.env.S || '.';
let fails = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fails++; };
const exe = process.env.PW_CHROMIUM_PATH ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const b = await chromium.launch(exe ? { executablePath: exe } : {});
for (const [name, vp, mobile] of [['S25 Ultra แนวตั้ง 384×832', { width: 384, height: 832 }, true], ['S25 Ultra แนวนอน 832×384', { width: 832, height: 384 }, true], ['Desktop 1366×768', { width: 1366, height: 768 }, false]]) {
  const ctx = await b.newContext({ viewport: vp, isMobile: mobile, hasTouch: mobile, locale: 'th-TH', timezoneId: 'Asia/Bangkok', geolocation: { latitude: 13, longitude: 101, accuracy: 10 }, permissions: ['geolocation'] });
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.abort());
  const page = await ctx.newPage(); await page.goto(base); await page.waitForTimeout(1200);
  await page.getByLabel('อีเมล').fill('vip.director@demo.pksa.invalid'); await page.getByLabel('รหัสผ่าน').fill(code);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click(); await page.waitForTimeout(1500);
  const ack = page.getByTestId('ack-privacy'); if (await ack.count()) { await ack.click(); await page.waitForTimeout(600); }
  for (const h of ['', 'dashboard', 'approvals', 'reports', 'leave', 'admin', 'account']) {
    await page.goto(base + '#/' + h); await page.waitForTimeout(900);
    for (const y of [400, 100000]) {
      await page.evaluate((v) => scrollTo(0, v), y); await page.waitForTimeout(300);
      const m = await page.evaluate(() => {
        const r = (e) => e?.getBoundingClientRect(); const bar = document.querySelector('[data-testid=vip-demo-bar]'); const hd = document.querySelector('.header');
        const br = r(bar), hr = r(hd); const at = document.elementFromPoint(innerWidth / 2, br.top + br.height / 2);
        // เมนู/ปุ่มที่ติดจอ (sticky/fixed) ต้องไม่ถูกแถบบัง · เนื้อหาปกติเลื่อนผ่านใต้แถบได้ตามปกติเหมือนใต้แถบหัวแอป
        const pinned = (e) => { for (let x = e; x && x !== document.body; x = x.parentElement) { if (x === bar) return false; const p = getComputedStyle(x).position; if (p === 'sticky' || p === 'fixed') return true; } return false; };
        const nav = [...document.querySelectorAll('a, button, input, select')].filter((e) => e.offsetParent && pinned(e)).map(r);
        return { scrollY, barTop: br.top, barH: br.height, barOnTop: !!at?.closest('[data-testid=vip-demo-bar]'), headerTop: hr?.top, headerBottom: hr?.bottom, navCovered: nav.filter((n) => n.top < br.bottom - 1 && n.bottom > 0).length, vh: innerHeight };
      });
      const label = `${name} · #/${h || 'หน้าลงเวลา'} · เลื่อน ${Math.round(m.scrollY)} px`;
      ok(m.barTop === 0 && m.barOnTop, `${label}: แถบระบบทดลองติดขอบบนและอยู่บนสุด`);
      ok(Math.abs(m.headerTop - m.barH) <= 1, `${label}: แถบหัวแอปอยู่ใต้แถบระบบทดลองพอดี (ไม่ทับกัน)`);
      ok(m.navCovered === 0, `${label}: ไม่บังเมนู/ปุ่ม`);
      ok(m.barH <= Math.max(64, m.vh * 0.15), `${label}: แถบสูง ${Math.round(m.barH)} px ≤ 15% ของจอ (${m.vh} px) หรือ ≤ 64 px`);
    }
  }
  // D5: เลื่อนโฟกัสด้วยคีย์บอร์ด (Shift+Tab จากท้ายหน้า · Tab จากต้นหน้า) — ช่อง/ปุ่มที่โฟกัสต้องไม่ถูกแถบระบบทดลอง/แถบหัวแอปบัง
  for (const h of ['dashboard', 'reports', 'admin', 'leave']) {
    for (const [key, start] of [['Shift+Tab', 100000], ['Tab', 0]]) {
      await page.goto(base + '#/' + h); await page.waitForTimeout(900); await page.evaluate((v) => scrollTo(0, v), start); await page.waitForTimeout(200);
      let n = 0; const bad = [];
      for (let i = 0; i < 30; i++) {
        await page.keyboard.press(key); await page.waitForTimeout(30);
        const v = await page.evaluate(() => {
          const e = document.activeElement; if (!e || e === document.body || e.closest('[data-testid=vip-demo-bar], .header')) return null;
          const r = e.getBoundingClientRect(); if (!r.width || !r.height) return null;
          const hb = document.querySelector('.header').getBoundingClientRect().bottom;
          const at = document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1), Math.min(Math.max(r.top + Math.min(r.height / 2, 10), 1), innerHeight - 1));
          const covered = !!at?.closest('[data-testid=vip-demo-bar], .header');
          // เกณฑ์ D5: ขอบบนของช่องไม่อยู่ใต้แถบ · ช่องที่สูงเกินพื้นที่จอ (เช่น ตารางเลื่อนได้) ต้องมองเห็นบางส่วนใต้แถบ · ขอบล่างจอไม่ใช่ประเด็น D5
          const tall = r.height > innerHeight - hb;
          return { ok: tall ? r.bottom > hb + 24 && r.top < innerHeight : r.top >= hb - 1 && !covered, d: `${e.tagName} ${(e.innerText || e.getAttribute('aria-label') || e.getAttribute('name') || '').replace(/\s+/g, ' ').slice(0, 20)} top ${Math.round(r.top)} < ${Math.round(hb)}` };
        });
        if (!v) continue; n++; if (!v.ok) bad.push(v.d);
      }
      ok(n > 0 && bad.length === 0, `${name} · #/${h}: ${key} ${n} ช่อง — ช่องที่โฟกัสไม่ถูกแถบบัง (D5)${bad.length ? ' · บัง: ' + [...new Set(bad)].slice(0, 3).join(' | ') : ''}`);
    }
  }
  await page.goto(base + '#/dashboard'); await page.waitForTimeout(900); await page.evaluate(() => scrollTo(0, 900)); await page.waitForTimeout(300);
  await page.screenshot({ path: `${S}/d3-${vp.width}x${vp.height}-scrolled.png` });
  await page.getByRole('button', { name: 'รายละเอียด' }).click(); await page.waitForTimeout(300);
  const p = await page.evaluate(() => { const r = document.querySelector('[data-testid=vip-demo-panel]').getBoundingClientRect(); return { h: document.querySelector('[data-testid=vip-demo-bar]').getBoundingClientRect().height, vh: innerHeight, panel: r.height }; });
  ok(p.h < p.vh, `${name}: เปิดรายละเอียดแล้วแถบไม่เต็มจอ (${Math.round(p.h)}/${p.vh} px · เลื่อนในแผงได้)`);
  ok(/ระบบทดลองส่วนบุคคล ใช้ข้อมูลจำลองเท่านั้น/.test(await page.getByTestId('vip-demo-disclaimer').innerText()), `${name}: รายละเอียดมีข้อความระบบทดลองส่วนบุคคล`);
  await page.screenshot({ path: `${S}/d3-${vp.width}x${vp.height}-details.png` });
  await page.getByRole('button', { name: 'ปิด' }).first().click();
  await page.goto(base + 'manual.html'); await page.evaluate(() => scrollTo(0, 3000)); await page.waitForTimeout(300);
  ok(await page.evaluate(() => { const e = document.querySelector('body > div[role=note]'); return e && e.getBoundingClientRect().top === 0; }), `${name}: คู่มือ — แถบระบบทดลองติดขอบบนขณะเลื่อน`);
  await ctx.close();
}
await b.close();
console.log(fails ? `RESULT: FAIL (${fails})` : 'RESULT: PASS'); process.exit(fails ? 1 : 0);

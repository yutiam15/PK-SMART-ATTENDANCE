/* PK Smart Attendance – Service Worker
 * Cache เฉพาะ Static Assets ของแอป (same-origin) — ไม่ Cache ข้อมูลบุคลากร พิกัด รายงาน หรือคำขอ API ใด ๆ
 * ไม่มีการลงเวลาแบบ Offline: คำขอไปยัง Supabase ไม่ผ่าน Service Worker cache */
const VERSION = '__PKSA_VERSION__';
const CACHE = `pksa-static-${VERSION}`;
const SCOPE = self.registration.scope;
const STATIC_RE = /\.(?:js|css|woff2?|ttf|png|svg|webp|ico|webmanifest)$/i;

self.addEventListener('install', (event) => {
  // cache: 'reload' = ข้าม HTTP cache ของเบราว์เซอร์ (GitHub Pages ตั้ง max-age=600) ไม่ให้เก็บ index.html ของรุ่นก่อนไว้เป็นหน้าออฟไลน์
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', 'index.html', 'manifest.webmanifest', 'icons/pk-icon-192.png', 'icons/pk-smart-logo.webp']
    .map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('pksa-static-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!url.href.startsWith(SCOPE)) return;                // ข้าม cross-origin ทั้งหมด (Supabase, แผนที่)
  if (url.pathname.endsWith('/version.json') || url.pathname.endsWith('/sw.js')) return; // ตรวจเวอร์ชันใหม่เสมอ
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(async () => (await caches.match('index.html')) || Response.error()));
    return;
  }
  if (STATIC_RE.test(url.pathname)) {
    event.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') (await caches.open(CACHE)).put(req, res.clone());
      return res;
    })());
  }
});

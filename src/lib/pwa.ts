// ลงทะเบียน Service Worker + ตรวจเวอร์ชันใหม่ แล้วแจ้งผู้ใช้ให้อัปเดต
type Listener = (reg: ServiceWorkerRegistration) => void;
let updateRequested = false; // reload เฉพาะเมื่อผู้ใช้กด "อัปเดต" (ไม่ reload ตอนติดตั้งครั้งแรก)
const listeners = new Set<Listener>();
export const onUpdateAvailable = (fn: Listener) => { listeners.add(fn); return () => listeners.delete(fn); };

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  const base = import.meta.env.BASE_URL;
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register(`${base}sw.js`, { scope: base });
      void purgeDemoCaches();
      const notify = () => reg.waiting && navigator.serviceWorker.controller && listeners.forEach((l) => l(reg));
      notify();
      reg.addEventListener('updatefound', () => {
        reg.installing?.addEventListener('statechange', notify);
      });
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading || !updateRequested) return; reloading = true; window.location.reload();
      });
      // ตรวจเวอร์ชันใหม่เมื่อกลับมาใช้แอป และทุก 30 นาที
      const check = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
      window.setInterval(check, 30 * 60 * 1000);
    } catch { /* ไม่รองรับ/ถูกปิด — แอปยังใช้งานได้ */ }
  });
}

/** ลบ cache ของรุ่น 1.0.0 (หน้าเว็บโหมดสาธิต DEMO) — Service Worker รุ่นเก่ายังควบคุมหน้าอยู่จนผู้ใช้กด "อัปเดต"
 *  และจะเปิด index.html ของ DEMO จาก cache ตอนออฟไลน์ · เมื่อลบแล้ว SW รุ่นเก่าจะหาไฟล์จาก cache ของรุ่นนี้แทน */
export async function purgeDemoCaches(): Promise<string[]> {
  if (!('caches' in window)) return [];
  const gone = (await caches.keys()).filter((k) => k.startsWith('pksa-static-1.0.0+'));
  await Promise.all(gone.map((k) => caches.delete(k)));
  return gone;
}

export function applyUpdate(reg: ServiceWorkerRegistration) {
  updateRequested = true;
  reg.waiting?.postMessage('SKIP_WAITING');
}

export async function fetchServerVersion(): Promise<string | null> {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}version.json`, { cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    return `${j.version}+${j.build}`;
  } catch { return null; }
}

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
  if (!('caches' in window) || import.meta.env.VITE_APP_ENV === 'sandbox' || import.meta.env.VITE_APP_ENV === 'vipdemo') return []; // Sandbox ไม่ลบ cache ของระบบจริง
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

// ---------- ติดตั้งเป็นแอป (Add to Home Screen / Install app) ----------
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let deferred: InstallEvent | null = null;
const installListeners = new Set<() => void>();
const emitInstall = () => installListeners.forEach((l) => l());
if (typeof window !== 'undefined') {
  // ต้องดักตั้งแต่โหลดโมดูล — เบราว์เซอร์อาจส่งเหตุการณ์ก่อน React แสดงผล
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as InstallEvent; emitInstall(); });
  window.addEventListener('appinstalled', () => { deferred = null; emitInstall(); });
}
export const onInstallChange = (fn: () => void) => { installListeners.add(fn); return () => { installListeners.delete(fn); }; };
export const canPromptInstall = () => deferred !== null;

/** เปิดอยู่ในโหมดแอปที่ติดตั้งแล้ว (ไม่ใช่แท็บเบราว์เซอร์) */
export function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

export type InstallPlatform = 'ios' | 'android' | 'desktop';
export function installPlatform(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints ?? 0): InstallPlatform {
  // iPadOS 13+ รายงานตัวเองเป็น Macintosh — แยกด้วยจอสัมผัส
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

/** แสดงหน้าต่างติดตั้งของเบราว์เซอร์ (Chrome/Edge/Android) — คืน true เมื่อผู้ใช้กดติดตั้ง */
export async function promptInstall(): Promise<boolean> {
  const e = deferred; if (!e) return false;
  deferred = null; emitInstall();
  await e.prompt();
  return (await e.userChoice).outcome === 'accepted';
}

/** เปิดอยู่ในเบราว์เซอร์ภายในแอปอื่น (LINE, Facebook, Messenger, Instagram, TikTok, WebView) — ติดตั้งเป็นแอปไม่ได้ ต้องเปิดใน Chrome/Safari ก่อน */
export function inAppBrowser(ua = navigator.userAgent): 'line' | 'facebook' | 'other' | null {
  if (/\bLine\//i.test(ua)) return 'line';
  if (/FBAN|FBAV|FB_IAB|Messenger/i.test(ua)) return 'facebook';
  if (/Instagram|TikTok|musical_ly|; wv\)/i.test(ua)) return 'other';
  return null;
}

/** ลิงก์ที่ LINE จะเปิดด้วยเบราว์เซอร์ภายนอก (Chrome/Safari) ทันที */
export function externalBrowserUrl(href = window.location.href): string {
  const u = new URL(href); u.searchParams.set('openExternalBrowser', '1'); return u.toString();
}

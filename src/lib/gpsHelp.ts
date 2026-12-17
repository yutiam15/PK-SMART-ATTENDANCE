// คำสั่ง 040/2569: คำแนะนำแก้ปัญหา GPS ด้วยตนเองตามแพลตฟอร์ม + ข้อมูลวินิจฉัยที่ส่งให้ระบบ (ไม่มีพิกัด)
import type { GeoErrorCode } from './geo';

export type Platform = 'ANDROID_CHROME' | 'SAMSUNG_INTERNET' | 'IOS' | 'DESKTOP' | 'OTHER';
export type PermState = 'granted' | 'denied' | 'prompt' | 'unknown';

export interface GpsDiag {
  platform: Platform;
  isPwa: boolean;
  permission: PermState;
}

/** แยกแพลตฟอร์มจาก User-Agent (ใช้เลือกคำแนะนำเท่านั้น — ไม่ส่ง UA ขึ้น Server) */
export function detectPlatform(ua: string): Platform {
  if (/SamsungBrowser/i.test(ua)) return 'SAMSUNG_INTERNET';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && /Mobile/i.test(ua))) return 'IOS';
  if (/Android/i.test(ua)) return /Chrome\//i.test(ua) ? 'ANDROID_CHROME' : 'OTHER';
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return 'DESKTOP';
  return 'OTHER';
}

export function isStandalone(w: { matchMedia?: (q: string) => { matches: boolean }; navigator?: unknown } = window): boolean {
  try {
    return Boolean(w.matchMedia?.('(display-mode: standalone)').matches) || (w.navigator as { standalone?: boolean } | undefined)?.standalone === true;
  } catch { return false; }
}

export async function permissionState(): Promise<PermState> {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    return (p?.state as PermState) ?? 'unknown';
  } catch { return 'unknown'; }
}

export async function collectDiag(): Promise<GpsDiag> {
  return {
    platform: detectPlatform(typeof navigator === 'undefined' ? '' : navigator.userAgent),
    isPwa: typeof window === 'undefined' ? false : isStandalone(window as never),
    permission: await permissionState(),
  };
}

const PLATFORM_LABEL: Record<Platform, string> = {
  ANDROID_CHROME: 'Android (Chrome)',
  SAMSUNG_INTERNET: 'Samsung Internet',
  IOS: 'iPhone / iPad',
  DESKTOP: 'คอมพิวเตอร์',
  OTHER: 'อุปกรณ์อื่น',
};
export const platformLabel = (p: Platform, pwa: boolean) => `${PLATFORM_LABEL[p]}${pwa ? ' · แอปบนหน้าจอหลัก (PWA)' : ''}`;

/** ขั้นตอนเปิดสิทธิ์ตำแหน่งของ "เว็บไซต์" ตามเบราว์เซอร์ */
function sitePermissionSteps(p: Platform, pwa: boolean): string[] {
  switch (p) {
    case 'SAMSUNG_INTERNET':
      return [
        'แตะไอคอนแม่กุญแจหน้าแถบที่อยู่ ▸ สิทธิ์ (Permissions) ▸ ตำแหน่ง ▸ อนุญาต',
        'หรือ เมนู ☰ ▸ การตั้งค่า ▸ ไซต์และการดาวน์โหลด ▸ สิทธิ์ไซต์ ▸ ตำแหน่ง ▸ เลือกเว็บไซต์นี้ ▸ อนุญาต',
        'การตั้งค่าโทรศัพท์ ▸ แอป ▸ Samsung Internet ▸ สิทธิ์ ▸ ตำแหน่ง ▸ "อนุญาตเฉพาะขณะใช้งานแอป" และเปิด "ใช้ตำแหน่งที่แม่นยำ"',
      ];
    case 'ANDROID_CHROME':
      return [
        pwa ? 'กดค้างที่ไอคอนแอปบนหน้าจอหลัก ▸ ข้อมูลแอป (ⓘ) ▸ สิทธิ์ ▸ ตำแหน่ง ▸ อนุญาต' : 'แตะไอคอนหน้าแถบที่อยู่ ▸ สิทธิ์ ▸ ตำแหน่ง ▸ อนุญาต (หรือ "รีเซ็ตสิทธิ์" แล้วกดลงเวลาใหม่)',
        'การตั้งค่าโทรศัพท์ ▸ แอป ▸ Chrome ▸ สิทธิ์ ▸ ตำแหน่ง ▸ "อนุญาตเฉพาะขณะใช้งานแอป" และเปิด "ใช้ตำแหน่งที่แม่นยำ"',
      ];
    case 'IOS':
      return [
        'การตั้งค่า ▸ ความเป็นส่วนตัวและความปลอดภัย ▸ บริการหาตำแหน่ง ▸ เปิด',
        'ในหน้าเดียวกัน ▸ Safari Websites (หรือแอปที่ใช้) ▸ "ขณะใช้แอป" และเปิด "ตำแหน่งที่แม่นยำ"',
        pwa ? 'ถ้าเปิดจากไอคอนหน้าจอหลัก ให้ปิดแอปแล้วเปิดใหม่หลังเปลี่ยนการตั้งค่า' : 'กด "aA" ในแถบที่อยู่ ▸ การตั้งค่าเว็บไซต์ ▸ ตำแหน่ง ▸ อนุญาต',
      ];
    case 'DESKTOP':
      return ['คอมพิวเตอร์ส่วนใหญ่ไม่มี GPS ทำให้ได้ตำแหน่งไม่แม่นยำ กรุณาใช้โทรศัพท์มือถือลงเวลา'];
    default:
      return ['เปิดการตั้งค่าเบราว์เซอร์ ▸ สิทธิ์เว็บไซต์ ▸ ตำแหน่ง ▸ อนุญาตสำหรับเว็บไซต์นี้'];
  }
}

/** ขั้นตอนเปิด GPS ของเครื่อง/เพิ่มความแม่นยำ */
function deviceLocationSteps(p: Platform): string[] {
  if (p === 'IOS') return ['การตั้งค่า ▸ ความเป็นส่วนตัวและความปลอดภัย ▸ บริการหาตำแหน่ง ▸ เปิด', 'ปิดโหมดพลังงานต่ำชั่วคราว (การตั้งค่า ▸ แบตเตอรี่)'];
  if (p === 'DESKTOP') return ['เปิดบริการตำแหน่งของระบบปฏิบัติการ หรือใช้โทรศัพท์มือถือแทน'];
  const s = [
    'ปัดแถบแจ้งเตือนลง ▸ เปิด "ตำแหน่ง" (Location)',
    'การตั้งค่า ▸ ตำแหน่ง ▸ บริการตำแหน่ง ▸ เปิด "ความแม่นยำของตำแหน่งจาก Google" และ "การสแกน Wi-Fi/บลูทูธ"',
  ];
  if (p === 'SAMSUNG_INTERNET' || p === 'ANDROID_CHROME') {
    s.push('Samsung: ถ้าเปิด "โหมดประหยัดพลังงาน" หรือจัดแอปไว้ใน "แอปที่อยู่ในโหมดสลีป" ให้ปิด/นำออกชั่วคราว (การตั้งค่า ▸ แบตเตอรี่)');
  }
  return s;
}

const COMMON_RETRY = ['ออกไปที่โล่งหรือใกล้หน้าต่าง รอ 10–20 วินาที แล้วกดลงเวลาใหม่', 'ปิดแล้วเปิด "ตำแหน่ง" ใหม่ หรือปิด-เปิดโหมดเครื่องบิน 1 ครั้ง'];

/** คำแนะนำแก้ไขเบื้องต้นตามรหัสข้อผิดพลาด × แพลตฟอร์ม (ข้อ 6) */
export function gpsGuidance(code: GeoErrorCode, d: Pick<GpsDiag, 'platform' | 'isPwa'>): string[] {
  switch (code) {
    case 'PERMISSION_DENIED': return sitePermissionSteps(d.platform, d.isPwa);
    case 'POSITION_UNAVAILABLE': return [...deviceLocationSteps(d.platform), ...COMMON_RETRY];
    case 'TIMEOUT':
    case 'ACCURACY_TOO_LOW': return [...COMMON_RETRY, ...deviceLocationSteps(d.platform).slice(1)];
    case 'STALE': return ['กดลงเวลาใหม่อีกครั้ง (ระบบไม่ใช้พิกัดเก่าที่ค้างในเครื่อง)', ...COMMON_RETRY.slice(1)];
    case 'INSECURE_CONTEXT': return ['เปิดระบบจากลิงก์ทางการที่ขึ้นต้นด้วย https:// เท่านั้น'];
    case 'UNSUPPORTED': return ['ใช้โทรศัพท์มือถือที่มี GPS', ...(d.platform === 'OTHER' ? ['หรือเปิดด้วย Chrome / Samsung Internet / Safari'] : [])];
  }
}

/** รหัสที่ยื่น "ลงเวลาสำรอง" ได้ (ตรงกับ CHECK ในตาราง) */
export const FALLBACK_CODES: GeoErrorCode[] = ['PERMISSION_DENIED', 'TIMEOUT', 'POSITION_UNAVAILABLE', 'ACCURACY_TOO_LOW', 'STALE', 'UNSUPPORTED', 'INSECURE_CONTEXT'];

/** คีย์กันส่งซ้ำ: เก็บไว้ระหว่างลองส่งใหม่ (sessionStorage) เพื่อไม่ให้เกิดคำขอซ้ำเมื่อเน็ตหลุด */
export function fallbackKey(store: Pick<Storage, 'getItem' | 'setItem'> | null, scope: string): string {
  const k = `pk.gpsfb.${scope}`;
  const old = store?.getItem(k);
  if (old) return old;
  const v = `gpsfb-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)}`;
  store?.setItem(k, v);
  return v;
}
export function clearFallbackKey(store: Pick<Storage, 'removeItem'> | null, scope: string) { store?.removeItem(`pk.gpsfb.${scope}`); }

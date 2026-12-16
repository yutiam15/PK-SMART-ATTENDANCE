// คำสั่ง 040/2569: คำแนะนำแก้ปัญหา GPS ตามแพลตฟอร์ม · คีย์กันส่งซ้ำ · ข้อความข้อผิดพลาด
// หมายเหตุ: เป็นผลทดสอบ "จำลอง" (User-Agent สมมติ) ไม่ใช่ผลบนอุปกรณ์จริง
import { describe, expect, it } from 'vitest';
import { FALLBACK_CODES, clearFallbackKey, detectPlatform, fallbackKey, gpsGuidance, isStandalone, platformLabel, type Platform } from '../../src/lib/gpsHelp';
import { friendlyGpsError } from '../../src/lib/gpsApi';

const UA = {
  s25SamsungInternet: 'Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
  s25Chrome: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0',
};

describe('detectPlatform', () => {
  it('แยก Samsung Internet ออกจาก Chrome (UA ของ Samsung มีคำว่า Chrome ด้วย)', () => {
    expect(detectPlatform(UA.s25SamsungInternet)).toBe('SAMSUNG_INTERNET');
    expect(detectPlatform(UA.s25Chrome)).toBe('ANDROID_CHROME');
  });
  it('iPhone / คอมพิวเตอร์ / อื่น ๆ', () => {
    expect(detectPlatform(UA.iphone)).toBe('IOS');
    expect(detectPlatform(UA.windows)).toBe('DESKTOP');
    expect(detectPlatform(UA.androidFirefox)).toBe('OTHER');
    expect(detectPlatform('')).toBe('OTHER');
  });
  it('isStandalone อ่านโหมด PWA ได้ และไม่ล้มเมื่อไม่มี matchMedia', () => {
    expect(isStandalone({ matchMedia: () => ({ matches: true }) })).toBe(true);
    expect(isStandalone({ matchMedia: () => ({ matches: false }), navigator: { standalone: true } })).toBe(true);
    expect(isStandalone({})).toBe(false);
    expect(platformLabel('SAMSUNG_INTERNET', true)).toMatch(/Samsung Internet.*PWA/);
  });
});

describe('gpsGuidance (ข้อ 6)', () => {
  const platforms: Platform[] = ['ANDROID_CHROME', 'SAMSUNG_INTERNET', 'IOS', 'DESKTOP', 'OTHER'];
  it('ทุกรหัส × ทุกแพลตฟอร์ม × PWA/ไม่ใช่ มีคำแนะนำอย่างน้อย 1 ข้อ ไม่ซ้ำกัน', () => {
    for (const c of FALLBACK_CODES) for (const p of platforms) for (const isPwa of [false, true]) {
      const g = gpsGuidance(c, { platform: p, isPwa });
      expect(g.length, `${c}/${p}/${isPwa}`).toBeGreaterThan(0);
      expect(new Set(g).size).toBe(g.length);
    }
  });
  it('Samsung + ไม่อนุญาตตำแหน่ง → ขั้นตอนของ Samsung Internet (ไม่ใช่ของ Chrome)', () => {
    const g = gpsGuidance('PERMISSION_DENIED', { platform: 'SAMSUNG_INTERNET', isPwa: false }).join('\n');
    expect(g).toMatch(/Samsung Internet/);
    expect(g).toMatch(/ตำแหน่งที่แม่นยำ/);
    expect(g).not.toMatch(/แอป ▸ Chrome/);
  });
  it('Android PWA + ไม่อนุญาตตำแหน่ง → แนะนำผ่านข้อมูลแอปจากไอคอน', () => {
    expect(gpsGuidance('PERMISSION_DENIED', { platform: 'ANDROID_CHROME', isPwa: true })[0]).toMatch(/ไอคอนแอป/);
  });
  it('Android/Samsung + อ่านตำแหน่งไม่ได้ → มีคำแนะนำโหมดประหยัดพลังงานของ Samsung', () => {
    expect(gpsGuidance('POSITION_UNAVAILABLE', { platform: 'SAMSUNG_INTERNET', isPwa: false }).join('\n')).toMatch(/ประหยัดพลังงาน/);
  });
});

describe('fallbackKey กันส่งซ้ำ', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  it('คีย์เดิมจนกว่าจะล้าง · แยกตามรายการ', () => {
    const s = mem();
    const a = fallbackKey(s, 'CHECK_IN');
    expect(fallbackKey(s, 'CHECK_IN')).toBe(a);
    expect(fallbackKey(s, 'CHECK_OUT')).not.toBe(a);
    clearFallbackKey(s, 'CHECK_IN');
    expect(fallbackKey(s, 'CHECK_IN')).not.toBe(a);
    expect(a).toMatch(/^gpsfb-.{8,}/);
    expect(a.length).toBeLessThanOrEqual(100);
  });
  it('ไม่มีที่เก็บ (โหมดส่วนตัว) ก็ยังได้คีย์', () => { expect(fallbackKey(null, 'x')).toMatch(/^gpsfb-/); });
});

describe('friendlyGpsError', () => {
  it('ตัดรหัสทางเทคนิคออก เหลือข้อความภาษาไทย', () => {
    expect(friendlyGpsError('GPS_RATE_LIMITED: ยื่นคำขอลงเวลาสำรองถี่เกินไป กรุณาติดต่อผู้บังคับบัญชา')).toBe('ยื่นคำขอลงเวลาสำรองถี่เกินไป กรุณาติดต่อผู้บังคับบัญชา');
    expect(friendlyGpsError('new row violates row-level security policy')).toMatch(/ไม่มีสิทธิ์/);
  });
});

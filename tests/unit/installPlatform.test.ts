import { describe, expect, it } from 'vitest';
import { installPlatform } from '../../src/lib/pwa';

describe('installPlatform', () => {
  it('แยก iPhone / iPad (รวม iPadOS ที่รายงานเป็น Macintosh) / Android / คอมพิวเตอร์', () => {
    expect(installPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe('ios');
    expect(installPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit Safari', 5)).toBe('ios');
    expect(installPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit Safari', 0)).toBe('desktop');
    expect(installPlatform('Mozilla/5.0 (Linux; Android 14; SM-X200) Chrome/130 Safari', 5)).toBe('android');
    expect(installPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130 Edg/130', 0)).toBe('desktop');
  });
});

import { externalBrowserUrl, inAppBrowser } from '../../src/lib/pwa';
describe('inAppBrowser / externalBrowserUrl', () => {
  it('แยกเบราว์เซอร์ในแอป LINE / Facebook / WebView ออกจาก Chrome / Safari', () => {
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 Line/14.20.0')).toBe('line');
    expect(inAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari Line/14.20.0')).toBe('line');
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 14) [FBAN/EMA;FBAV/400.0]')).toBe('facebook');
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 14; SM-S928B; wv) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36')).toBe('other');
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36')).toBeNull();
    expect(inAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1')).toBeNull();
  });
  it('ลิงก์เปิดเบราว์เซอร์ภายนอกของ LINE คง hash route เดิม', () => {
    expect(externalBrowserUrl('https://x.example/PK/#/account')).toBe('https://x.example/PK/?openExternalBrowser=1#/account');
  });
});

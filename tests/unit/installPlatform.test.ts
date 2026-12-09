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

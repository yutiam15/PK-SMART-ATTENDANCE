import { describe, expect, it, vi } from 'vitest';
import { acquirePosition, GEO_OPTIONS, GeoError, haversineM } from '../../src/lib/geo';

type Step = { ok: true; lat?: number; lng?: number; acc: number; age?: number } | { ok: false; code: 1 | 2 | 3 };
function fakeGeo(steps: Step[], now = 1_000_000) {
  const calls: PositionOptions[] = [];
  return {
    calls,
    geo: {
      getCurrentPosition: (ok: PositionCallback, err: PositionErrorCallback, opts?: PositionOptions) => {
        calls.push(opts!);
        const s = steps.shift()!;
        if (s.ok) ok({ coords: { latitude: s.lat ?? 14.92, longitude: s.lng ?? 100.35, accuracy: s.acc } as any, timestamp: now - (s.age ?? 0) } as any);
        else err({ code: s.code, message: '' } as any);
      },
    },
    now: () => now,
  };
}
const base = { thresholdM: 100, maxAgeMs: 120_000, secure: true };

describe('acquirePosition', () => {
  it('ใช้ enableHighAccuracy=true, maximumAge=0, timeout=15000', async () => {
    const f = fakeGeo([{ ok: true, acc: 10 }]);
    await acquirePosition({ ...base, geo: f.geo, now: f.now });
    expect(f.calls[0]).toEqual(GEO_OPTIONS);
    expect(GEO_OPTIONS).toEqual({ enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  });
  it('ลองใหม่เมื่อ Timeout แล้วสำเร็จ', async () => {
    const f = fakeGeo([{ ok: false, code: 3 }, { ok: true, acc: 30 }]);
    const r = await acquirePosition({ ...base, geo: f.geo, now: f.now });
    expect(r.accuracy).toBe(30); expect(f.calls).toHaveLength(2);
  });
  it('ลองใหม่เมื่อพิกัดไม่แม่นยำ และคืนค่าแรกที่ผ่านเกณฑ์', async () => {
    const f = fakeGeo([{ ok: true, acc: 400 }, { ok: true, acc: 80 }]);
    expect((await acquirePosition({ ...base, geo: f.geo, now: f.now })).accuracy).toBe(80);
  });
  it('ไม่แม่นยำทุกครั้ง → ACCURACY_TOO_LOW พร้อมค่าที่ดีที่สุด', async () => {
    const f = fakeGeo([{ ok: true, acc: 400 }, { ok: true, acc: 250 }, { ok: true, acc: 300 }]);
    const e = await acquirePosition({ ...base, geo: f.geo, now: f.now }).catch((x) => x);
    expect(e).toBeInstanceOf(GeoError); expect(e.code).toBe('ACCURACY_TOO_LOW'); expect(e.best.accuracy).toBe(250);
  });
  it('ผู้ใช้ปฏิเสธ GPS → หยุดทันที ไม่ลองซ้ำ', async () => {
    const f = fakeGeo([{ ok: false, code: 1 }, { ok: true, acc: 5 }]);
    const e = await acquirePosition({ ...base, geo: f.geo, now: f.now }).catch((x) => x);
    expect(e.code).toBe('PERMISSION_DENIED'); expect(f.calls).toHaveLength(1);
  });
  it('Timeout ทุกครั้ง → TIMEOUT', async () => {
    const f = fakeGeo([{ ok: false, code: 3 }, { ok: false, code: 3 }, { ok: false, code: 3 }]);
    expect((await acquirePosition({ ...base, geo: f.geo, now: f.now }).catch((x) => x)).code).toBe('TIMEOUT');
  });
  it('พิกัดเก่า (cached) → STALE', async () => {
    const f = fakeGeo([{ ok: true, acc: 10, age: 600_000 }]);
    expect((await acquirePosition({ ...base, attempts: 1, geo: f.geo, now: f.now }).catch((x) => x)).code).toBe('STALE');
  });
  it('อุปกรณ์ไม่มี Geolocation (โน้ตบุ๊ก/เบราว์เซอร์ไม่รองรับ) → UNSUPPORTED', async () => {
    expect((await acquirePosition({ ...base, geo: null }).catch((x) => x)).code).toBe('UNSUPPORTED');
  });
  it('ไม่ใช่ HTTPS → INSECURE_CONTEXT', async () => {
    expect((await acquirePosition({ ...base, secure: false, geo: fakeGeo([]).geo }).catch((x) => x)).code).toBe('INSECURE_CONTEXT');
  });
  it('แจ้งความคืบหน้าแต่ละครั้ง', async () => {
    const f = fakeGeo([{ ok: true, acc: 300 }, { ok: true, acc: 50 }]);
    const p = vi.fn();
    await acquirePosition({ ...base, geo: f.geo, now: f.now, onProgress: p });
    expect(p).toHaveBeenCalledTimes(2);
  });
});

describe('haversineM', () => {
  it('ระยะทางโดยประมาณถูกต้อง (1 ลิปดาละติจูด ≈ 1,852 ม.)', () => {
    expect(haversineM({ lat: 14.9, lng: 100.35 }, { lat: 14.9 + 1 / 60, lng: 100.35 })).toBeCloseTo(1853, -1);
  });
});

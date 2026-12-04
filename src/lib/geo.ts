// อ่านพิกัดเฉพาะขณะผู้ใช้กดลงเวลา — ไม่ติดตามตำแหน่งเบื้องหลัง ไม่ใช้ watchPosition ไม่ใช้ IP Geolocation
export const GEO_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 };

export type GeoErrorCode =
  | 'UNSUPPORTED' | 'INSECURE_CONTEXT' | 'PERMISSION_DENIED' | 'POSITION_UNAVAILABLE' | 'TIMEOUT'
  | 'ACCURACY_TOO_LOW' | 'STALE';

export interface Reading { latitude: number; longitude: number; accuracy: number; timestamp: number }

export class GeoError extends Error {
  constructor(public code: GeoErrorCode, message: string, public best?: Reading) { super(message); }
}

export const GEO_MESSAGES: Record<GeoErrorCode, string> = {
  UNSUPPORTED: 'อุปกรณ์หรือเบราว์เซอร์นี้ไม่รองรับการอ่านตำแหน่งที่ตั้ง (เช่น โน้ตบุ๊กที่ไม่มี GPS) กรุณาใช้โทรศัพท์มือถือ หรือยื่นคำขอลงเวลาด้วยเหตุจำเป็น',
  INSECURE_CONTEXT: 'ต้องเปิดผ่าน HTTPS เท่านั้นจึงจะอ่านตำแหน่งที่ตั้งได้',
  PERMISSION_DENIED: 'ท่านไม่ได้อนุญาตให้เข้าถึงตำแหน่งที่ตั้ง กรุณาเปิดสิทธิ์ตำแหน่งในการตั้งค่าเบราว์เซอร์ แล้วลองใหม่',
  POSITION_UNAVAILABLE: 'อ่านตำแหน่งที่ตั้งไม่ได้ กรุณาเปิด GPS/บริการตำแหน่ง แล้วลองใหม่',
  TIMEOUT: 'อ่านตำแหน่งที่ตั้งไม่ทันเวลา (15 วินาที) กรุณาลองใหม่ในที่โล่ง',
  ACCURACY_TOO_LOW: 'พิกัดยังไม่แม่นยำพอ กรุณาออกไปที่โล่งหรือใกล้หน้าต่าง แล้วลองใหม่',
  STALE: 'พิกัดที่ได้เป็นข้อมูลเก่า กรุณาลองใหม่',
};

type GeoLike = Pick<Geolocation, 'getCurrentPosition'>;

export function readOnce(geo: GeoLike, options: PositionOptions = GEO_OPTIONS): Promise<Reading> {
  return new Promise((resolve, reject) => {
    geo.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy, timestamp: p.timestamp }),
      (e) => {
        const code: GeoErrorCode = e.code === 1 ? 'PERMISSION_DENIED' : e.code === 3 ? 'TIMEOUT' : 'POSITION_UNAVAILABLE';
        reject(new GeoError(code, GEO_MESSAGES[code]));
      },
      options,
    );
  });
}

export interface AcquireOptions {
  thresholdM: number;          // เกณฑ์ความแม่นยำ (ค่าเริ่มต้นระบบ 100 ม.)
  maxAgeMs: number;            // อายุพิกัดสูงสุด
  attempts?: number;           // จำนวนครั้งที่ลอง (Timeout / ไม่แม่นยำ)
  geo?: GeoLike | null;
  secure?: boolean;
  now?: () => number;
  onProgress?: (attempt: number, best?: Reading) => void;
}

/** อ่านพิกัด พร้อมลองใหม่เมื่อ Timeout หรือไม่แม่นยำ — คืนค่าที่ดีที่สุดที่ผ่านเกณฑ์ */
export async function acquirePosition(o: AcquireOptions): Promise<Reading> {
  const geo = o.geo === undefined ? (typeof navigator !== 'undefined' ? navigator.geolocation : null) : o.geo;
  const secure = o.secure ?? (typeof window === 'undefined' ? true : window.isSecureContext);
  const now = o.now ?? Date.now;
  if (!secure) throw new GeoError('INSECURE_CONTEXT', GEO_MESSAGES.INSECURE_CONTEXT);
  if (!geo) throw new GeoError('UNSUPPORTED', GEO_MESSAGES.UNSUPPORTED);
  const attempts = Math.max(1, o.attempts ?? 3);
  let best: Reading | undefined;
  let lastErr: GeoError | undefined;
  for (let i = 1; i <= attempts; i++) {
    o.onProgress?.(i, best);
    try {
      const r = await readOnce(geo);
      if (now() - r.timestamp > o.maxAgeMs) { lastErr = new GeoError('STALE', GEO_MESSAGES.STALE); continue; }
      if (!best || r.accuracy < best.accuracy) best = r;
      if (r.accuracy <= o.thresholdM) return r;
      lastErr = new GeoError('ACCURACY_TOO_LOW', GEO_MESSAGES.ACCURACY_TOO_LOW, best);
    } catch (e) {
      const ge = e instanceof GeoError ? e : new GeoError('POSITION_UNAVAILABLE', GEO_MESSAGES.POSITION_UNAVAILABLE);
      if (ge.code === 'PERMISSION_DENIED') throw ge;        // ไม่ลองซ้ำเมื่อผู้ใช้ปฏิเสธ
      lastErr = ge;
    }
  }
  throw new GeoError(lastErr?.code ?? 'POSITION_UNAVAILABLE', lastErr?.message ?? GEO_MESSAGES.POSITION_UNAVAILABLE, best);
}

/** ระยะทาง (เมตร) แบบ Haversine — ใช้แสดงผลเบื้องต้นเท่านั้น ผลทางการมาจาก PostGIS ฝั่ง Backend */
export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371008.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

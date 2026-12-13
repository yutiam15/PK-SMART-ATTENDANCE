// PIN สำหรับจุดลงเวลาเครื่องกลาง — เก็บเฉพาะค่าแฮช PBKDF2-SHA256 (Web Crypto มาตรฐาน · ไม่มี import ภายนอก)
import { b64uDecode, b64uEncode } from './webauthn.ts';

export const PIN_ITERATIONS = 100_000;
export const PIN_MAX_FAILS = 5;
export const PIN_LOCK_MINUTES = 15;
/** ถูกล็อกติดกันครบจำนวนนี้ (ยังไม่เคยใส่ถูก) → ล็อกจนกว่าผู้อนุมัติปลดล็อก (จำกัดการเดาไว้ที่ 15 ครั้งต่อคน) */
export const PIN_HARD_LOCK_AFTER = 3;
export const PIN_HARD_LOCK_UNTIL = '9999-12-31T00:00:00.000Z';

/** PIN ต้องเป็นตัวเลข 6 หลัก และไม่ใช่รูปแบบที่เดาง่าย (เลขซ้ำ/เรียงขึ้น/เรียงลง) */
export function pinProblem(pin: unknown): string | null {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) return 'PIN ต้องเป็นตัวเลข 6 หลัก';
  if (/^(\d)\1{5}$/.test(pin)) return 'PIN ห้ามเป็นเลขซ้ำกันทั้งหมด';
  const d = [...pin].map(Number);
  const step = d[1] - d[0];
  if ((step === 1 || step === -1) && d.every((x, i) => i === 0 || x - d[i - 1] === step)) return 'PIN ห้ามเป็นเลขเรียงกัน';
  if (/^(\d\d)\1\1$/.test(pin) || /^(\d{3})\1$/.test(pin) || /^(\d)\1(\d)\2(\d)\3$/.test(pin) || /^(\d)(\d)(\d)\3\2\1$/.test(pin)) return 'PIN เดาง่ายเกินไป (รูปแบบซ้ำ เช่น 121212, 123123, 112233, 123321)';
  return null;
}

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as Uint8Array<ArrayBuffer>, iterations }, key, 256));
}

export async function hashPin(pin: string, iterations = PIN_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${iterations}$${b64uEncode(salt)}$${b64uEncode(await derive(pin, salt, iterations))}`;
}

const DUMMY = `pbkdf2-sha256$${PIN_ITERATIONS}$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;

/** ตรวจ PIN แบบเวลาคงที่ · stored = null → คำนวณกับค่าหลอก (ไม่ให้เดาได้จากเวลาตอบว่ามีรหัสบุคลากรนี้หรือไม่) */
export async function verifyPin(pin: string, stored: string | null): Promise<boolean> {
  const [alg, it, saltB, hashB] = (stored ?? DUMMY).split('$');
  const iterations = Number(it);
  if (alg !== 'pbkdf2-sha256' || !Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) return false;
  const got = await derive(typeof pin === 'string' ? pin : '', b64uDecode(saltB), iterations);
  const want = b64uDecode(hashB);
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ (want[i] ?? 0);
  return stored !== null && diff === 0;
}

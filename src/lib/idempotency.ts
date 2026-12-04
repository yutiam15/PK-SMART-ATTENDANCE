// คีย์กันส่งซ้ำ: ใช้คีย์เดิมเมื่อ retry คำขอเดิม (เช่น เน็ตหลุดระหว่างบันทึก) และสร้างใหม่เมื่อผู้ใช้เริ่มคำขอใหม่
export function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16); c.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

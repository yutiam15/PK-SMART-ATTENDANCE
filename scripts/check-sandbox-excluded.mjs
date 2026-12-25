// ตรวจว่า build ปกติ (Production/Demo) ไม่มีโค้ด Sandbox ของคำสั่ง 040 และโค้ด VIP Demo ติดไปด้วย
// ใช้: node scripts/check-sandbox-excluded.mjs <dist> [--expect-present]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const [dir = 'dist', flag] = process.argv.slice(2);
const MARKERS = ['pksa.sandbox.v1', 'sandbox.pksa.invalid', 'Sandbox-2026', 'PKSA-040-SANDBOX-EVIDENCE',
  'pksa.vipdemo.v1', 'vipdemo.pksa.invalid', 'PKSA-VIP-DEMO-EVIDENCE', 'vip-grants.json', 'VIP_FORBIDDEN',
  'Prayut Iamsroy', 'ระบบทดลองส่วนบุคคล', 'Public Synthetic Demo'];
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|html|css|json|webmanifest)$/.test(f)) files.push(p);
  }
};
walk(dir);
const hits = [];
for (const f of files) { const t = readFileSync(f, 'utf8'); for (const m of MARKERS) if (t.includes(m)) hits.push(`${f}: ${m}`); }
if (flag === '--expect-present') {
  if (hits.length === 0) { console.error('FAIL: build Sandbox ไม่มีโค้ด Sandbox'); process.exit(1); }
  console.log(`OK: build Sandbox มีโค้ด Sandbox (${hits.length} จุด) ใน ${files.length} ไฟล์`);
} else {
  if (hits.length) { console.error('FAIL: พบโค้ด Sandbox ใน build ปกติ\n' + hits.join('\n')); process.exit(1); }
  console.log(`OK: ไม่พบโค้ด Sandbox ใน build ปกติ (${files.length} ไฟล์ · ${MARKERS.length} เครื่องหมาย)`);
}

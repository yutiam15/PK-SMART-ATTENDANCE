// จัดการสิทธิ์ทดลอง VIP Demo (ไฟล์ vip-grants.json เก็บเฉพาะ SHA-256 ของรหัสเชิญ)
// ใช้: node scripts/vipdemo-grant.mjs add <ไฟล์> <ป้ายกำกับไม่ระบุตัวบุคคล เช่น VIP-01> [วัน ≤30]  → พิมพ์รหัสเชิญครั้งเดียว (ไม่บันทึกรหัสจริง)
//      node scripts/vipdemo-grant.mjs revoke <ไฟล์> <grant-id>     · enable|disable <ไฟล์>     · list|check <ไฟล์>
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const [cmd, file, a1, a2] = process.argv.slice(2);
const DAY = 86400000;
const load = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { pilot: 'PKSA-VIP-DEMO', enabled: false, grants: [] });
const save = (j) => writeFileSync(file, JSON.stringify(j, null, 2) + '\n');
const norm = (c) => c.trim().toUpperCase().replace(/[\s-]+/g, '');
const fail = (m) => { console.error('FAIL: ' + m); process.exit(1); };
function check(j) {
  if (typeof j.enabled !== 'boolean' || !Array.isArray(j.grants)) fail('โครงสร้างไฟล์ไม่ถูกต้อง');
  const ids = new Set();
  for (const g of j.grants) {
    const keys = Object.keys(g).sort().join(',');
    if (keys !== 'code_sha256,expires_at,id,issued_at,label,revoked_at') fail(`ฟิลด์ไม่ตรงแบบ: ${g.id} (${keys})`);
    if (!/^[0-9a-f]{64}$/.test(g.code_sha256)) fail(`hash ไม่ถูกต้อง: ${g.id}`);
    if (!/^[A-Z0-9-]{2,20}$/.test(g.label)) fail(`ป้ายกำกับต้องไม่ระบุตัวบุคคล (A-Z 0-9 -): ${g.id}`);
    const days = (Date.parse(g.expires_at) - Date.parse(g.issued_at)) / DAY;
    if (!(days > 0 && days <= 30)) fail(`อายุสิทธิ์ต้อง 1–30 วัน: ${g.id} (${days})`);
    if (ids.has(g.id)) fail(`id ซ้ำ ${g.id}`); ids.add(g.id);
  }
  return j;
}
if (cmd === 'add') {
  const j = load(); const days = Number(a2 ?? 30);
  if (!(days >= 1 && days <= 30)) fail('จำนวนวัน 1–30');
  const code = `VIP-${randomBytes(10).toString('base64url').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12)}`;
  const now = new Date();
  const g = { id: `G${String(j.grants.length + 1).padStart(2, '0')}`, label: a1, code_sha256: createHash('sha256').update(norm(code)).digest('hex'),
    issued_at: now.toISOString(), expires_at: new Date(now.getTime() + days * DAY).toISOString(), revoked_at: null };
  j.grants.push(g); check(j); save(j);
  console.log(JSON.stringify({ id: g.id, label: g.label, expires_at: g.expires_at, code }));
} else if (cmd === 'revoke') {
  const j = load(); const g = j.grants.find((x) => x.id === a1); if (!g) fail('ไม่พบ ' + a1);
  g.revoked_at = new Date().toISOString(); save(check(j)); console.log(`เพิกถอน ${a1} แล้ว`);
} else if (cmd === 'enable' || cmd === 'disable') {
  const j = load(); j.enabled = cmd === 'enable'; save(check(j)); console.log(`enabled=${j.enabled}`);
} else if (cmd === 'list' || cmd === 'check') {
  const j = check(load());
  if (cmd === 'list') for (const g of j.grants) console.log(`${g.id}\t${g.label}\t${g.issued_at.slice(0, 10)} → ${g.expires_at.slice(0, 10)}\t${g.revoked_at ? 'เพิกถอน' : Date.now() >= Date.parse(g.expires_at) ? 'หมดอายุ' : 'มีผล'}`);
  console.log(`OK: ${file} enabled=${j.enabled} · ${j.grants.length} สิทธิ์ · ไม่มีรหัสจริงในไฟล์`);
} else fail('คำสั่ง: add | revoke | enable | disable | list | check');

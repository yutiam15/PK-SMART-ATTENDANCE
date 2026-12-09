// สแกนคีย์ลับในไฟล์ (ซอร์สหรือ dist) — ถอดรหัส JWT แบบ base64url ถูกต้อง (แก้ข้อบกพร่องของ base64 -d เดิม)
// ใช้: node scripts/scan-secrets.mjs <dir> [...]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', 'test-results', 'playwright-report', 'coverage', 'tools']);
const SKIP_FILES = /\.(png|jpg|jpeg|gif|webp|ico|pdf|ttf|woff2?|xlsx|zip|gz|lock)$/i;
const JWT = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g;
const SECRET = /sb_secret_[A-Za-z0-9_-]{10,}/g;
const ASSIGN = /SUPABASE_SERVICE_ROLE_KEY\s*[=:]\s*["']?(eyJ|sb_secret_)/g;
const findings = [];

function walk(p) {
  const st = statSync(p);
  if (st.isDirectory()) { for (const n of readdirSync(p)) if (!SKIP_DIRS.has(n)) walk(join(p, n)); return; }
  if (SKIP_FILES.test(p) || st.size > 5_000_000) return;
  const text = readFileSync(p, 'utf8');
  for (const m of text.matchAll(SECRET)) findings.push(`${relative('.', p)}: Secret key (${m[0].slice(0, 14)}…)`);
  for (const _m of text.matchAll(ASSIGN)) findings.push(`${relative('.', p)}: SUPABASE_SERVICE_ROLE_KEY พร้อมค่า`);
  for (const m of text.matchAll(JWT)) {
    let role = null;
    try { role = JSON.parse(Buffer.from(m[0].split('.')[1], 'base64url').toString('utf8')).role; } catch { /* ไม่ใช่ JWT */ }
    if (role === 'service_role') findings.push(`${relative('.', p)}: service_role JWT`);
  }
}
const dirs = process.argv.slice(2);
for (const d of dirs.length ? dirs : ['.']) walk(d);
if (findings.length) { for (const f of findings) console.log(`::error::${f}`); process.exit(1); }
console.log(`ไม่พบคีย์ลับใน: ${(dirs.length ? dirs : ['.']).join(', ')}`);

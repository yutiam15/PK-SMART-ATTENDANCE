// ตรวจค่าตั้งที่ฝังลงหน้าเว็บ (GitHub Variables) — ใช้ใน CI ก่อน Build
// ไม่พิมพ์คีย์เต็ม · ปฏิเสธ Secret key / service_role · REQUIRE=1 = ต้องตั้งครบ (ใช้กับ branch main ก่อน Deploy)
import { appendFileSync } from 'node:fs';

const url = process.env.URL ?? '';
const pub = process.env.PUB ?? '';
const anon = process.env.ANON ?? '';
const env = process.env.APP_ENV ?? '';
const require = process.env.REQUIRE === '1';
const key = pub || anon;
const errors = [];
const warns = [];

const decodeJwt = (t) => {
  try { return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
};
const kind = (k) => {
  if (!k) return 'ไม่ได้ตั้ง';
  if (k.startsWith('sb_secret_')) return 'SECRET KEY (ห้ามใช้)';
  if (k.startsWith('sb_publishable_')) return 'Publishable key';
  const c = decodeJwt(k);
  if (c?.role === 'service_role') return 'service_role JWT (ห้ามใช้)';
  if (c?.role === 'anon') return 'anon JWT (legacy)';
  return 'รูปแบบไม่รู้จัก';
};
for (const [name, v] of [['VITE_SUPABASE_PUBLISHABLE_KEY', pub], ['VITE_SUPABASE_ANON_KEY', anon]]) {
  const k = kind(v);
  if (k.includes('ห้ามใช้')) errors.push(`${name} เป็น ${k}`);
  if (k === 'รูปแบบไม่รู้จัก') errors.push(`${name} ไม่ใช่ Publishable key หรือ anon JWT`);
}
if (!url || !key) (require ? errors : warns).push('ยังไม่ได้ตั้ง VITE_SUPABASE_URL และ/หรือ VITE_SUPABASE_PUBLISHABLE_KEY');
if (url && !/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(url)) errors.push('VITE_SUPABASE_URL ต้องเป็น https://<project-ref>.supabase.co');
if (url && anon && decodeJwt(anon)?.ref && !url.includes(decodeJwt(anon).ref)) errors.push('anon key เป็นของ Project อื่น (ref ไม่ตรงกับ URL)');
if (env && !['demo', 'production'].includes(env)) errors.push('VITE_APP_ENV ต้องเป็น demo หรือ production');
if (require && env !== 'production') warns.push('VITE_APP_ENV ไม่ใช่ production');

const mask = (v) => (v ? `${v.slice(0, 15)}… (ยาว ${v.length})` : '—');
const table = [
  '| ตัวแปร | สถานะ |', '|---|---|',
  `| VITE_SUPABASE_URL | ${url || 'ไม่ได้ตั้ง'} |`,
  `| VITE_SUPABASE_PUBLISHABLE_KEY | ${kind(pub)} ${pub ? mask(pub) : ''} |`,
  `| VITE_SUPABASE_ANON_KEY | ${kind(anon)} ${anon && !anon.startsWith('sb_') ? '(JWT)' : ''} |`,
  `| VITE_APP_ENV | ${env || 'ไม่ได้ตั้ง (ใช้ demo)'} |`,
].join('\n');
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ตรวจ GitHub Variables\n${table}\n`);
for (const w of warns) console.log(`::warning::${w}`);
for (const e of errors) console.log(`::error::${e}`);
process.exit(errors.length ? 1 : 0);

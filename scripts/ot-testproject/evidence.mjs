// รวมหลักฐานตรวจรับจาก artifact ของ workflow ot-testproject → Markdown (ไม่มีรหัสผ่าน/Token/ข้อมูลส่วนบุคคล)
// ใช้: node evidence.mjs <โฟลเดอร์ artifacts> <ไฟล์ผลลัพธ์>  env: SHA R_AUTHORIZE R_PREPARE R_E2E R_CLEANUP GITHUB_*
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [root, dst] = process.argv.slice(2);
const files = [];
const walk = (d) => { if (!existsSync(d)) return; for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
walk(root);
const find = (name) => files.find((f) => f.endsWith(`/${name}`));
const read = (name) => (find(name) ? readFileSync(find(name), 'utf8') : '');
const cell = (v) => String(v ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');
const env = process.env;

const acc = read('acceptance.psv').trim().split('\n').filter(Boolean).map((l) => l.split('|'));
const e2e = read('e2e-summary.json') ? JSON.parse(read('e2e-summary.json')) : null;
// psql พิมพ์ข้อผิดพลาดเป็น "psql:<ไฟล์>:<บรรทัด>: ERROR:  CLEANUP_FAIL: …" → ตัดส่วนนำหน้าออก เก็บเฉพาะข้อความผล
const cleanup = [...new Set(read('db.log').split('\n').filter((l) => /CLEANUP_(OK|FAIL): /.test(l)).map((l) => l.slice(l.search(/CLEANUP_(OK|FAIL): /))))];
const shots = files.filter((f) => f.endsWith('.png')).map((f) => f.split('/').pop()).sort();
const sqlSha = read('sql-sha256.txt').trim().split('\n').filter(Boolean).map((l) => l.split(/\s+/)).map(([h, f]) => `| ${f.split('/').pop()} | ${h.slice(0, 16)}… |`);
const summary = acc.find((r) => r[0] === '100');
const icon = (r) => (r === 'success' ? '✅ success' : r === 'skipped' ? '⏭ skipped' : `❌ ${r || 'ไม่ทราบ'}`);

const md = [
  '# หลักฐานตรวจรับระบบ OT บน Supabase โครงการทดสอบ',
  '',
  '| รายการ | ค่า |', '|---|---|',
  `| Commit ที่ทดสอบ (PR #25) | ${env.SHA ?? '-'} |`,
  `| GitHub Actions run | ${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID} |`,
  `| ผู้สั่ง | ${env.GITHUB_ACTOR ?? '-'} |`,
  `| เวลาจัดทำ (UTC) | ${new Date().toISOString()} |`,
  `| โครงการทดสอบ | ${cell(acc.find((r) => r[0] === '0')?.[3] ?? '-')} |`,
  '',
  '## ผลแต่ละงาน', '', '| งาน | ผล |', '|---|---|',
  `| ตรวจสิทธิ์ผู้สั่ง/commit | ${icon(env.R_AUTHORIZE)} |`,
  `| ติดตั้ง + ตรวจรับฐานข้อมูล | ${icon(env.R_PREPARE)} |`,
  `| E2E ผ่านหน้าเว็บ | ${icon(env.R_E2E)} |`,
  `| ล้างบัญชีสาธิต + ตรวจผล | ${icon(env.R_CLEANUP)} |`,
  '',
  '## ตรวจรับฐานข้อมูล (ไฟล์ 5)', '',
  summary ? `**${summary[2]}** — ${cell(summary[3])}` : 'ไม่มีผล', '',
  '| no | รายการ | ผล | รายละเอียด |', '|---|---|---|---|',
  ...acc.map((c) => `| ${c.slice(0, 4).map(cell).join(' | ')} |`),
  '',
  '## E2E ผ่านหน้าเว็บ', '',
  e2e?.stats ? `ผ่าน ${e2e.stats.expected} · ไม่ผ่าน ${e2e.stats.unexpected} · ข้าม ${e2e.stats.skipped}` : 'ไม่มีผล (ไม่ได้รัน)', '',
  '| ขั้น | ผล |', '|---|---|', ...(e2e?.tests ?? []).map((t) => `| ${cell(t.title)} | ${t.status} |`),
  '', `ภาพหน้าจอ (ข้อมูลสาธิต): ${shots.join(', ') || '-'}`,
  '',
  '## ล้างบัญชีสาธิต', '', ...(cleanup.length ? cleanup.map((l) => `- ${cell(l)}`) : ['- ไม่มีผล']),
  '',
  '## ลายนิ้วมือไฟล์ SQL ที่ใช้ (SHA-256)', '', '| ไฟล์ | SHA-256 |', '|---|---|', ...sqlSha,
  '',
  'เอกสารนี้ไม่มีรหัสผ่าน Token หรือข้อมูลส่วนบุคคล · ข้อมูลทั้งหมดเป็นข้อมูลสาธิตในโครงการทดสอบ',
].join('\n') + '\n';
mkdirSync(dirname(dst), { recursive: true });
writeFileSync(dst, md);
if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md);
console.log(md);

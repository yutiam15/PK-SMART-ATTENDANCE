// สรุปผล E2E จากรายงาน JSON ของ Playwright: เก็บเฉพาะชื่อขั้นและผล (ไม่เก็บข้อความ error ซึ่งอาจมีค่าที่กรอก)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const [src, dst] = process.argv.slice(2);
const out = { stats: null, tests: [] };
if (existsSync(src)) {
  const r = JSON.parse(readFileSync(src, 'utf8'));
  const s = r.stats ?? {};
  out.stats = { expected: s.expected ?? 0, unexpected: s.unexpected ?? 0, skipped: s.skipped ?? 0, flaky: s.flaky ?? 0, duration_ms: Math.round(s.duration ?? 0) };
  const walk = (x) => { for (const su of x.suites ?? []) walk(su); for (const sp of x.specs ?? []) out.tests.push({ title: sp.title, status: sp.tests?.[0]?.results?.at(-1)?.status ?? 'not-run' }); };
  walk(r);
}
writeFileSync(dst, JSON.stringify(out, null, 2));
console.log(out.stats ? `E2E: ผ่าน ${out.stats.expected} · ไม่ผ่าน ${out.stats.unexpected} · ข้าม ${out.stats.skipped}` : 'E2E: ไม่มีรายงาน (ไม่ได้รัน)');

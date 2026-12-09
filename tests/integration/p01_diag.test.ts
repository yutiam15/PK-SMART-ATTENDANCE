// P01/P01b และชุดวินิจฉัย diag_p01_functions.sql
// - ฐานตรงกับ Repository → ตรงทุกไบต์ 48 ตัว ความปลอดภัย "ตรง" ทุกแถว
// - จำลองสาเหตุที่พบบน Production: source ถูกแปลงเป็น CRLF ระหว่างคัดลอก → P01 PASS (ระบุจำนวนที่ต่างเฉพาะขึ้นบรรทัด)
// - ความเข้มงวดไม่ลดลง: แก้ตรรกะ / เพิ่มช่องว่างท้ายบรรทัด → P01 FAIL · เปลี่ยน search_path / ให้ anon EXECUTE → P01b FAIL
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createDb, pool } from './db';

const DBNAME = 'pksa_diag';
let db: pg.Pool;
const runFile = (f: string) =>
  execFileSync('psql', ['-X', '-q', '-At', '-F', ' | ', '-v', 'ON_ERROR_STOP=1', '-d', DBNAME, '-f', `supabase/ops/${f}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const rows = (out: string) => out.split('\n').filter(Boolean).map((l) => l.split(' | '));
const post = () => rows(runFile('set3_postcheck.sql'));
const diag = () => rows(runFile('diag_p01_functions.sql'));
const rewrite = (schema: string, name: string, js: string) => db.query(
  `do $$ declare d text; begin select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = '${schema}' and p.proname = '${name}'; execute ${js}; end $$`);

beforeAll(async () => { createDb(DBNAME); db = pool(DBNAME); }, 120_000);
afterAll(async () => { await db?.end(); });

describe('P01 / P01b / ชุดวินิจฉัย', () => {
  it('ฐานตรงกับ Repository: ตรงทุกไบต์ 48/48 · ความปลอดภัยตรงทุกแถว · P01 และ P01b PASS', () => {
    const d = diag();
    expect(d).toHaveLength(48);
    for (const r of d) { expect(r[2], r[1]).toBe('ตรงทุกไบต์'); expect(r[9], r[1]).toBe('ตรง'); expect(r[3]).toBe(r[4]); }
    const p = post();
    expect(p.find((x) => x[0] === 'P01')).toEqual(expect.arrayContaining(['PASS', 'ครบ · ตรงทุกไบต์ 48/48']));
    expect(p.find((x) => x[0] === 'P01b')?.[2]).toBe('PASS');
  });

  it('source เป็น CRLF (สาเหตุ Production): P01 PASS แจ้งจำนวน · วินิจฉัย = ต่างเฉพาะขึ้นบรรทัด (CRLF) · ความปลอดภัยตรง', async () => {
    await rewrite('app', 'is_staff_viewer', `replace(d, E'\\n', E'\\r\\n')`);
    await rewrite('public', 'get_my_status', `replace(d, E'\\n', E'\\r\\n')`);
    const p01 = post().find((x) => x[0] === 'P01')!;
    expect(p01[2]).toBe('PASS');
    expect(p01[3]).toBe('ครบ · ตรงทุกไบต์ 46/48 · ต่างเฉพาะขึ้นบรรทัด (CRLF) 2 ตัว — ตรรกะเหมือนเดิม');
    const crlf = diag().filter((r) => r[2] === 'ต่างเฉพาะขึ้นบรรทัด (CRLF)');
    expect(crlf.map((r) => r[1]).sort()).toEqual(['app.is_staff_viewer()', 'public.get_my_status()']);
    for (const r of crlf) { expect(r[0]).toBe('2'); expect(Number(r[6])).toBeGreaterThan(0); expect(r[9]).toBe('ตรง'); }
  });

  it('แก้ตรรกะ หรือเพิ่มช่องว่างท้ายบรรทัด → P01 FAIL ระบุชื่อฟังก์ชัน · วินิจฉัยชี้บรรทัดที่ต่าง', async () => {
    await rewrite('public', 'get_dashboard', `regexp_replace(d, E'\\nend', E'\\n  perform 1;\\nend')`);
    await rewrite('app', 'classify_location', `replace(d, E'\\n', E'  \\n')`);
    const p01 = post().find((x) => x[0] === 'P01')!;
    expect(p01[2]).toBe('FAIL');
    expect(p01[3]).toMatch(/^ไม่ตรง: app\.classify_location\(.*public\.get_dashboard\(/);
    const d = diag();
    const dash = d.find((r) => r[1].startsWith('public.get_dashboard('))!;
    expect(dash.slice(0, 3)).toEqual(['1', dash[1], 'เนื้อหาต่าง']);
    expect(dash[8]).toBe('  perform 1;');
    expect(d.find((r) => r[1].startsWith('app.classify_location('))?.[2]).toBe('ต่างเฉพาะช่องว่างท้ายบรรทัด');
  });

  it('เปลี่ยน search_path / ให้ anon EXECUTE / ยกเลิก SECURITY DEFINER → P01b FAIL และวินิจฉัยระบุคุณสมบัติที่ต่าง', async () => {
    await db.query(`alter function app.stamp_actor() set search_path = public`);
    await db.query(`grant execute on function public.get_my_status() to anon`);
    await db.query(`alter function public.get_report(text, date, date, uuid, uuid) security invoker`);
    const p01b = post().find((x) => x[0] === 'P01b')!;
    expect(p01b[2]).toBe('FAIL');
    for (const f of ['app.stamp_actor()', 'public.get_my_status()', 'public.get_report(']) expect(p01b[3]).toContain(f);
    const d = diag();
    expect(d.find((r) => r[1] === 'app.stamp_actor()')?.[9]).toBe('config [search_path=public]≠[search_path=""]');
    expect(d.find((r) => r[1] === 'public.get_my_status()')?.[9]).toBe('EXECUTE [anon,authenticated]≠[authenticated]');
    expect(d.find((r) => r[1].startsWith('public.get_report('))?.[9]).toBe('SECURITY DEFINER false≠true');
    expect(d.find((r) => r[1] === 'app.stamp_actor()')?.[0]).toBe('1');
  });
});

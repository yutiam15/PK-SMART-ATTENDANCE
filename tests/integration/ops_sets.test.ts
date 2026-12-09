// ชุดคำสั่ง SQL ของเจ้าของโครงการ (supabase/ops) บนฐานข้อมูล v1.0.1 ที่สร้างใหม่ + ทดสอบกู้ข้อมูลจริง
// - ชุดที่ 1 (สำรอง+ตรวจ) และชุดที่ 3 (ตรวจรับ) ต้องไม่มี FAIL บนฐานที่ตรงกับ Repository
// - กู้ข้อมูล: สร้างข้อมูลลงเวลา/คำขอแก้ไข/อนุมัติ/วันลา → สำรอง → ลบแถวแบบ superuser (จำลองข้อมูลหาย)
//   → restore_2 ต้องเพิ่มแถวกลับครบ และเนื้อหาตรงกับสำเนาทุกแถว (ไม่ใช่แค่จำนวนเท่ากัน)
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { P, U, ack, asUser, attend, createDb, installTestClock, pool } from './db';

const DBNAME = 'pksa_ops';
let db: pg.Pool;
const runFile = (f: string) =>
  execFileSync('psql', ['-X', '-q', '-At', '-F', ' | ', '-v', 'ON_ERROR_STOP=1', '-d', DBNAME, '-f', `supabase/ops/${f}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const rows = (out: string) => out.trim().split('\n').map((l) => l.split(' | '));
const ORIGINAL = ['attendance_events', 'correction_requests', 'approval_records', 'audit_logs', 'leave_records', 'office_locations', 'privacy_notice_acknowledgements'];
const sameAsBackup = async (t: string) => {
  const cols = (await db.query(`select string_agg(quote_ident(attname), ',' order by attnum) c from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped`, [`backup_v100.${t}`])).rows[0].c;
  return (await db.query(`select count(*)::int n from (select ${cols} from backup_v100.${t} except all select ${cols} from public.${t}) z`)).rows[0].n;
};

beforeAll(async () => {
  createDb(DBNAME);
  db = pool(DBNAME);
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('ชุดคำสั่ง SQL สำหรับ Production', () => {
  it('ชุดที่ 1: สร้างสำเนา backup_v100 และตรวจสำเนาครบ (แถว 00 ไม่ตรง 0) · รันซ้ำไม่เขียนทับ', () => {
    const r = rows(runFile('set1_backup_and_precheck.sql'));
    const r00 = r.find((x) => x[0] === '00')!;
    expect(r00[3]).toMatch(/ไม่ตรง 0 ·/);
    const again = execFileSync('bash', ['-c', `psql -X -q -At -d ${DBNAME} -f supabase/ops/set1_backup_and_precheck.sql 2>&1`], { encoding: 'utf8' });
    expect(again).toContain('ข้ามการสำรอง');
  });

  it('ชุดที่ 2 บนฐานที่ติดตั้งแล้ว → หยุดด้วยข้อความ STOP (ไม่เปลี่ยนแปลง)', () => {
    expect(() => runFile('set2_apply_v1.0.1.sql')).toThrow(/STOP: ฐานข้อมูลติดตั้ง v1.0.1 แล้ว/);
  });

  it('ชุดที่ 3: ฐานตรงกับ Repository → ไม่มี FAIL และ P01, P01b–P13 PASS', () => {
    const r = rows(runFile('set3_postcheck.sql'));
    expect(r.filter((x) => x[2] === 'FAIL')).toEqual([]);
    for (const no of ['P01', 'P01b', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09', 'P10', 'P11', 'P11b', 'P12', 'P13'])
      expect(r.find((x) => x[0] === no)?.[2], no).toBe('PASS');
  });

  it('ตรวจความพร้อมเปิดใช้งาน (check_go_live_readonly): อ่านอย่างเดียวจริง · ขอบเขต TH-17/RLS/anon/สำเนา PASS', () => {
    // บังคับ read-only ทั้ง session: ถ้าไฟล์พยายามเขียนข้อมูลใด ๆ จะ error ทันที
    const out = execFileSync('psql', ['-X', '-q', '-At', '-F', ' | ', '-v', 'ON_ERROR_STOP=1', '-d', DBNAME, '-f', 'supabase/ops/check_go_live_readonly.sql'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on' } });
    const r = rows(out);
    expect(r.map((x) => x[0])).toEqual(Array.from({ length: 16 }, (_, i) => `G${String(i + 1).padStart(2, '0')}`));
    for (const no of ['G01', 'G02', 'G03', 'G04', 'G05', 'G10', 'G11', 'G12']) expect(r.find((x) => x[0] === no)?.[2], no).toBe('PASS');
    expect(r.find((x) => x[0] === 'G03')?.[3]).not.toContain('✘');
    expect(r.every((x) => ['PASS', 'FAIL', 'รอทำ', 'INFO'].includes(x[2]))).toBe(true);
    expect(out).not.toMatch(/@/); // ไม่แสดงอีเมล
  });

  it('กู้ข้อมูลจากสำเนา: ลงเวลา/คำขอแก้ไข/อนุมัติ/Audit/วันลา กลับมาครบและเนื้อหาตรงทุกแถว', async () => {
    // สร้างข้อมูลจริงผ่าน RPC (ข้อมูลสมมติ)
    await installTestClock(db);
    for (const u of [U.director, U.staff1, U.staff2]) await ack(db, u);
    const e1 = await attend(db, U.staff1, '2026-12-14T08:20:00+07:00');
    await attend(db, U.staff1, '2026-12-14T16:40:00+07:00', { type: 'CHECK_OUT' });
    const e2 = await attend(db, U.staff2, '2026-12-14T08:30:00+07:00', { ...P.bangkok, workType: 'OFFICIAL_TRAVEL', detail: 'ประชุม (สมมติ)', reason: 'เดินทางไปราชการ (สมมติ)', ref: 'ที่ สมมติ 1/2569' });
    expect([e1.ok, e2.ok]).toEqual([true, true]);
    const now = { now: '2026-12-15T09:00:00+07:00' };
    const [s] = await asUser(db, U.staff2, `select public.submit_correction_request('2026-12-14','FORGOT','CHECK_OUT','2026-12-14T16:35:00+07:00','OFFICE',null,'ลืมลงเวลาออก (สมมติ)',null) as r`, [], now);
    expect(s.r.ok).toBe(true);
    const list = (await asUser(db, U.director, `select public.list_pending_approvals() as r`, [], now))[0].r;
    for (const c of list.corrections) await asUser(db, U.director, `select public.decide_correction_request($1,'APPROVED','') as r`, [c.id], now);
    for (const ev of list.events) await asUser(db, U.director, `select public.decide_attendance_event($1,'APPROVED','') as r`, [ev.id], now);
    await asUser(db, U.hr, `insert into public.leave_records(organization_id,user_id,leave_type,start_date,end_date) select organization_id, $1, 'SICK', '2026-12-16', '2026-12-16' from public.profiles where id = $1`, [U.staff1]);
    const before = Object.fromEntries(await Promise.all(ORIGINAL.map(async (t) => [t, (await db.query(`select count(*)::int n from public.${t}`)).rows[0].n])));
    expect(before.correction_requests).toBeGreaterThan(0);
    expect(before.approval_records).toBeGreaterThan(0);

    // สำรองใหม่ให้มีข้อมูลข้างต้น (ทดสอบเท่านั้น: ลบสำเนาเก่าในฐานทดสอบ)
    await db.query('drop schema backup_v100 cascade');
    runFile('set1_backup_and_precheck.sql');
    // ให้สำเนามีโครงสร้างแบบ v1.0.0 (ยังไม่มีคอลัมน์ที่ v1.0.1 เพิ่ม) เหมือนสำเนาที่ถ่ายบน Production ก่อนอัปเกรด
    await db.query('alter table backup_v100.correction_requests drop column review_flags; alter table backup_v100.office_locations drop column change_reason');

    // จำลองข้อมูลหาย (superuser ข้าม trigger/FK) — สถานการณ์ที่ต้องกู้จริง
    await db.query(`set session_replication_role = replica;
      delete from public.approval_records; delete from public.attendance_events; delete from public.correction_requests;
      delete from public.leave_records; delete from public.privacy_notice_acknowledgements; delete from public.office_locations;
      delete from public.audit_logs where id in (select id from public.audit_logs order by id limit 15);
      set session_replication_role = origin;`);
    const pre = rows(runFile('restore_1_preview.sql'));
    expect(Number(pre.find((x) => x[0] === 'attendance_events')![3])).toBe(before.attendance_events);

    const out = execFileSync('bash', ['-c', `psql -X -q -At -F ' | ' -v ON_ERROR_STOP=1 -d ${DBNAME} -f supabase/ops/restore_2_missing_rows.sql 2>&1`], { encoding: 'utf8' });
    const post = rows(out.split('\n').filter((l) => l.includes(' | ')).join('\n'));
    expect(post.filter((x) => x[0] !== '(สำเนาถ่ายเมื่อ)' && Number(x[3]) > 0)).toEqual([]);
    for (const t of ORIGINAL) expect(await sameAsBackup(t), t).toBe(0);
    // ไม่สร้างซ้ำเมื่อรันอีกครั้ง · identity ไม่ชน · มีบันทึก DATA_RESTORE
    expect(execFileSync('bash', ['-c', `psql -X -q -d ${DBNAME} -f supabase/ops/restore_2_missing_rows.sql 2>&1`], { encoding: 'utf8' })).toContain('ไม่มีแถวต้องกู้');
    await db.query(`insert into public.audit_logs(action, entity_type) values ('TEST','x')`);
    expect((await db.query(`select count(*)::int n from public.audit_logs where action = 'DATA_RESTORE'`)).rows[0].n).toBe(2);
  });
});

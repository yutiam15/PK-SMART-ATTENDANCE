import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calendarDays, fiscalRange, fiscalYear, leaveDays, parseR0703, parseThaiDate, parseTsv, summarizeLeaves, workingDays } from '../../src/lib/leave';

// ข้อมูลสมมติทั้งหมด
const people = [
  { id: 'u1', first_name: 'นางสาวทดสอบ', last_name: 'หนึ่ง', employee_code: 'T001' },
  { id: 'u2', first_name: 'สมมติ', last_name: 'สอง', employee_code: 'T002' },
  { id: 'u3a', first_name: 'นายซ้ำ', last_name: 'ชื่อเดียว', employee_code: 'T003' },
  { id: 'u3b', first_name: 'ซ้ำ', last_name: 'ชื่อเดียว', employee_code: 'T004' },
];
const sample = readFileSync('tests/fixtures/r0703-sample.tsv', 'utf8');

describe('ปีงบประมาณและวันทำการ', () => {
  it('ปีงบประมาณเริ่ม 1 ต.ค.', () => {
    expect(fiscalYear('2026-09-30')).toBe(2569);
    expect(fiscalYear('2026-10-01')).toBe(2570);
    expect(fiscalRange(2570)).toEqual({ from: '2026-10-01', to: '2027-09-30' });
  });
  it('วันทำการไม่นับเสาร์–อาทิตย์และวันหยุด', () => {
    expect(workingDays('2026-11-16', '2026-11-22')).toBe(5);              // จ.–อา.
    expect(workingDays('2026-11-16', '2026-11-22', new Set(['2026-11-18']))).toBe(4);
    expect(workingDays('2026-11-21', '2026-11-22')).toBe(0);
    expect(calendarDays('2026-11-30', '2026-12-01')).toBe(2);
    expect(leaveDays({ user_id: 'x', leave_type: 'SICK', start_date: '2026-11-16', end_date: '2026-11-17', days: '0.5' })).toBe(0.5);
    expect(leaveDays({ user_id: 'x', leave_type: 'SICK', start_date: '2026-11-16', end_date: '2026-11-17', days: null })).toBe(2);
  });
  it('สรุปครั้ง/วันตามปีงบประมาณ (นับตามวันเริ่มลา)', () => {
    const s = summarizeLeaves([
      { user_id: 'a', leave_type: 'VACATION', start_date: '2026-10-07', end_date: '2026-10-07', days: 0.5 },
      { user_id: 'a', leave_type: 'VACATION', start_date: '2026-11-13', end_date: '2026-11-13', days: 1 },
      { user_id: 'a', leave_type: 'SICK', start_date: '2026-09-30', end_date: '2026-10-01', days: 2 },  // ปีงบก่อน
    ], fiscalRange(2570));
    expect(s).toEqual({ a: { VACATION: { count: 2, days: 1.5 } } });
  });
});

describe('อ่านรายงานการลารายบุคคล (R0703)', () => {
  it('แยกเซลล์ที่มีขึ้นบรรทัดในเครื่องหมายคำพูด · วันที่ พ.ศ.', () => {
    expect(parseTsv('a\t"x\ny"\tb\r\nc')).toEqual([['a', 'x\ny', 'b'], ['c']]);
    expect(parseThaiDate('07/10/2569')).toBe('2026-10-07');
    expect(parseThaiDate('31/02/2569')).toBeNull();
  });
  it('อ่านครบ ผลรวมตรง จับคู่ชื่อ (ไม่สนคำนำหน้า) ชื่อซ้ำให้เลือก ชื่อไม่พบแจ้งปัญหา', () => {
    const r = parseR0703(sample, people);
    expect(r.people).toBe(4);
    expect(r.totalsOk).toBe(true);
    expect(r.period).toContain('01/10/2569');
    const one = r.rows.filter((x) => x.name === 'นางสาวทดสอบ หนึ่ง');
    expect(one.map((x) => [x.leave_type, x.start_date, x.end_date, x.days, x.candidates.map((c) => c.id)])).toEqual([
      ['VACATION', '2026-10-07', '2026-10-07', 0.5, ['u1']], ['SICK', '2026-11-30', '2026-12-01', 2, ['u1']]]);
    const two = r.rows.filter((x) => x.name === 'นายสมมติ สอง');
    expect(two[0]).toMatchObject({ leave_type: null, problem: 'ไม่ใช่การลา (มาสาย/ขาดราชการ) — ไม่นำเข้า' });
    expect(two[1]).toMatchObject({ leave_type: 'VACATION', days: 4 }); expect(two[1].problem).toBeUndefined();
    const dup = r.rows.find((x) => x.name === 'นายซ้ำ ชื่อเดียว')!;
    expect(dup).toMatchObject({ leave_type: 'PERSONAL' }); expect(dup.problem).toBeUndefined();
    expect(dup.candidates.map((c) => c.id)).toEqual(['u3a', 'u3b']);
    expect(r.rows.find((x) => x.name === 'นางไม่มี ในระบบ')).toMatchObject({ leave_type: 'SICK_NECESSARY', problem: 'ไม่พบชื่อนี้ในระบบ' });
  });
  it('ผลรวมไม่ตรง · จำนวนวันเกินช่วงวันที่ · วันที่ผิด', () => {
    const bad = sample.replace('0.5', '0.7').replace('20/11/2569\t\t\t\t4', '20/11/2569\t\t\t\t5').replace('02/10/2569\t02/10/2569', '02/10/2569\t99/10/2569');
    const r = parseR0703(bad, people);
    expect(r.totalsOk).toBe(false);
    expect(r.rows.find((x) => x.days === 0.7)?.problem).toBe('จำนวนวันไม่ถูกต้อง');
    expect(r.rows.find((x) => x.days === 5)?.problem).toBe('จำนวนวันมากกว่าช่วงวันที่');
    expect(r.rows.find((x) => x.name === 'นายซ้ำ ชื่อเดียว')?.problem).toBe('วันที่ไม่ถูกต้อง');
  });
});

import { describe, expect, it } from 'vitest';
import { bangkokDateISO, bangkokToISO, monthRange, thaiDate, thaiDateLong, thaiTime, workDateThai } from '../../src/lib/thaiDate';

describe('วันที่ภาษาไทย ปีพุทธศักราช เลขอารบิก (Asia/Bangkok)', () => {
  it('แสดงปี พ.ศ. และเลขอารบิก', () => {
    expect(thaiDate('2026-12-07T01:20:00Z')).toBe('7 ธันวาคม 2569');
    expect(thaiDateLong('2026-12-07T01:20:00Z')).toBe('วันจันทร์ที่ 7 ธันวาคม 2569');
  });
  it('ไม่มีเลขไทย', () => {
    expect(thaiDateLong('2026-12-07T01:20:00Z')).not.toMatch(/[๐-๙]/);
    expect(thaiTime('2026-12-07T01:20:05Z')).toBe('08:20:05 น.');
  });
  it('ข้ามวัน: 17:30Z = 00:30 ของวันถัดไปเวลาไทย', () => {
    expect(bangkokDateISO('2026-12-07T17:30:00Z')).toBe('2026-12-08');
    expect(bangkokDateISO('2026-12-07T16:59:59Z')).toBe('2026-12-07');
  });
  it('work_date ไม่เลื่อนวันไม่ว่าเครื่องอยู่เขตเวลาใด', () => {
    expect(workDateThai('2026-01-01')).toBe('1 มกราคม 2569');
  });
  it('แปลงเวลาไทยเป็น UTC', () => {
    expect(bangkokToISO('2026-12-07', '08:30')).toBe('2026-12-07T01:30:00.000Z');
  });
  it('ช่วงเดือน (รวมปีอธิกสุรทิน)', () => {
    expect(monthRange(2028, 2)).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthRange(2026, 12)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});

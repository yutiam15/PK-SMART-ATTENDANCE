import { describe, expect, it } from 'vitest';
import { parseStaffTable, stripPrefix } from '../../src/lib/bulkInvite';

// ข้อมูลจำลองทั้งหมด (ไม่ใช่บุคลากรจริง)
const T = '\t';
const sheet = [
  'รายชื่อข้าราชการและลูกจ้าง',
  'สำนักงานทดสอบ',
  ['ลำดับ', 'รหัส', 'ชื่อ', 'นามสกุล', 'ตำแหน่ง', 'เบอร์โทร', 'E-mail', 'หมายเหตุ'].join(T),
  ['1', '10001', 'นายสมมุติ', 'ทดสอบ', 'ผอ.', '0800000000', 'Somm@Example.invalid', ''].join(T),
  ['2', '10002', 'นางสาว ทดลอง', 'ใจดี', 'นตง.', '0800000001', 'tl@example.invalid', ''].join(T),
  ['3', '10003', 'นางจำลอง', 'สุขใจ', 'พสต.', '', 'tl@example.invalid', ''].join(T),
  ['4', '', 'นายไม่มี', 'อีเมล', 'พขร.', '0800000003', '', ''].join(T),
  ['5', '10005', 'ว่าที่ร.ต.ตัวอย่าง', 'ยศ', 'นจท.', '', 'rank@example.invalid', ''].join(T),
  ['6', 'A B', 'นายรหัส', 'ผิด', '', '', 'bad@example.invalid', ''].join(T),
].join('\r\n');

describe('bulk invite parser', () => {
  const rows = parseStaffTable(sheet, { emails: ['rank@example.invalid'] });

  it('ข้ามชื่อเอกสารและหัวตาราง อ่านเฉพาะแถวบุคลากร', () => {
    expect(rows.map((r) => r.line)).toEqual([4, 5, 6, 7, 8, 9]);
  });

  it('จับคอลัมน์จากหัวตาราง ตัดคำนำหน้า และแปลงอีเมลเป็นตัวพิมพ์เล็ก', () => {
    expect(rows[0]).toMatchObject({ code: '10001', first: 'สมมุติ', last: 'ทดสอบ', position: 'ผอ.', email: 'somm@example.invalid' });
    expect(rows[0].problem).toBeUndefined();
    expect(rows[1].first).toBe('ทดลอง');
    expect(rows[2].first).toBe('จำลอง');
    expect(rows[4].first).toBe('ตัวอย่าง');
  });

  it('ไม่เก็บเบอร์โทรศัพท์', () => {
    expect(JSON.stringify(rows)).not.toContain('0800000000');
  });

  it('รายงานปัญหาแต่ละแถว', () => {
    expect(rows[2].problem).toContain('อีเมลซ้ำในตาราง');
    expect(rows[3].problem).toContain('ไม่มีอีเมล');
    expect(rows[3].problem).toContain('ไม่มีรหัส');
    expect(rows[4].problem).toContain('มีบัญชีอยู่แล้ว');
    expect(rows[5]).toMatchObject({ code: 'AB', note: 'แปลงรหัส "A B" เป็น "AB"' });
  });

  it('แปลงรหัสลูกจ้างอักษรไทยเป็นรหัสที่ฐานข้อมูลรับได้ และแจ้งไว้ในหมายเหตุ', () => {
    const r = parseStaffTable([['8', 'ส 123', 'นายลูก', 'จ้าง', 'พสต.3', '', 'emp@example.invalid'].join(T), ['9', 'ศ 123', 'นายซ้ำ', 'รหัส', 'พสต.4', '', 'emp2@example.invalid'].join(T)].join('\n'));
    expect(r[0]).toMatchObject({ code: 'S123', note: 'แปลงรหัส "ส 123" เป็น "S123"' });
    expect(r[0].problem).toBeUndefined();
    expect(r[1].problem).toContain('รหัสซ้ำในตาราง');
  });

  it('ใช้ลำดับคอลัมน์มาตรฐานเมื่อวางมาโดยไม่มีหัวตาราง', () => {
    const r = parseStaffTable(['7', '10007', 'นายไร้', 'หัวตาราง', 'นตง.', '0800000007', 'nh@example.invalid'].join(T));
    expect(r[0]).toMatchObject({ code: '10007', first: 'ไร้', last: 'หัวตาราง', email: 'nh@example.invalid' });
  });

  it('ตัดคำนำหน้าเฉพาะที่ต้นชื่อ', () => {
    expect(stripPrefix('  นาย สมชาย ')).toBe('สมชาย');
    expect(stripPrefix('ดร.สมหญิง')).toBe('สมหญิง');
    expect(stripPrefix('สมนาย')).toBe('สมนาย');
  });
});

import { parseEmailUpdates } from '../../src/lib/bulkInvite';
describe('parseEmailUpdates (ข้อมูลจำลอง)', () => {
  const users = [
    { id: 'u1', employee_code: '20001', first_name: 'สมมุติ', last_name: 'หนึ่ง', email: 'one@agency.invalid' },
    { id: 'u2', employee_code: 'S101', first_name: 'ลูกจ้าง', last_name: 'สอง', email: 'two@agency.invalid' },
    { id: 'u3', employee_code: '30003', first_name: 'มี', last_name: 'แล้ว', email: 'three@example.invalid' },
  ];
  it('จับคู่ด้วยรหัส (รวมรหัสอักษรไทย) เลือกอีเมลใหม่แม้วางทั้งคอลัมน์เดิมและใหม่ · ข้ามหัวตาราง', () => {
    const rows = parseEmailUpdates([
      'รายชื่อแก้อีเมล', 'ลำดับ\tรหัส\tชื่อ\tอีเมลเดิม\tอีเมลใหม่',
      '1\t20001\tนายสมมุติ หนึ่ง\tone@agency.invalid\tOne.New@Example.invalid',
      '2\tส 101\tลูกจ้าง สอง\ttwo@agency.invalid\ttwo.new@example.invalid',
    ].join('\n'), users);
    expect(rows.map((r) => [r.userId, r.email, r.problem])).toEqual([['u1', 'one.new@example.invalid', undefined], ['u2', 'two.new@example.invalid', undefined]]);
    expect(rows[0]).toMatchObject({ code: '20001', name: 'สมมุติ หนึ่ง', oldEmail: 'one@agency.invalid' });
  });
  it('แจ้งปัญหา: ไม่พบรหัส · ไม่มีอีเมล · อีเมลผิด · เหมือนเดิม · ซ้ำบัญชีอื่น · ซ้ำในตาราง', () => {
    const rows = parseEmailUpdates(['99999\tx@example.invalid', '20001', '20001\tbad@', '30003\tthree@example.invalid',
      'S101\tthree@example.invalid', '20001\tdup@example.invalid', 'S101\tdup@example.invalid'].join('\n'), users);
    expect(rows.map((r) => r.problem)).toEqual(['ไม่พบรหัสนี้ในระบบ', 'ไม่มีอีเมลใหม่', 'อีเมลไม่ถูกต้อง', 'อีเมลเหมือนเดิม', 'อีเมลซ้ำกับบัญชีอื่น', undefined, 'อีเมลซ้ำกับแถว 6']);
  });
  it('อีเมลราชการ oag.go.th ได้หมายเหตุเตือน', () => {
    expect(parseEmailUpdates('20001\tnew@oag.go.th', users)[0].note).toMatch(/อีเมลราชการ/);
  });
});

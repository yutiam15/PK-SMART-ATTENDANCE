import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { REPORTS, reportFileName } from '../../src/lib/reports';
import { buildReportWorkbook } from '../../src/lib/excel';
import { ATTENDANCE_STATUS, LOCATION_STATUS } from '../../src/lib/labels';

describe('นิยามรายงาน', () => {
  it('มีรายงานครบ 8 ประเภท', () => {
    expect(Object.keys(REPORTS).sort()).toEqual(['ANOMALY', 'BY_GROUP', 'CORRECTIONS', 'DAILY', 'INDIVIDUAL', 'MONTHLY', 'OUTSIDE_OFFICE', 'OUTSIDE_PROVINCE']);
  });
  it('พิกัดละเอียดเฉพาะรายงานที่จำเป็น', () => {
    for (const [k, d] of Object.entries(REPORTS)) {
      const hasLat = d.columns.some((c) => c.key === 'latitude');
      expect(hasLat, k).toBe(d.hasCoordinates);
    }
  });
  it('สถานะพื้นที่ครบ 5 สถานะ และสถานะไม่มี "ขาดราชการ"', () => {
    expect(Object.keys(LOCATION_STATUS)).toEqual(['OFFICE', 'INSIDE_PROVINCE', 'OUTSIDE_PROVINCE', 'LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE']);
    expect(Object.values(ATTENDANCE_STATUS).map((v) => v.label).join()).not.toContain('ขาดราชการ');
  });
  it('ชื่อไฟล์', () => {
    expect(reportFileName('DAILY', '2026-12-07', '2026-12-07')).toBe('PK-SA_DAILY_2026-12-07.xlsx');
  });
});

describe('ส่งออก Excel ภาษาไทย', () => {
  it('ไฟล์ Excel อ่านกลับได้และภาษาไทยไม่เพี้ยน', async () => {
    const { wb } = await buildReportWorkbook('DAILY', {
      organization: 'สำนักงานสาธิต PK-SA (ข้อมูลสมมติ)', from: '2026-12-07', to: '2026-12-07', generated_at: '2026-12-07T10:00:00Z',
      rows: [{ employee_code: 'D-001', full_name: 'สมชาย ทดสอบ', group_name: 'กลุ่มตรวจสอบที่ 1', check_in_at: '2026-12-07T01:20:00Z', check_out_at: null,
        work_type: 'OFFICE', location_status_in: 'OFFICE', attendance_status: 'ON_TIME', approval_status: 'NOT_REQUIRED' }],
    });
    const buf = await wb.xlsx.writeBuffer();
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(buf as ArrayBuffer);
    const ws = back.worksheets[0];
    expect(ws.getCell('A1').value).toBe('สำนักงานสาธิต PK-SA (ข้อมูลสมมติ)');
    expect(ws.getCell('A2').value).toBe('รายงานลงเวลาประจำวัน');
    expect(String(ws.getCell('A3').value)).toContain('7 ธันวาคม 2569');
    expect(ws.getRow(7).getCell(2).value).toBe('สมชาย ทดสอบ');
    expect(ws.getRow(7).getCell(4).value).toBe('08:20 น.');
    expect(ws.getRow(7).getCell(9).value).toBe('ลงเวลาตามกำหนด');
  });
});

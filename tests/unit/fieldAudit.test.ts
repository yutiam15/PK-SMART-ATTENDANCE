// คำสั่ง 039/2569: การแสดงผล "ออกตรวจ ณ หน่วยรับตรวจ" — ไม่มีข้อความ/สีที่สื่อว่ามาสายหรือออกก่อน
import { describe, expect, it } from 'vitest';
import { REPORTS } from '../../src/lib/reports';
import { ATTENDANCE_STATUS, flagText, visibleFlags } from '../../src/lib/labels';

const col = (kind: keyof typeof REPORTS, key: string) => REPORTS[kind].columns.find((c) => c.key === key)!;

describe('สถานะรายวัน', () => {
  it('FIELD_AUDIT / FIELD_AUDIT_REVIEW มีข้อความตามคำสั่ง และไม่ใช้สีเตือน', () => {
    expect(ATTENDANCE_STATUS.FIELD_AUDIT).toEqual({ label: 'ออกตรวจ ณ หน่วยรับตรวจ', tone: 'info' });
    expect(ATTENDANCE_STATUS.FIELD_AUDIT_REVIEW).toEqual({ label: 'รอตรวจสอบประเภทการปฏิบัติงาน', tone: 'neutral' });
    for (const k of ['FIELD_AUDIT', 'FIELD_AUDIT_REVIEW']) {
      expect(['warning', 'danger']).not.toContain(ATTENDANCE_STATUS[k].tone);
      expect(ATTENDANCE_STATUS[k].label).not.toMatch(/สาย|หลังเวลา|ก่อนเวลา|นอกเวลา/);
    }
  });
});

describe('ธงประเมินเวลา', () => {
  const legacy = ['LATE', 'EARLY_LEAVE', 'NON_WORKING_DAY', 'ORIGINAL_WAS_LATE', 'COVERED_BY_ASSIGNMENT', 'SPEED_ANOMALY'];
  it('รายการออกตรวจ: ซ่อนธงประเมินเวลา (รวมข้อมูลเก่า) แต่คงธงตรวจสอบอื่น', () => {
    expect(visibleFlags(legacy, 'AUDIT_FIELD')).toEqual(['COVERED_BY_ASSIGNMENT', 'SPEED_ANOMALY']);
    expect(flagText(legacy, 'AUDIT_FIELD')).not.toMatch(/หลังเวลา|ก่อนเวลา|วันหยุด/);
  });
  it('รายการประเภทอื่นแสดงธงครบตามเดิม', () => {
    expect(visibleFlags(legacy, 'OFFICE')).toEqual(legacy);
    expect(visibleFlags(['LATE'], null)).toEqual(['LATE']);
    expect(flagText(['LATE'], 'OFFICE')).toBe('หลังเวลาที่กำหนด');
    expect(flagText(undefined, 'AUDIT_FIELD')).toBe('');
  });
});

describe('รายงาน Excel/PDF', () => {
  it('รายงานรายวัน: แสดงสถานะออกตรวจตามข้อเท็จจริง', () => {
    expect(col('DAILY', 'attendance_status').value({ attendance_status: 'FIELD_AUDIT' })).toBe('ออกตรวจ ณ หน่วยรับตรวจ');
    expect(col('DAILY', 'attendance_status').value({ attendance_status: 'FIELD_AUDIT_REVIEW' })).toBe('รอตรวจสอบประเภทการปฏิบัติงาน');
  });
  it('รายงานนอกสำนักงาน/ความผิดปกติ: คอลัมน์ข้อสังเกตไม่แสดงมาสาย/ออกก่อนของรายการออกตรวจ', () => {
    for (const k of ['OUTSIDE_OFFICE', 'ANOMALY'] as const) {
      const c = col(k, 'flags');
      expect(c.value({ work_type: 'AUDIT_FIELD', flags: ['LATE', 'NEAR_PROVINCE_EDGE'] })).toBe('ใกล้เส้นเขตจังหวัด');
      expect(c.value({ work_type: 'AUDIT_FIELD', flags: ['LATE'] })).toBe('–');
      expect(c.value({ work_type: 'OFFICE', flags: ['LATE'] })).toBe('หลังเวลาที่กำหนด');
    }
  });
});

// คำสั่ง 039/2569: การแสดงผล "ออกตรวจ ณ หน่วยรับตรวจ" — ไม่มีข้อความ/สีที่สื่อว่ามาสายหรือออกก่อน
import { describe, expect, it } from 'vitest';
import { REPORTS } from '../../src/lib/reports';
import { ATTENDANCE_STATUS, flagText, isFieldAuditDay, visibleFlags } from '../../src/lib/labels';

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

// คำสั่ง 041/2569: แสดงเวลาจริง ไม่จัดเป็นมาสาย/ออกก่อนโดยอัตโนมัติ — ผู้อำนวยการพิจารณาเอง
describe('คำสั่ง 041: เวลาจริงของวันออกตรวจ', () => {
  it('isFieldAuditDay: เฉพาะสถานะออกตรวจ 2 ค่า', () => {
    expect(isFieldAuditDay({ attendance_status: 'FIELD_AUDIT' })).toBe(true);
    expect(isFieldAuditDay({ attendance_status: 'FIELD_AUDIT_REVIEW' })).toBe(true);
    for (const s of ['LATE', 'ON_TIME', 'EARLY_LEAVE', 'PENDING_REVIEW', null]) expect(isFieldAuditDay({ attendance_status: s })).toBe(false);
  });
  it('รายงานรายวัน/รายบุคคล: เวลาเข้า–ออกเป็นเวลาจริง และหมายเหตุบอกว่าไม่ประเมินเวลาอัตโนมัติ', () => {
    for (const k of ['DAILY', 'INDIVIDUAL'] as const) {
      const r = { attendance_status: 'FIELD_AUDIT', check_in_at: '2026-12-07T02:15:00Z', check_out_at: '2026-12-07T07:05:00Z', holiday_name: null };
      expect(col(k, 'check_in_at').value(r)).toContain('09:15');
      expect(col(k, 'check_out_at').value(r)).toContain('14:05');
      expect(col(k, 'holiday_name').value(r)).toBe('เวลาจริง ไม่ประเมินเวลาอัตโนมัติ (ผู้อำนวยการพิจารณา)');
      expect(String(col(k, 'holiday_name').value(r))).not.toMatch(/สาย|ก่อนเวลา|หลังเวลา/);
      expect(col(k, 'holiday_name').value({ attendance_status: 'LATE', holiday_name: null })).toBe('–');
    }
  });
});

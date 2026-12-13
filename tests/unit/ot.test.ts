// คำสั่ง 037/2569 — ตรรกะฝั่งหน้าจอของโมดูล OT
import { describe, expect, it } from 'vitest';
import { fmtMinutes, hours2, nextDay, otErrorText, slotAction, slotRange, sumByPerson, sumOrg, OT_REPORTS, type OtDaily } from '../../src/lib/ot';

describe('slotRange: ช่วงเวลาตามเวลาไทย', () => {
  it('วันเดียว', () => {
    expect(slotRange('2026-12-16', '16:30', '20:30')).toEqual({ start_at: '2026-12-16T09:30:00.000Z', end_at: '2026-12-16T13:30:00.000Z', crossesMidnight: false });
  });
  it('ข้ามเที่ยงคืน (สิ้นสุด ≤ เริ่ม = วันถัดไป) รวมข้ามเดือน/ปี', () => {
    expect(slotRange('2026-12-18', '22:00', '02:00')).toMatchObject({ start_at: '2026-12-18T15:00:00.000Z', end_at: '2026-12-18T19:00:00.000Z', crossesMidnight: true });
    expect(slotRange('2026-12-31', '20:00', '08:00').end_at).toBe('2027-01-01T01:00:00.000Z');
    expect(nextDay('2028-02-28')).toBe('2028-02-29');
  });
  it('ค่าไม่ถูกต้อง → แจ้งผิดพลาด', () => {
    expect(() => slotRange('16/12/2026', '16:30', '20:30')).toThrow();
    expect(() => slotRange('2026-12-16', '4:30', '20:30')).toThrow();
  });
});

describe('ข้อความและตัวเลข', () => {
  it('fmtMinutes / hours2', () => {
    expect(fmtMinutes(210)).toBe('3 ชม. 30 นาที');
    expect(fmtMinutes(120)).toBe('2 ชม.');
    expect(fmtMinutes(45)).toBe('45 นาที');
    expect(fmtMinutes(null)).toBe('–');
    expect(hours2(210)).toBe(3.5);
    expect(hours2(100)).toBe(1.67);
  });
  it('otErrorText: รหัสจากฐานข้อมูล → ข้อความไทย', () => {
    expect(otErrorText('OT_OUTSIDE_WINDOW: ขณะนี้ไม่อยู่ในช่วงเวลา')).toEqual({ code: 'OT_OUTSIDE_WINDOW', text: 'ขณะนี้ไม่อยู่ในช่วงเวลา' });
    expect(otErrorText('new row violates row-level security policy for table "ot_reviews"').code).toBe('FORBIDDEN');
    expect(otErrorText('new row for relation "ot_events" violates check constraint "ot_events_detail_check"').code).toBe('DETAIL_REQUIRED');
    expect(otErrorText('duplicate key value violates unique constraint "ot_events_user_id_slot_id_event_type_key"').code).toBe('DUPLICATE');
    expect(otErrorText("Could not find the table 'public.ot_settings' in the schema cache").code).toBe('NOT_INSTALLED');
  });
});

describe('slotAction: ปุ่มที่ใช้ได้ตามเวลาเซิร์ฟเวอร์', () => {
  const slot = { id: 's', order_id: 'o', work_date: '2026-12-16', start_at: '2026-12-16T09:00:00Z', end_at: '2026-12-16T13:00:00Z' };
  const at = (iso: string) => new Date(iso);
  it('ก่อนเวลา / เริ่มก่อนได้ภายในกำหนด / หมดช่วง', () => {
    expect(slotAction(slot, at('2026-12-16T08:00:00Z'), 30)).toBe('NOT_YET');
    expect(slotAction(slot, at('2026-12-16T08:40:00Z'), 30)).toBe('START');
    expect(slotAction(slot, at('2026-12-16T13:00:00Z'), 30)).toBe('EXPIRED');
  });
  it('เริ่มแล้ว → สิ้นสุด (แม้หลังหมดช่วง) · ครบแล้ว → DONE', () => {
    expect(slotAction(slot, at('2026-12-16T14:00:00Z'), 30, { start_at: '2026-12-16T09:05:00Z', end_at: null })).toBe('END');
    expect(slotAction(slot, at('2026-12-17T10:00:00Z'), 30, { start_at: '2026-12-16T09:05:00Z', end_at: null })).toBe('EXPIRED');
    expect(slotAction(slot, at('2026-12-16T14:00:00Z'), 30, { start_at: '2026-12-16T09:05:00Z', end_at: '2026-12-16T12:00:00Z' })).toBe('DONE');
  });
});

describe('สรุปรายงาน', () => {
  const d = (user_id: string, day: string, day_kind: 'WORKDAY' | 'HOLIDAY', m: Partial<OtDaily>): OtDaily => ({
    user_id, day, day_kind, sessions: 1, actual_minutes: 0, within_minutes: 0, official_minutes: 0, certified_candidate_minutes: 0,
    pending_sessions: 0, cap_minutes: null, claimable_minutes: 0, ...m });
  const daily = [
    d('u1', '2026-12-16', 'WORKDAY', { actual_minutes: 320, within_minutes: 290, official_minutes: 80, certified_candidate_minutes: 210, claimable_minutes: 210 }),
    d('u1', '2026-12-19', 'HOLIDAY', { sessions: 2, actual_minutes: 630, within_minutes: 630, certified_candidate_minutes: 630, claimable_minutes: 420 }),
    d('u2', '2026-12-16', 'WORKDAY', { actual_minutes: 195, within_minutes: 195, official_minutes: 105, pending_sessions: 1 }),
  ];
  it('รายบุคคล: รวมทุกวัน เรียงตามรหัส', () => {
    const r = sumByPerson(daily, { u1: { employee_code: 'D-002', first_name: 'ก' }, u2: { employee_code: 'D-001', first_name: 'ข' } });
    expect(r.map((x) => x.employee_code)).toEqual(['D-001', 'D-002']);
    expect(r[1]).toMatchObject({ sessions: 3, actual_minutes: 950, certified_candidate_minutes: 840, claimable_minutes: 630 });
  });
  it('ทั้งสำนัก: แยกวันทำการ/วันหยุด + รวม (จำนวนคนไม่นับซ้ำ)', () => {
    const [w, h, all] = sumOrg(daily);
    expect(w).toMatchObject({ day_kind: 'WORKDAY', people: 2, sessions: 2, claimable_minutes: 210, pending_sessions: 1 });
    expect(h).toMatchObject({ day_kind: 'HOLIDAY', people: 1, sessions: 2, claimable_minutes: 420 });
    expect(all).toMatchObject({ people: 2, sessions: 4, actual_minutes: 1145, claimable_minutes: 630 });
  });
  it('นิยามรายงานครบ 4 แบบ และระบุว่า "อาจใช้ประกอบการเบิก" ไม่ใช่จำนวนเงิน', () => {
    expect(Object.keys(OT_REPORTS)).toEqual(['PERSON', 'DAY', 'MONTH', 'ORG']);
    const headers = OT_REPORTS.MONTH.columns.map((c) => c.header).join('|');
    expect(headers).toContain('อาจใช้ประกอบการเบิก');
    expect(headers).not.toMatch(/บาท|จำนวนเงิน/);
  });
});

// นิยามรายงาน 8 ประเภท: คอลัมน์และการแปลงค่าเป็นข้อความภาษาไทย (ใช้ร่วมกันทั้งหน้าจอ Excel และหน้าพิมพ์)
import { thaiDateTime, thaiTimeShort, workDateThai } from './thaiDate';
import { APPROVAL_STATUS, ATTENDANCE_STATUS, CORRECTION_TYPE_LABEL, EVENT_TYPE_LABEL, LOCATION_STATUS, WORK_TYPE_LABEL, flagText, isFieldAuditDay, label } from './labels';

export type ReportKind = 'DAILY' | 'MONTHLY' | 'INDIVIDUAL' | 'BY_GROUP' | 'OUTSIDE_OFFICE' | 'OUTSIDE_PROVINCE' | 'ANOMALY' | 'CORRECTIONS';
export interface Column { key: string; header: string; width?: number; value: (r: any) => string | number }

const t = (v: any) => (v == null || v === '' ? '–' : String(v));
const num = (v: any) => (v == null ? '' : Number(v));
const coord = (v: any) => (v == null ? '–' : Number(v).toFixed(6));

const dayCols: Column[] = [
  { key: 'work_date', header: 'วันที่', width: 18, value: (r) => workDateThai(r.work_date) },
  { key: 'employee_code', header: 'รหัส', width: 10, value: (r) => t(r.employee_code) },
  { key: 'full_name', header: 'ชื่อ–นามสกุล', width: 26, value: (r) => t(r.full_name) },
  { key: 'group_name', header: 'กลุ่มตรวจสอบ', width: 24, value: (r) => t(r.group_name) },
  { key: 'check_in_at', header: 'เวลาเข้า', width: 11, value: (r) => thaiTimeShort(r.check_in_at) },
  { key: 'check_out_at', header: 'เวลาออก', width: 11, value: (r) => thaiTimeShort(r.check_out_at) },
  { key: 'work_type', header: 'ประเภทการปฏิบัติราชการ', width: 26, value: (r) => label(WORK_TYPE_LABEL, r.work_type) },
  { key: 'location_status_in', header: 'สถานที่ลงเวลาเข้า', width: 24, value: (r) => label(LOCATION_STATUS, r.location_status_in) },
  { key: 'location_status_out', header: 'สถานที่ลงเวลาออก', width: 24, value: (r) => label(LOCATION_STATUS, r.location_status_out) },
  { key: 'attendance_status', header: 'สถานะ', width: 22, value: (r) => label(ATTENDANCE_STATUS, r.attendance_status) },
  { key: 'approval_status', header: 'การอนุมัติ', width: 14, value: (r) => (r.check_in_at ? label(APPROVAL_STATUS, r.approval_status) : '–') },
  { key: 'holiday_name', header: 'หมายเหตุ', width: 30, value: (r) => [r.holiday_name, isFieldAuditDay(r) ? 'เวลาจริง ไม่ประเมินเวลาอัตโนมัติ (ผู้อำนวยการพิจารณา)' : null].filter(Boolean).join(' · ') || '–' },
];

const eventCols: Column[] = [
  { key: 'reference_no', header: 'เลขอ้างอิง', width: 22, value: (r) => t(r.reference_no) },
  { key: 'work_date', header: 'วันที่', width: 18, value: (r) => workDateThai(r.work_date) },
  { key: 'full_name', header: 'ชื่อ–นามสกุล', width: 26, value: (r) => t(r.full_name) },
  { key: 'group_name', header: 'กลุ่มตรวจสอบ', width: 22, value: (r) => t(r.group_name) },
  { key: 'event_type', header: 'รายการ', width: 12, value: (r) => label(EVENT_TYPE_LABEL, r.event_type) },
  { key: 'effective_time', header: 'เวลา', width: 22, value: (r) => thaiDateTime(r.effective_time) },
  { key: 'work_type', header: 'ประเภทงาน', width: 24, value: (r) => label(WORK_TYPE_LABEL, r.work_type) },
  { key: 'work_detail', header: 'รายละเอียด/เหตุผล', width: 32, value: (r) => [r.work_detail, r.outside_reason].filter(Boolean).join(' · ') || '–' },
  { key: 'location_status', header: 'สถานะพื้นที่', width: 24, value: (r) => label(LOCATION_STATUS, r.location_status) },
  { key: 'latitude', header: 'ละติจูด', width: 12, value: (r) => coord(r.latitude) },
  { key: 'longitude', header: 'ลองจิจูด', width: 12, value: (r) => coord(r.longitude) },
  { key: 'accuracy_meters', header: 'ความแม่นยำ (ม.)', width: 12, value: (r) => (r.accuracy_meters == null ? '–' : Math.round(r.accuracy_meters)) },
  { key: 'distance_from_office', header: 'ระยะจากสำนักงาน (ม.)', width: 14, value: (r) => (r.distance_from_office == null ? '–' : Math.round(r.distance_from_office)) },
  { key: 'approval_status', header: 'การอนุมัติ', width: 14, value: (r) => label(APPROVAL_STATUS, r.approval_status) },
  { key: 'flags', header: 'ข้อสังเกต', width: 32, value: (r) => flagText(r.flags, r.work_type) || '–' },
];

export const REPORTS: Record<ReportKind, { title: string; columns: Column[]; hasCoordinates: boolean }> = {
  DAILY: { title: 'รายงานลงเวลาประจำวัน', columns: dayCols.filter((c) => c.key !== 'work_date'), hasCoordinates: false },
  MONTHLY: {
    title: 'รายงานลงเวลาประจำเดือน', hasCoordinates: false, columns: [
      { key: 'employee_code', header: 'รหัส', width: 10, value: (r) => t(r.employee_code) },
      { key: 'full_name', header: 'ชื่อ–นามสกุล', width: 26, value: (r) => t(r.full_name) },
      { key: 'group_name', header: 'กลุ่มตรวจสอบ', width: 24, value: (r) => t(r.group_name) },
      { key: 'working_days', header: 'วันทำงาน', width: 10, value: (r) => num(r.working_days) },
      { key: 'checked_in_days', header: 'ลงเวลา (วัน)', width: 12, value: (r) => num(r.checked_in_days) },
      { key: 'late', header: 'หลังเวลา', width: 10, value: (r) => num(r.late) },
      { key: 'early_leave', header: 'ออกก่อนเวลา', width: 12, value: (r) => num(r.early_leave) },
      { key: 'on_leave', header: 'ลา', width: 8, value: (r) => num(r.on_leave) },
      { key: 'official_duty', header: 'ไปราชการ', width: 10, value: (r) => num(r.official_duty) },
      { key: 'pending_review', header: 'รอตรวจสอบ', width: 11, value: (r) => num(r.pending_review) },
      { key: 'not_checked_in', header: 'ยังไม่ลงเวลา', width: 12, value: (r) => num(r.not_checked_in) },
    ],
  },
  INDIVIDUAL: { title: 'รายงานรายบุคคล', columns: dayCols, hasCoordinates: false },
  BY_GROUP: {
    title: 'รายงานแยกตามกลุ่มตรวจสอบ', hasCoordinates: false, columns: [
      { key: 'group_name', header: 'กลุ่มตรวจสอบ', width: 28, value: (r) => t(r.group_name) },
      { key: 'people', header: 'จำนวนบุคลากร', width: 12, value: (r) => num(r.people) },
      { key: 'person_days', header: 'คน-วันทำงาน', width: 12, value: (r) => num(r.person_days) },
      { key: 'checked_in', header: 'ลงเวลาแล้ว', width: 12, value: (r) => num(r.checked_in) },
      { key: 'late', header: 'หลังเวลา', width: 10, value: (r) => num(r.late) },
      { key: 'outside_office', header: 'นอกสำนักงาน', width: 12, value: (r) => num(r.outside_office) },
      { key: 'outside_province', header: 'นอกจังหวัด', width: 12, value: (r) => num(r.outside_province) },
      { key: 'on_leave', header: 'ลา', width: 8, value: (r) => num(r.on_leave) },
      { key: 'not_checked_in', header: 'ยังไม่ลงเวลา', width: 12, value: (r) => num(r.not_checked_in) },
    ],
  },
  OUTSIDE_OFFICE: { title: 'รายงานการปฏิบัติงานนอกสำนักงาน', columns: eventCols, hasCoordinates: true },
  OUTSIDE_PROVINCE: { title: 'รายงานการปฏิบัติงานนอกจังหวัด', columns: eventCols, hasCoordinates: true },
  ANOMALY: { title: 'รายงานรายการผิดปกติ (สัญญาณเพื่อตรวจสอบ ไม่ใช่ข้อสรุปการทุจริต)', columns: eventCols, hasCoordinates: true },
  CORRECTIONS: {
    title: 'รายงานคำขอแก้ไขและผลอนุมัติ', hasCoordinates: false, columns: [
      { key: 'submitted_at', header: 'วันที่ยื่น', width: 22, value: (r) => thaiDateTime(r.submitted_at) },
      { key: 'work_date', header: 'วันที่ขอแก้', width: 18, value: (r) => workDateThai(r.work_date) },
      { key: 'full_name', header: 'ชื่อ–นามสกุล', width: 26, value: (r) => t(r.full_name) },
      { key: 'group_name', header: 'กลุ่มตรวจสอบ', width: 22, value: (r) => t(r.group_name) },
      { key: 'request_type', header: 'ประเภทคำขอ', width: 18, value: (r) => label(CORRECTION_TYPE_LABEL, r.request_type) },
      { key: 'requested', header: 'ข้อมูลที่ขอ', width: 34, value: (r) => `${label(EVENT_TYPE_LABEL, r.requested_event_type)} ${thaiDateTime(r.requested_time)} · ${label(WORK_TYPE_LABEL, r.requested_work_type)}` },
      { key: 'original_reference', header: 'รายการเดิม', width: 22, value: (r) => t(r.original_reference) },
      { key: 'reason', header: 'เหตุผล', width: 34, value: (r) => t(r.reason) },
      { key: 'status', header: 'ผล', width: 12, value: (r) => label(APPROVAL_STATUS, r.status) },
      { key: 'decided_by', header: 'ผู้พิจารณา', width: 22, value: (r) => t(r.decided_by) },
      { key: 'decided_at', header: 'วันที่พิจารณา', width: 22, value: (r) => thaiDateTime(r.decided_at) },
      { key: 'decision_reason', header: 'เหตุผลการพิจารณา', width: 30, value: (r) => t(r.decision_reason) },
    ],
  },
};

export function reportFileName(kind: ReportKind, from: string, to: string) {
  return `PK-SA_${kind}_${from}${from === to ? '' : `_${to}`}.xlsx`;
}

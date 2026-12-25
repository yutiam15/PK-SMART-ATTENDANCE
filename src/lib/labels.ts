// ข้อความภาษาไทยและสีของสถานะ (แยก Location / Attendance / Work type / Approval)
export type Tone = 'success' | 'info' | 'warning' | 'danger' | 'neutral' | 'gold';

const VIP = import.meta.env.VITE_APP_ENV === 'vipdemo';  // VIP Demo: ไม่ระบุจังหวัดจริง
export const LOCATION_STATUS: Record<string, { label: string; tone: Tone }> = {
  OFFICE: { label: 'ในสำนักงาน', tone: 'success' },
  INSIDE_PROVINCE: { label: VIP ? 'ในพื้นที่ตัวอย่าง (นอกสำนักงาน)' : 'ในจังหวัดสิงห์บุรี (นอกสำนักงาน)', tone: 'info' },
  OUTSIDE_PROVINCE: { label: VIP ? 'นอกพื้นที่ตัวอย่าง' : 'นอกจังหวัดสิงห์บุรี', tone: 'danger' },
  LOCATION_UNCERTAIN: { label: 'ยืนยันพื้นที่ไม่ได้แน่ชัด', tone: 'warning' },
  LOCATION_UNAVAILABLE: { label: 'ไม่มีข้อมูลพิกัด', tone: 'neutral' },
};

export const ATTENDANCE_STATUS: Record<string, { label: string; tone: Tone }> = {
  ON_TIME: { label: 'ลงเวลาตามกำหนด', tone: 'success' },
  LATE: { label: 'ลงเวลาหลังเวลาที่กำหนด', tone: 'warning' },
  EARLY_LEAVE: { label: 'ออกก่อนเวลาที่กำหนด', tone: 'warning' },
  LATE_AND_EARLY_LEAVE: { label: 'เข้าหลังเวลา/ออกก่อนเวลา', tone: 'warning' },
  NOT_CHECKED_IN: { label: 'ยังไม่ลงเวลา', tone: 'neutral' },
  ON_LEAVE: { label: 'ลาราชการ', tone: 'info' },
  OFFICIAL_DUTY: { label: 'ไปราชการ', tone: 'info' },
  PENDING_REVIEW: { label: 'รอพิจารณา', tone: 'gold' },
  NOT_APPROVED: { label: 'ไม่ได้รับอนุมัติ', tone: 'danger' },
  NON_WORKING_DAY: { label: 'วันหยุด/ไม่ใช่วันทำงาน', tone: 'neutral' },
  // คำสั่ง 039/2569: ออกตรวจ ณ หน่วยรับตรวจ — บันทึกตามข้อเท็จจริง ไม่ประเมินมาสาย/ออกก่อน (สีกลาง ไม่ใช่สีเตือน)
  FIELD_AUDIT: { label: 'ออกตรวจ ณ หน่วยรับตรวจ', tone: 'info' },
  FIELD_AUDIT_REVIEW: { label: 'รอตรวจสอบประเภทการปฏิบัติงาน', tone: 'neutral' },
};

export const APPROVAL_STATUS: Record<string, { label: string; tone: Tone }> = {
  NOT_REQUIRED: { label: 'ไม่ต้องอนุมัติ', tone: 'neutral' },
  PENDING: { label: 'รอพิจารณา', tone: 'gold' },
  APPROVED: { label: 'อนุมัติแล้ว', tone: 'success' },
  REJECTED: { label: 'ไม่อนุมัติ', tone: 'danger' },
  CANCELLED: { label: 'ยกเลิก', tone: 'neutral' },
};

export const WORK_TYPES: { value: string; label: string; needsDetail: boolean }[] = [
  { value: 'OFFICE', label: 'ปฏิบัติงาน ณ สำนักงาน', needsDetail: false },
  { value: 'AUDIT_FIELD', label: 'ออกตรวจสอบ ณ หน่วยรับตรวจ', needsDetail: true },
  { value: 'EXTERNAL_MEETING', label: 'ประชุมภายนอกสำนักงาน', needsDetail: true },
  { value: 'OFFICIAL_TRAVEL', label: 'เดินทางไปราชการ', needsDetail: true },
  { value: 'OFFSITE', label: 'ปฏิบัติงานนอกสถานที่', needsDetail: true },
  { value: 'WFH', label: 'ปฏิบัติงานที่บ้าน (Work From Home)', needsDetail: true },
  { value: 'OTHER', label: 'อื่น ๆ', needsDetail: true },
];
export const WORK_TYPE_LABEL: Record<string, string> = {
  ...Object.fromEntries(WORK_TYPES.map((w) => [w.value, w.label])),
  LEAVE: 'ลาราชการ',
};

export const EVENT_TYPE_LABEL: Record<string, string> = { CHECK_IN: 'ลงเวลาเข้า', CHECK_OUT: 'ลงเวลาออก' };
export const CORRECTION_TYPES: { value: string; label: string }[] = [
  { value: 'FORGOT', label: 'ลืมลงเวลา' },
  { value: 'NETWORK_FAILURE', label: 'อินเทอร์เน็ตขัดข้อง' },
  { value: 'GPS_UNAVAILABLE', label: 'ไม่สามารถอ่านพิกัดได้' },
  { value: 'WRONG_WORK_TYPE', label: 'ลงเวลาผิดประเภท' },
  { value: 'OTHER', label: 'เหตุจำเป็นอื่น ๆ' },
];
export const CORRECTION_TYPE_LABEL = Object.fromEntries(CORRECTION_TYPES.map((c) => [c.value, c.label]));
export const ROLE_LABEL: Record<string, string> = {
  EMPLOYEE: 'บุคลากร', HR_OFFICER: 'เจ้าหน้าที่บริหารงานบุคคล', DIRECTOR: 'ผู้อำนวยการ/ผู้บริหาร', SYSTEM_ADMIN: 'ผู้ดูแลระบบ',
};
export const FLAG_LABEL: Record<string, string> = {
  LATE: 'หลังเวลาที่กำหนด', EARLY_LEAVE: 'ก่อนเวลาเลิกงาน', DEVICE_CLOCK_SKEW: 'นาฬิกาเครื่องไม่ตรงกับเซิร์ฟเวอร์',
  SPEED_ANOMALY: 'ระยะทาง/เวลาผิดปกติ (รอตรวจสอบ)', NEAR_OFFICE_EDGE: 'ใกล้ขอบเขตสำนักงาน', NEAR_PROVINCE_EDGE: 'ใกล้เส้นเขตจังหวัด',
  NON_WORKING_DAY: 'วันหยุด', COVERED_BY_ASSIGNMENT: 'มีคำสั่ง/ภารกิจอนุมัติแล้ว', OFFICE_NOT_CONFIGURED: 'ยังไม่ได้ตั้งค่าสำนักงาน',
  BOUNDARY_NOT_CONFIGURED: 'ยังไม่ได้นำเข้าขอบเขตจังหวัด', CORRECTED: 'แก้ไขตามคำขอที่อนุมัติ',
  ACCURACY_IMPLAUSIBLE: 'ค่าความแม่นยำผิดธรรมชาติ (รอตรวจสอบ)', INVALID_POSITION: 'ข้อมูลพิกัดไม่ถูกต้อง',
  EARLIER_THAN_RECORDED: 'ขอเวลาเข้าก่อนเวลาที่บันทึกจริง', LATER_THAN_RECORDED: 'ขอเวลาออกหลังเวลาที่บันทึกจริง',
  ORIGINAL_WAS_LATE: 'รายการเดิมลงเวลาหลังกำหนด',
  // คำสั่ง 040/2569: ลงเวลาสำรองกรณี GPS ขัดข้อง (ธงให้ผู้อนุมัติพิจารณา ไม่ใช่การปฏิเสธอัตโนมัติ)
  NO_PRIOR_GPS_FAILURE: 'ไม่พบบันทึกเหตุขัดข้องก่อนยื่น', GPS_FALLBACK_FREQUENT: 'ใช้ช่องทางสำรองบ่อย (≥3 ครั้งใน 30 วัน)',
  DEVICE_NOT_VERIFIED: 'ยังไม่ได้ยืนยันโทรศัพท์ที่ลงทะเบียน',
  GPS_PERMISSION_DENIED: 'GPS: ไม่ได้อนุญาตตำแหน่ง', GPS_TIMEOUT: 'GPS: อ่านไม่ทันเวลา', GPS_POSITION_UNAVAILABLE: 'GPS: อ่านตำแหน่งไม่ได้',
  GPS_ACCURACY_TOO_LOW: 'GPS: ความแม่นยำไม่พอ', GPS_STALE: 'GPS: พิกัดเก่า', GPS_UNSUPPORTED: 'GPS: อุปกรณ์ไม่รองรับ', GPS_INSECURE_CONTEXT: 'GPS: ไม่ได้เปิดผ่าน HTTPS',
};
/** ธงที่เป็นการประเมินเวลา — ไม่แสดงกับรายการ "ออกตรวจ ณ หน่วยรับตรวจ" (คำสั่ง 039/2569 · รวมรายการเก่าที่บันทึกก่อนปรับปรุง) */
export const TIME_EVAL_FLAGS = ['LATE', 'EARLY_LEAVE', 'NON_WORKING_DAY', 'ORIGINAL_WAS_LATE'];
export const visibleFlags = (flags: string[] | null | undefined, workType?: string | null) =>
  (flags ?? []).filter((f) => workType !== 'AUDIT_FIELD' || !TIME_EVAL_FLAGS.includes(f));
export const flagText = (flags: string[] | null | undefined, workType?: string | null) =>
  visibleFlags(flags, workType).map((f) => FLAG_LABEL[f] ?? f).join(' · ');
/** คำสั่ง 041/2569: วันที่สถานะเป็นการออกตรวจ ณ หน่วยรับตรวจ — แสดงเวลาจริง ไม่ประเมินเวลาอัตโนมัติ (ผู้อำนวยการพิจารณาเอง) */
export const FIELD_AUDIT_STATUSES = ['FIELD_AUDIT', 'FIELD_AUDIT_REVIEW'];
export const isFieldAuditDay = (r: { attendance_status?: string | null } | null | undefined) =>
  FIELD_AUDIT_STATUSES.includes(r?.attendance_status ?? '');
export const FIELD_AUDIT_TIME_NOTE = 'เวลาจริงจาก Server · ไม่ประเมินเวลาอัตโนมัติ · ผู้อำนวยการพิจารณา';


/** คำสั่ง 040/2569 — ป้ายเวลา 3 ค่าที่แยกจากกัน */
export const GPS_TIME_LABEL = {
  reported: 'เวลารับแจ้งเหตุ (GPS ขัดข้อง)',
  submitted: 'เวลารับคำขอ',
  certified: 'เวลาปฏิบัติราชการที่ได้รับการรับรอง',
} as const;
export const label = (m: Record<string, { label: string } | string>, k?: string | null) => {
  if (!k) return '–';
  const v = m[k];
  return typeof v === 'string' ? v : v?.label ?? k;
};

// ข้อมูลแบรนด์ของระบบ — แก้ไขที่นี่ที่เดียว
// VIP Demo (Public Synthetic Demo): ไม่ใช้ชื่อหน่วยงาน/ตำแหน่งราชการ (คำสั่ง Pre-Push Security Gate ข้อ 1) — build ระบบจริงตัดสาขานี้ทิ้ง
const VIP = import.meta.env.VITE_APP_ENV === 'vipdemo';
/** ข้อความกำกับสถานะของ VIP Demo (แสดงในแถบระบบทดลอง หน้าเกี่ยวกับ และคู่มือ) */
export const VIP_DISCLAIMER = 'ระบบทดลองส่วนบุคคล ใช้ข้อมูลจำลองเท่านั้น ไม่ใช่ระบบที่หน่วยงานราชการรับรองอย่างเป็นทางการ';
export const BRAND = {
  appName: 'PK Smart Attendance',
  shortName: 'PK-SA',
  organization: VIP ? 'หน่วยงานตัวอย่าง (สมมติ)' : 'สำนักตรวจเงินแผ่นดินจังหวัดสิงห์บุรี',
  concept: VIP ? 'Public Synthetic Demo' : 'SAO Digital Audit & Good Governance',
  developer: VIP ? 'Prayut Iamsroy' : 'นายประยุทธ เอี่ยมสร้อย ผตจ.สิงห์บุรี',
  /** ตรามุมบนขวาของแถบหัว — ไม่แสดง (เจ้าของโครงการสั่ง 18 ธ.ค. 2569 ให้ย้ายโลโก้ไปมุมบนซ้าย) · ใส่ path เพื่อแสดง */
  emblemSrc: null as string | null,
  /** สัญลักษณ์ของโปรแกรม (มุมบนซ้ายของแถบหัว · หน้าเปิดโปรแกรม · หน้าเข้าสู่ระบบ · หน้าติดตั้ง · ไอคอนแอป) */
  logoSrc: 'icons/pk-smart-logo.webp',
};

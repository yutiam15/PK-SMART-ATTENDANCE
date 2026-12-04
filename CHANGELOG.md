# CHANGELOG

## [1.0.1] — 2026-12-04 (Security Hardening · รอติดตั้งบน Production)
### ความปลอดภัย (รายละเอียด `SECURITY_PATCH_V1.0.1.md`)
- SEC-001 `get_report` fail-closed (เดิมพนักงานส่ง `p_user_id = NULL` แล้วได้ข้อมูลทั้งหน่วยงาน)
- SEC-005 บัญชีที่ถูกระงับเข้าถึงข้อมูล/RPC ใดไม่ได้ (รวม Session เดิม)
- SEC-015 Composite FK กันอ้างอิงข้ามหน่วยงาน · ทดสอบด้วยบัญชี 2 หน่วยงาน
- SEC-002 ผู้อนุมัติสำรองต้อง ACTIVE + หน่วยงานเดียวกัน + MFA ตามนโยบาย · SEC-003 ตรวจ GPS/เวลา/ความผิดปกติเข้ม · SEC-004 คำขอแก้ไขตรวจเจ้าของ/ลำดับเวลา/ธงพิจารณา · SEC-006 Edge Function ตรวจสิทธิ์ตามหน่วยงาน + ขั้นตอน Bootstrap · SEC-007 เลือกสำนักงานที่ครอบคลุมจริง · SEC-008 รออนุมัติวันนี้/สะสม · SEC-009 หลักเกณฑ์สถานะเดียวกัน + `NOT_APPROVED` · SEC-010 Input validation ทุก RPC · SEC-011 รายการที่มีผล/ลำดับเวลา · SEC-012 ช่วงค่าปลอดภัย + แยกอำนาจผู้อำนวยการ/ผู้ดูแลระบบ · SEC-013 กันเวอร์ชันพิกัดซ้อน/ซ้ำ ยืนยันโดยผู้อำนวยการ · SEC-014 Audit ครบพร้อมค่าก่อน/หลัง
- เพิ่ม: ตัดสิทธิ์ execute จาก PUBLIC/anon ทุกฟังก์ชัน · ปฏิเสธ Secret/service_role key ที่หน้าเว็บและใน CI · สแกน `dist/`
### ฐานข้อมูล
- Migration `20261204000100` (enum) และ `20261204000200` (แพตช์) · ชุดคำสั่ง `supabase/ops/` (สำรอง/ตรวจก่อน/ติดตั้ง/ตรวจรับ/Bootstrap) · `supabase/rollback/`
### หน้าจอ
- หน้าหลัก: ชื่อหน่วยงาน สถานะพื้นที่ ระยะ ความแม่นยำ คำเตือนตั้งค่าไม่ครบ · Dashboard: 15 ตัวชี้วัด แตะดูรายชื่อ · ตั้งค่า: แยกค่าเชิงนโยบาย (★) ปุ่มยืนยันพิกัดของผู้อำนวยการ เหตุผลย้อนหลัง · อนุมัติ: แสดงธงพิจารณา
- รองรับ `VITE_SUPABASE_PUBLISHABLE_KEY`
### PWA
- เวอร์ชัน 1.0.1 · ทดสอบอัปเกรดจาก 1.0.0: แจ้งอัปเดต ล้าง cache เก่า ไม่ cache API
### ทดสอบ
- Unit 22 · Integration 95 (เพิ่ม 45) · E2E 37 (+3 skipped) — ผ่านทั้งหมดในสภาพแวดล้อมทดสอบ · อุปกรณ์จริง NOT TESTED
### Breaking changes
- ค่าเชิงเทคนิคต้องเป็น SYSTEM_ADMIN · ค่าเชิงนโยบายและการยืนยันพิกัดต้องเป็น DIRECTOR
- `admin_save_office(…, p_reason)` · `confirm_office(uuid, p_note)` · `record_attendance` ต้องมี `p_client_time`

## [1.0.0-rc.1] — 2026-12-03 (Release Candidate)
### เพิ่ม
- Database schema 17 ตาราง (รวม attendance_attempts) + enum, FK, CHECK, UNIQUE, partial unique index
- RLS ทุกตาราง + ฟังก์ชันตรวจสิทธิ์ (`app.*`) + การป้องกันเปลี่ยนสิทธิ์/สถานะตนเอง
- RPC: `record_attendance`, `get_my_status`, `acknowledge_privacy_notice`, คำขอแก้ไข/อนุมัติ, Dashboard, รายงาน 8 ประเภท, ตั้งค่า, สำนักงาน (versioned), retention
- การจำแนกพื้นที่ด้วย PostGIS (ST_DWithin, ST_Covers, geography) พร้อมสถานะ LOCATION_UNCERTAIN เมื่อวงคลาดเคลื่อนทับเส้นเขต
- นำเข้าขอบเขตจังหวัดสิงห์บุรี (geoBoundaries gbOpen 2023, ODbL)
- Edge Function `admin-invite-user` (เชิญ / ระงับ / คืนสถานะ)
- Frontend PWA ภาษาไทย (Sarabun), Leaflet/OSM, ExcelJS, หน้าพิมพ์รายงาน, MFA (TOTP)
- Service Worker (cache เฉพาะ static) + แจ้งอัปเดตเวอร์ชัน
- Unit 22, Integration 50, E2E 32 กรณี (ผ่านทั้งหมดในสภาพแวดล้อมทดสอบ)
- GitHub Actions: test + deploy GitHub Pages
### แก้ไขระหว่างพัฒนา
- แผนที่ Leaflet ล้มเมื่อเพิ่มวงกลมก่อนกำหนด view → กำหนด view ก่อน + ErrorBoundary (พบจาก E2E)
- Service Worker ทำให้หน้า reload เมื่อติดตั้งครั้งแรก → reload เฉพาะเมื่อผู้ใช้กดอัปเดต (พบจาก E2E)

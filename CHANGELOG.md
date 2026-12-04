# CHANGELOG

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

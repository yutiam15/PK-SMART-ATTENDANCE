# PK Smart Attendance (PK-SA) v1.0.1

ระบบลงเวลาปฏิบัติราชการออนไลน์และยืนยันพื้นที่ (Digital Attendance & Location Verification System)
หน่วยงานนำร่อง: **สำนักตรวจเงินแผ่นดินจังหวัดสิงห์บุรี** · แนวคิด: SAO Digital Audit & Good Governance
ผู้พัฒนา: นายประยุทธ เอี่ยมสร้อย ผตจ.สิงห์บุรี

> สถานะ: **1.0.1 Security Hardening + Production Readiness** — ผ่านการทดสอบอัตโนมัติในสภาพแวดล้อมทดสอบ · **รอเจ้าของโครงการทำตาม [`OWNER_RUNBOOK.md`](OWNER_RUNBOOK.md) ส่งผล Precheck/Postcheck และอนุมัติการเผยแพร่** · ยังไม่ทดสอบบนอุปกรณ์จริง · ยังไม่อนุมัตินำข้อมูลเจ้าหน้าที่จริงเข้า
> เว็บไซต์: https://yutiam15.github.io/PK-SMART-ATTENDANCE/ · Supabase Project `ldtzsacbkaoolyyvfyhw`

## ความสามารถหลัก
- ลงเวลาเข้า/ออกด้วย GPS (ขอพิกัดเฉพาะตอนกดปุ่ม) → Backend ตรวจพื้นที่ด้วย PostGIS → ใช้ **เวลาเซิร์ฟเวอร์** เป็นเวลาทางการ → ออกเลขอ้างอิง
- สถานะพื้นที่ 5 แบบ: ในสำนักงาน / ในจังหวัด / นอกจังหวัด / ยืนยันไม่ได้แน่ชัด / ไม่มีพิกัด (คำนึงถึงวงความคลาดเคลื่อน)
- ขอบเขตจังหวัดสิงห์บุรีจริง (Polygon จาก geoBoundaries/OSM) ไม่ใช้รัศมีจากจุดกึ่งกลาง
- หลายสำนักงาน + ประวัติตามวันที่มีผล + ต้องยืนยันพิกัดก่อนใช้
- คำขอแก้ไข/ลงเวลาด้วยเหตุจำเป็น + อนุมัติ (ห้ามอนุมัติของตนเอง มีผู้อนุมัติสำรอง) ไม่แก้ไขต้นฉบับ
- Executive Dashboard, รายงาน 8 ประเภท (Excel + พิมพ์/PDF)
- RLS ทุกตาราง, RPC แบบ SECURITY DEFINER, Idempotency, Rate limiting, Audit Log แบบแก้ไขไม่ได้
- PWA ติดตั้งได้, แจ้งอัปเดตเวอร์ชัน, ไม่ลงเวลาแบบ Offline

## โครงสร้าง
```
src/                 Frontend (React + TypeScript + Vite)
supabase/migrations  SQL Migration (schema, RLS, RPC)
supabase/seed        Demo seed + ขอบเขตจังหวัด
supabase/ops         ชุดคำสั่ง SQL สำหรับเจ้าของโครงการ ชุดที่ 1–5 + กู้ข้อมูล (สร้างด้วย scripts/build-ops-sets.py)
supabase/rollback    ย้อนกลับรุ่น
supabase/functions   Edge Function (เชิญ/ระงับผู้ใช้ ด้วย service role ฝั่งเซิร์ฟเวอร์)
supabase/local       ไฟล์จำลอง Supabase สำหรับทดสอบในเครื่องเท่านั้น
data/boundaries      GeoJSON ขอบเขตจังหวัด + แหล่งที่มา/License
tests/unit           Vitest (วันที่ไทย, GPS, รายงาน, Excel)
tests/integration    Vitest + PostgreSQL 16 + PostGIS จริง (RLS, ลงเวลา, อนุมัติ, รายงาน)
tests/e2e            Playwright (มือถือ Android + Desktop)
docs/                ภาพหน้าจอ และหลักฐานผลทดสอบ
```

## เริ่มต้นสำหรับนักพัฒนา
```bash
npm ci
cp .env.example .env.local      # กรอก URL และ Publishable key ของ Supabase (ห้ามใช้ Secret key)
npm run dev
```
ทดสอบ:
```bash
npm test                                   # unit
PGHOST=... PGUSER=... npm run test:db      # integration (ต้องมี PostgreSQL 15+ และ PostGIS 3)
npm run test:e2e                           # E2E
npm run lint:install && npm run lint       # ESLint (เครื่องมือแยกใน tools/lint)
python3 scripts/build-ops-sets.py          # สร้างชุด SQL ใน supabase/ops ใหม่ (ต้องมี PostgreSQL ในเครื่อง)
```

## เอกสาร
| เอกสาร | เนื้อหา |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | สถาปัตยกรรมและลำดับการลงเวลา |
| [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) | ตาราง, ER Diagram, RPC |
| [SECURITY.md](SECURITY.md) | มาตรการความปลอดภัย / Anti-fraud และข้อจำกัด |
| [SECURITY_AUDIT_REPORT.md](SECURITY_AUDIT_REPORT.md) | รายงานตรวจสอบความปลอดภัย (SEC-001–015) |
| [SECURITY_PATCH_V1.0.1.md](SECURITY_PATCH_V1.0.1.md) | รายละเอียดการแก้ไข v1.0.1 |
| [PRIVACY_NOTICE.md](PRIVACY_NOTICE.md) | ร่างประกาศความเป็นส่วนตัว (เสนอผู้บริหาร) |
| [DATABASE_BACKUP_GUIDE.md](DATABASE_BACKUP_GUIDE.md) / [ROLLBACK_GUIDE.md](ROLLBACK_GUIDE.md) | สำรองข้อมูล / ย้อนกลับรุ่น |
| [ADMIN_MANUAL.md](ADMIN_MANUAL.md) / [DIRECTOR_MANUAL.md](DIRECTOR_MANUAL.md) | คู่มือผู้ดูแลระบบ / ผู้อำนวยการ |
| [PRIVACY.md](PRIVACY.md) | Privacy by Design, PDPA, ร่าง Privacy Notice |
| [OWNER_RUNBOOK.md](OWNER_RUNBOOK.md) | **คู่มือเจ้าของโครงการ อัปเกรด 1.0.1 ทีละขั้น (โทรศัพท์)** |
| [UAT_DEVICES.md](UAT_DEVICES.md) | UAT อย่างง่าย 5 อุปกรณ์ |
| [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) | ขั้นตอน Supabase + GitHub Pages + Edge Function |
| [ADMIN_GUIDE.md](ADMIN_GUIDE.md) | คู่มือ HR (บทบาท/งานประจำ) รุ่น 1.0.0 |
| [USER_MANUAL.md](USER_MANUAL.md) | คู่มือผู้ใช้ + ติดตั้งบนอุปกรณ์ต่าง ๆ |
| [TEST_PLAN.md](TEST_PLAN.md) / [TEST_REPORT.md](TEST_REPORT.md) | แผนและผลการทดสอบ |
| [ACCEPTANCE_CHECKLIST.md](ACCEPTANCE_CHECKLIST.md) | รายการตรวจรับ |
| [DELIVERY_REPORT.md](DELIVERY_REPORT.md) | รายงานส่งมอบ v1.0.0 |
| [CHANGELOG.md](CHANGELOG.md) | ประวัติเวอร์ชัน |

## License และการอ้างอิง
- ซอร์สโค้ด: สงวนสิทธิ์ (UNLICENSED) จนกว่าหน่วยงานจะกำหนด
- ฟอนต์ Sarabun: SIL Open Font License 1.1 (`src/assets/fonts/OFL-Sarabun.txt`)
- แผนที่: © OpenStreetMap contributors (ODbL) · ขอบเขตจังหวัด: geoBoundaries (CC BY 4.0) จากข้อมูล OSM (ODbL)
- Dependency หลัก: React, Vite, Supabase JS, Leaflet, ExcelJS (MIT/BSD-2) — ใบอนุญาตแบบเปิดที่ใช้ได้กับงานราชการ

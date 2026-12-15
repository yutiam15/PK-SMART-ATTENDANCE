# อ้างอิงไฟล์และบรรทัดโค้ด — คำสั่ง 040/2569 (รอบตรวจรับ Draft PR #31)

> สร้างอัตโนมัติจากการค้นหาในโค้ดจริง (ไม่พิมพ์เลขบรรทัดเอง) · อ้างอิง commit ที่มีไฟล์นี้บน branch `claude/gps-fallback`

## ก. Migration / โครงสร้าง

| ข้อกำหนด | โค้ด | การทดสอบ |
|---|---|---|
| ตารางบันทึกเหตุขัดข้อง (ไม่มีคอลัมน์พิกัด) | `supabase/migrations/20261217000100_gps_fallback.sql:20` | `tests/integration/gps_fallback.test.ts:56` |
| ตารางคำขอสำรอง ผูก 1:1 กับคำขอแก้ไขเดิม | `supabase/migrations/20261217000100_gps_fallback.sql:69` | `tests/integration/gps_fallback.test.ts:85` |
| ฟังก์ชันอยู่ใน schema gps_guard ไม่เปิดผ่าน API · ไม่เพิ่ม public/app | `supabase/migrations/20261217000100_gps_fallback.sql:336` | `tests/integration/gps_fallback.test.ts:45` |
| ชุดตรวจ v1.0.1: P04 ไม่นับตาราง gps_* | `scripts/build-ops-sets.py:69` | `tests/integration/ops_sets.test.ts:40` |

## ข. RLS / สิทธิ์ (Security)

| ข้อกำหนด | โค้ด | การทดสอบ |
|---|---|---|
| ยกเลิกสิทธิ์ทั้งหมดจาก public/anon/authenticated ก่อนให้ขั้นต่ำ | `supabase/migrations/20261217000100_gps_fallback.sql:84` | `tests/integration/gps_fallback.test.ts:45` |
| INSERT ได้เฉพาะคอลัมน์ข้อมูลคำขอ (กำหนดเวลา/ผลรับรองเองไม่ได้) | `supabase/migrations/20261217000100_gps_fallback.sql:88` | `tests/integration/gps_fallback.test.ts:61` |
| UPDATE ได้เฉพาะ certified_basis/เหตุผล/หลักฐาน | `supabase/migrations/20261217000100_gps_fallback.sql:91` | `tests/integration/gps_fallback.test.ts:114` |
| อ่าน: ตนเอง หรือผู้ดูข้อมูล/ผู้อนุมัติในหน่วยงาน | `supabase/migrations/20261217000100_gps_fallback.sql:102` | `tests/integration/gps_fallback.test.ts:206` |
| ยื่นแทนผู้อื่นไม่ได้ | `supabase/migrations/20261217000100_gps_fallback.sql:106` | `tests/integration/gps_fallback.test.ts:69` |
| รับรอง: เฉพาะผู้อนุมัติของผู้ยื่น ไม่ใช่ตนเอง (RLS + Trigger + CHECK) | `supabase/migrations/20261217000100_gps_fallback.sql:110` | `tests/integration/gps_fallback.test.ts:108` |
| CHECK: ผู้รับรอง ≠ ผู้ยื่น | `supabase/migrations/20261217000100_gps_fallback.sql:73` | — |

## ค. เวลา 3 ประเภทแยกกัน (Q1)

| ข้อกำหนด | โค้ด | การทดสอบ |
|---|---|---|
| คอลัมน์ failure_reported_at / submitted_at / certified_time | `supabase/migrations/20261217000100_gps_fallback.sql:59` | `tests/integration/gps_fallback.test.ts:85` |
| เวลารับแจ้งเหตุ = เวลา Server (ไม่รับจากเครื่อง) | `supabase/migrations/20261217000100_gps_fallback.sql:131` | `tests/integration/gps_fallback.test.ts:79` |
| เวลารับคำขอ = เวลา Server | `supabase/migrations/20261217000100_gps_fallback.sql:173` | `tests/integration/gps_fallback.test.ts:85` |
| เวลารับแจ้งเหตุดึงจากบันทึกจริงภายใน 30 นาที | `supabase/migrations/20261217000100_gps_fallback.sql:183` | `tests/integration/gps_fallback.test.ts:164` |
| เวลารับรองว่างจนผู้อนุมัติเลือก (ไม่มีค่าเริ่มต้น) | `supabase/migrations/20261217000100_gps_fallback.sql:213` | `tests/integration/gps_fallback.test.ts:103` |
| เวลารับรองคำนวณจากฐานที่เลือก (ผู้อนุมัติพิมพ์เวลาเองไม่ได้) | `supabase/migrations/20261217000100_gps_fallback.sql:266` | `tests/integration/gps_fallback.test.ts:128` |
| ไม่แตะนาฬิกา Server (ใช้ app.server_now เดิม) | `supabase/migrations/20261217000100_gps_fallback.sql:146` | — |

## ง. การรับรองต้องมีเหตุผลและหลักฐาน · ไม่อนุมัติอัตโนมัติ

| ข้อกำหนด | โค้ด | การทดสอบ |
|---|---|---|
| คอลัมน์เหตุผล/หลักฐาน + CHECK ความยาว | `supabase/migrations/20261217000100_gps_fallback.sql:65` | `tests/integration/gps_fallback.test.ts:119` |
| CHECK: มีเวลารับรอง ⇔ มีเหตุผลและหลักฐาน | `supabase/migrations/20261217000100_gps_fallback.sql:72` | `tests/integration/gps_fallback.test.ts:119` |
| Trigger ปฏิเสธเหตุผล <10 / หลักฐาน <5 (ตัดช่องว่าง) | `supabase/migrations/20261217000100_gps_fallback.sql:261` | `tests/integration/gps_fallback.test.ts:119` |
| Audit GPS_FALLBACK_CERTIFIED บันทึกเหตุผล หลักฐาน และเวลาทั้ง 3 | `supabase/migrations/20261217000100_gps_fallback.sql:274` | `tests/integration/gps_fallback.test.ts:139` |
| ห้ามอนุมัติก่อนรับรอง (Trigger บน correction_requests) | `supabase/migrations/20261217000100_gps_fallback.sql:290` | `tests/integration/gps_fallback.test.ts:103` |
| ใช้ submit_correction_request เดิม (สถานะ PENDING) | `supabase/migrations/20261217000100_gps_fallback.sql:206` | `tests/integration/gps_fallback.test.ts:92` |
| อนุมัติด้วย decide_correction_request เดิม → CORRECTION ไม่มีพิกัด | (ฟังก์ชันเดิม v1.0.1 ไม่แก้) | `tests/integration/gps_fallback.test.ts:146` |
| หน้าจอ: ปุ่มอนุมัติปิดจนรับรอง · ปุ่มรับรองปิดจนกรอกครบ | `src/pages/Approvals.tsx:120` | `tests/e2e/gps-fallback.spec.ts:109` |

## จ. กันส่งซ้ำ / จำกัดความถี่ / กันใช้ผิดวัตถุประสงค์

| ข้อกำหนด | โค้ด | การทดสอบ |
|---|---|---|
| idempotency key ไม่ซ้ำต่อผู้ใช้ → GPS_FALLBACK_REPLAY | `supabase/migrations/20261217000100_gps_fallback.sql:162` | `tests/integration/gps_fallback.test.ts:164` |
| ≤4 คำขอ/24 ชม. | `supabase/migrations/20261217000100_gps_fallback.sql:165` | `tests/integration/gps_fallback.test.ts:186` |
| ≤20 บันทึกเหตุ/ชม. | `supabase/migrations/20261217000100_gps_fallback.sql:127` | `tests/integration/gps_fallback.test.ts:199` |
| ห้ามใช้เมื่อลงเวลา GPS สำเร็จแล้ว | `supabase/migrations/20261217000100_gps_fallback.sql:179` | `tests/integration/gps_fallback.test.ts:175` |
| ธง GPS_FALLBACK_FREQUENT / NO_PRIOR_GPS_FAILURE / DEVICE_NOT_VERIFIED | `supabase/migrations/20261217000100_gps_fallback.sql:188` | `tests/integration/gps_fallback.test.ts:186` |
| หน้าจอ: คีย์เดิมระหว่างส่งซ้ำ | `src/lib/gpsHelp.ts:112` | `tests/e2e/gps-fallback.spec.ts:57` |

## ฉ. สถานะรายวัน / Dashboard / ทำงานร่วม

| ข้อกำหนด | โค้ด | การทดสอบ |
|---|---|---|
| วันที่มีคำขอค้าง → PENDING_REVIEW (ทำงานหลัง Trigger 039) | `supabase/migrations/20261217000100_gps_fallback.sql:322` | `tests/integration/gps_fallback.test.ts:100` |
| ยกเลิก/ไม่อนุมัติ → คำนวณสรุปใหม่ | `supabase/migrations/20261217000100_gps_fallback.sql:300` | `tests/integration/gps_fallback.test.ts:179` |
| Dashboard ส่วน GPS รอพิจารณา แยกจาก "ลงเวลาแล้ว" | `src/pages/Dashboard.tsx:86` | `tests/e2e/gps-fallback.spec.ts:137` |
| Device Binding: ใช้บัตรผ่านถ้ามี ไม่ปิดกั้น (ขึ้นธง) | `supabase/migrations/20261217000100_gps_fallback.sql:192` | `tests/integration/gps_fallback.test.ts:228` |
| ทดสอบร่วม 039 + OT (สถานการณ์) | — | `docs/test-evidence/040/combo_scenario.test.ts.txt` |

## ช. Sandbox (สภาพแวดล้อมทดสอบเครื่องจริง)

| ข้อกำหนด | โค้ด | การทดสอบ |
|---|---|---|
| เปิดเฉพาะ build VITE_APP_ENV=sandbox | `src/lib/supabase.ts:5` | — |
| CI ตรวจว่า build ปกติไม่มีโค้ด Sandbox | `.github/workflows/ci-deploy.yml:110` | `docs/test-evidence/040/gps_branch_full.txt` |
| ออฟไลน์ = เรียกไม่ได้ (จำลองเน็ตหลุดบนเครื่องจริง) | `src/sandbox/backend.ts:72` | `docs/test-evidence/040/sandbox_smoke.txt` |
| แยก IndexedDB จากระบบจริง (origin เดียวกัน) | `src/lib/device.ts:9` | `docs/test-evidence/040/sandbox_isolation.json` |
| แยก cache Service Worker / manifest "SANDBOX" | `scripts/build-sandbox.sh:11` | `docs/test-evidence/040/sandbox_security_audit.txt` |
| ไม่เก็บพิกัดจริงของผู้ทดสอบ | `src/sandbox/backend.ts:105` | `docs/test-evidence/040/sandbox_smoke.txt` |
| ตรวจความปลอดภัยก่อนเผยแพร่ (FAIL = ไม่เผยแพร่) | `scripts/build-sandbox.sh:31` | `docs/test-evidence/040/sandbox_security_audit.txt` |
| ส่งออกหลักฐานไม่มีพิกัด/ข้อความเหตุผล | `src/sandbox/backend.ts:39` | `docs/test-evidence/040/sandbox_smoke.txt` |

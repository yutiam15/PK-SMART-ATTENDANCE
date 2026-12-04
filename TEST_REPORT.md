# TEST_REPORT — PK Smart Attendance v1.0.1

> วันที่ทดสอบ: 4 ธันวาคม 2569 · สภาพแวดล้อม: เครื่องพัฒนา (Linux) · PostgreSQL 16.15 + PostGIS 3.4.2 · Node 22 · Chromium (Playwright)
> **ไม่ได้ทดสอบบน Supabase Production และอุปกรณ์จริง** — E2E ใช้ Supabase จำลอง (`e2e-mock.supabase.co`) · Integration ใช้ฐานข้อมูลจริงในเครื่องที่จำลอง `auth.uid()`/`auth.jwt()` · ข้อมูลสมมติทั้งหมด
> หลักฐานดิบอยู่ใน `docs/test-evidence/v1.0.1/` · รายงานรุ่น 1.0.0 ย้ายไปที่ `docs/TEST_REPORT_v1.0.0.md`

## 1. ชุดทดสอบอัตโนมัติ (รันจริง)
| ชุด | คำสั่ง | ผล | หลักฐาน |
|---|---|---|---|
| Type check (TypeScript strict) | `npm run typecheck` | ผ่าน (exit 0) | `typecheck.txt` |
| Unit | `npm test` | **22/22 PASS** | `unit.txt` |
| Integration (DB จริง) | `npm run test:db` | **95/95 PASS** (เดิม 50 + ความปลอดภัย v1.0.1 45) | `integration.txt` |
| E2E (Pixel 7 จำลอง + Desktop Chrome) | `npm run test:e2e` | **37 PASS · 3 skipped** (กำหนดให้รันเฉพาะ Desktop) · 0 FAIL | `e2e.txt` |
| Production build | `npm run build` | สำเร็จ | `build.txt` |
| Secret scan (ซอร์ส + dist) | รูปแบบเดียวกับ CI | ไม่พบคีย์ลับ | `security_secret_scan.txt` |
| อัปเกรด PWA 1.0.0 → 1.0.1 | Chromium headless | PASS | `T029_T037_pwa_upgrade_1.0.0_to_1.0.1.txt` |
| วงจรฐานข้อมูล สำรอง → ตรวจ → ติดตั้ง → ตรวจรับ → ย้อนกลับ → ติดตั้งซ้ำ | `supabase/ops/*` บนฐานข้อมูลรุ่น 1.0.0 | P01–P12 PASS ทั้งสองรอบ · ข้อมูลครบ | `db_upgrade_cycle_local.txt` |
| Bootstrap ผู้ดูแลระบบ A / B / ย้อนกลับ | `v1.0.1_04_…` | PASS | `bootstrap_admin_options_local.txt` |
| ยืนยันช่องโหว่บนรุ่น 1.0.0 (ก่อนแก้) | SEC-001, SEC-005 | ยืนยันว่ามีช่องโหว่จริง | `SEC-001_SEC-005_v1.0.0_reproduction.txt` |
| Lint (ESLint) | — | **ไม่ได้ทำ** — Repository ยังไม่มี ESLint (การเพิ่ม dependency ต้องได้รับอนุมัติ) | — |

## 2. กรณีทดสอบ T001–T040
| รหัส | กรณี | สถานะ | หลักฐาน / ชุดทดสอบ | หมายเหตุ |
|---|---|---|---|---|
| T001 | เข้าสู่ระบบด้วยบัญชีที่ถูกต้อง | PASS | E2E “Login ด้วยบัญชีถูกต้อง” | Auth จำลอง |
| T002 | ปฏิเสธรหัสผ่านที่ไม่ถูกต้อง | PASS | E2E “Login ด้วยบัญชีไม่ถูกต้อง” | Auth จำลอง |
| T003 | ปฏิเสธบัญชีที่ถูกระงับ | PASS | Integration T003/T038 + E2E | |
| T004 | ลงเวลาเข้าภายในสำนักงาน | PASS | Integration “ลงเวลาภายในสำนักงาน → OFFICE” | |
| T005 | ลงเวลาออกภายในสำนักงาน | PASS | Integration “ลงเวลาออกหลังเวลาเลิกงาน” | |
| T006 | ลงเวลาภายในจังหวัดสิงห์บุรี | PASS | Integration “ภายในจังหวัดแต่นอกสำนักงาน” | |
| T007 | ลงเวลานอกจังหวัดสิงห์บุรี | PASS | Integration “นอกจังหวัด: ไม่ปฏิเสธ แต่ต้องมีเหตุผล” | |
| T008 | GPS ความคลาดเคลื่อนสูง | PASS | Integration + Unit + E2E | |
| T009 | ไม่อนุญาตให้เข้าถึงตำแหน่ง | PASS | Unit “ผู้ใช้ปฏิเสธ GPS” + E2E | |
| T010 | พิกัด GPS หมดอายุ | PASS | Integration T010 (`POSITION_STALE`) | |
| T011 | ป้องกันการกดลงเวลาซ้ำ | PASS | Integration idempotency + T011/T036 | |
| T012 | ป้องกันลงเวลาออกก่อนเข้า | PASS | Integration T012 + `INVALID_SEQUENCE` | |
| T013 | ตรวจสอบการมาสาย | PASS | Integration “→ LATE” | |
| T014 | ตรวจสอบการกลับก่อนเวลา | PASS | Integration “→ EARLY_LEAVE” | |
| T015 | ตรวจสอบวันหยุดราชการ | PASS | Integration “→ NON_WORKING_DAY” | |
| T016 | ตรวจสอบการลาราชการ | PASS | Integration “สรุปเป็น ON_LEAVE” + SEC-011 | |
| T017 | ตรวจสอบการเดินทางไปราชการ | PASS | Integration คำสั่งไปราชการ 2 กรณี | |
| T018 | ขอแก้ไขเวลาย้อนหลัง | PASS | Integration T018/T019 | |
| T019 | อนุมัติคำขอแก้ไข | PASS | Integration T018/T019 + “Director อนุมัติ” | |
| T020 | ป้องกันการอนุมัติตนเอง | PASS | Integration | |
| T021 | ป้องกันการเพิ่มสิทธิให้ตนเอง | PASS | Integration T021 | |
| T022 | ป้องกันการเข้าถึงข้อมูลข้ามหน่วยงาน | PASS | Integration SEC-015 (บัญชี 2 หน่วยงาน) | |
| T023 | ป้องกันการเข้าถึงรายงานบุคคลอื่น | PASS | Integration T023 | |
| T024 | `get_report` ด้วยค่า NULL | PASS | Integration T024 · รุ่น 1.0.0 รั่ว 42 แถว | |
| T025 | MFA | PASS | Integration: บังคับ MFA แล้ว aal1 ถูกปฏิเสธ · ปิด MFA ต้อง aal2 | ระดับฐานข้อมูล · ลงทะเบียน TOTP บนเครื่องจริงอยู่ใน UAT |
| T026 | Audit Log | PASS | Integration “เหตุการณ์สำคัญมี Audit Log ครบ” + “แก้/ลบไม่ได้” | |
| T027 | ส่งออกรายงาน | PASS | Unit Excel + E2E PDF + Integration `REPORT_EXPORT` | |
| T028 | ติดตั้ง PWA | NOT TESTED | อัตโนมัติ: Manifest/ไอคอน/Service Worker ผ่าน | การติดตั้งบนอุปกรณ์จริง → UAT |
| T029 | อัปเดตแอปรุ่นเดิม | PASS | `T029_T037…txt` | Chromium headless ไม่ใช่อุปกรณ์จริง |
| T030 | มือถือ | NOT TESTED | E2E Pixel 7 จำลองผ่าน | → UAT |
| T031 | แท็บเล็ต | NOT TESTED | — | → UAT |
| T032 | โน้ตบุ๊ก | NOT TESTED | E2E Desktop Chrome จำลองผ่าน | → UAT |
| T033 | อินเทอร์เน็ตขัดข้อง | PASS | E2E “Offline → ปิดปุ่ม” + “ขัดข้องระหว่างบันทึก → ส่งอีกครั้ง” | ไม่สร้างรายการย้อนหลังจาก Offline |
| T034 | ไม่มีขอบเขตจังหวัด | PASS | Integration T034 | |
| T035 | พิกัดสำนักงานยังไม่ยืนยัน | PASS | Integration T035 + E2E T035 | |
| T036 | ส่งคำขอพร้อมกัน | PASS | Integration T011/T036 (5 คำขอ) | |
| T037 | การจัดการ Cache | PASS | cache มีเฉพาะไฟล์ same-origin · API ถูก cache 0 · cache รุ่นเก่าถูกลบ | ระหว่างทดสอบไม่ได้ login จึงไม่มีคำขอ API เกิดขึ้น ข้อสรุปเรื่อง API อาศัยโค้ด SW ที่ข้าม cross-origin |
| T038 | ยกเลิก Session | PASS | Integration T003/T038: Session เดิมของบัญชีที่ถูกระงับเรียกข้อมูลไม่ได้ | การ ban ใน Supabase Auth ผ่าน Edge Function ยังไม่ทดสอบบน Production |
| T039 | สิทธิผู้อนุมัติสำรอง | PASS | Integration SEC-002 (4 กรณี) | |
| T040 | Security Regression | PASS | anon เรียก RPC ไม่ได้ · search_path · RLS ทุกตาราง + ชุด v1.0.0 ทั้งหมด | |

| สถานะ | จำนวน |
|---|---|
| PASS | **36** |
| FAIL | **0** |
| BLOCKED | **0** |
| NOT TESTED | **4** (T028, T030, T031, T032 — อุปกรณ์จริง) |
| รวม | **40** |

## 3. การตรวจบน Production — BLOCKED
| รายการ | สถานะ | เหตุ |
|---|---|---|
| Precheck / Apply / Postcheck บน `ldtzsacbkaoolyyvfyhw` | BLOCKED | เครือข่ายของเซสชันพัฒนาเข้าถึง Supabase ไม่ได้ และต้องได้รับอนุมัติจากเจ้าของโครงการ |
| เปิด https://yutiam15.github.io/PK-SMART-ATTENDANCE/ | BLOCKED | `github.io` ถูกปิดกั้นจากเครือข่ายของเซสชันพัฒนา |
| ตรวจ GitHub Actions Variables | BLOCKED | API ตอบ 403 |

## 4. UAT บนอุปกรณ์จริง
ขั้นตอนและแบบบันทึกผล: [ACCEPTANCE_CHECKLIST.md](ACCEPTANCE_CHECKLIST.md) ส่วน C

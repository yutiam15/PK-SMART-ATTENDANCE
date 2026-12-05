# TEST_REPORT — PK Smart Attendance v1.0.1

> วันที่ทดสอบ: 4–5 ธันวาคม 2569 · สภาพแวดล้อม: เครื่องพัฒนา (Linux) · PostgreSQL 16.15 + PostGIS 3.4.2 · PostgreSQL 17.12 + PostGIS 3.3.7 (Docker image ของ Supabase) · Node 22 · Chromium (Playwright)
> **ไม่ได้ทดสอบบน Supabase Production และอุปกรณ์จริง** — E2E ใช้ Supabase จำลอง (`e2e-mock.supabase.co`) · Integration ใช้ฐานข้อมูลจริงในเครื่องที่จำลอง `auth.uid()`/`auth.jwt()` · ข้อมูลสมมติทั้งหมด
> หลักฐานดิบอยู่ใน `docs/test-evidence/v1.0.1/` · รายงานรุ่น 1.0.0 ย้ายไปที่ `docs/TEST_REPORT_v1.0.0.md`

## 1. ชุดทดสอบอัตโนมัติ (รันจริง · รอบ Production Readiness 4–5 ธ.ค. 2569)
| ชุด | คำสั่ง | ผล | หลักฐาน |
|---|---|---|---|
| ช่องโหว่ Dependencies | `npm audit` (หลัก + tools/lint) | **0 vulnerabilities** ทั้งสองชุด (แก้ uuid ด้วย overrides) | `npm_audit.txt` |
| ESLint | `npm run lint` | **0 error** · 56 warning (ส่วนใหญ่ `any` และ exhaustive-deps ที่ตรวจแล้วว่าตั้งใจ) | `eslint.txt` |
| Type check (TypeScript strict) | `npm run typecheck` | ผ่าน (exit 0) | `typecheck.txt` |
| Unit (รวม Edge Function 10 กรณี) | `npm test` | **32/32 PASS** | `unit.txt` |
| Edge Function: Deno type check + runtime smoke | `deno check` · `deno run` | exit 0 · OPTIONS 200 · origin อื่น 403 · ไม่มี JWT 401 | `edge_function_deno_check.txt` |
| Integration (PostgreSQL 16 + PostGIS จริง) | `npm run test:db` | **115/115 PASS** (รวมความเข้ากันได้ Frontend 1.0.0 ↔ DB 1.0.1 10 กรณี · MFA readiness · ชุด SQL + กู้ข้อมูล 4 กรณี · **P01/P01b/ชุดวินิจฉัย 4 กรณี** — รอบ 5 ธ.ค.) | `integration.txt` |
| E2E (Pixel 7 + Desktop Chrome + หน้าจอ 5 ขนาด) | `npm run test:e2e` | **48 PASS · 8 skipped** (กำหนดให้รันเฉพาะโปรเจกต์ desktop) · 0 FAIL | `e2e.txt`, `screens/` |
| Service Worker / Cache หลัง Login จริง | E2E `pwa-cache-responsive.spec.ts` | Cache มีเฉพาะไฟล์ Static same-origin · ไม่มี API/Auth/Edge/แผนที่ · ไม่มีพิกัด/ชื่อ/เลขอ้างอิงใน Cache หรือ Storage · Logout ล้าง session | `e2e.txt` |
| ชุด SQL 1→2→3→4→5→2→3 + กู้ข้อมูล | `scripts/ops-cycle-test.sh` บนฐาน v1.0.0 (ตัวอย่าง + สร้างใหม่จาก commit 8a8c5df) | **33/33 PASS** (รอบ 5 ธ.ค.: ชุดที่ 3 PASS 15 แถวรวม P01b · P01 ตรงทุกไบต์ 48/48) | `ops_sets_cycle.txt` |
| **ความเข้ากันได้ PostgreSQL 17.12 + PostGIS 3.3.7** (image `supabase/postgres:17.12.0.006` = รุ่นเดียวกับ Production) | `scripts/pg17-supabase-repro.sh lf` / `crlf` | LF: 0 FAIL · P01 ตรงทุกไบต์ 48/48 · วินิจฉัยตรง 48 แถว · CRLF: 0 FAIL · P01 PASS ระบุ 29 ตัวต่างเฉพาะขึ้นบรรทัด · P01b PASS | `p01_pg17_repro_lf.txt`, `p01_pg17_repro_crlf.txt` |
| Production build จาก `release/v1.0.1` | `npm run build` + ตรวจรูปแบบ Variables | สำเร็จ · version 1.0.1 · ตัวตรวจปฏิเสธ `sb_secret_` | `build.txt` |
| Secret scan (ซอร์ส + dist) | `scripts/scan-secrets.mjs` | ไม่พบคีย์ลับ · ทดสอบว่าจับ service_role JWT (base64url) และ `sb_secret_` ได้จริง | `security_secret_scan.txt` |
| อัปเกรด PWA 1.0.0 → 1.0.1 | Chromium headless (รอบก่อน) | PASS | `T029_T037_pwa_upgrade_1.0.0_to_1.0.1.txt` |
| ยืนยันช่องโหว่บนรุ่น 1.0.0 (ก่อนแก้) | SEC-001, SEC-005 | ยืนยันว่ามีช่องโหว่จริง | `SEC-001_SEC-005_v1.0.0_reproduction.txt` |
| (ประวัติ) วงจรฐานข้อมูลด้วยไฟล์ชุดเก่า `v1.0.1_0x` / Bootstrap A+B | — | ถูกแทนด้วยชุดใหม่ข้างต้น | `db_upgrade_cycle_local.txt`, `bootstrap_admin_options_local.txt` |

### ข้อบกพร่องที่พบและแก้ในรอบนี้ (ทดสอบซ้ำแล้ว)
| ข้อบกพร่อง | ผลกระทบ | การแก้ | ทดสอบซ้ำ |
|---|---|---|---|
| CI ตรวจ service_role JWT ด้วย `base64 -d` (ไม่รองรับ base64url) | อาจไม่จับคีย์ลับบางรูปแบบ | `scripts/scan-secrets.mjs` + `check-frontend-config.mjs` | `security_secret_scan.txt` |
| เปิด “บังคับ MFA” ได้ทั้งที่ผู้มีสิทธิ์พิเศษยังไม่ตั้ง MFA | เสี่ยงล็อกผู้อำนวยการ/ผู้ดูแลระบบออก | ตัวป้องกัน `MFA_NOT_READY` (ข้อ 1.4) | Integration + `ops_sets_cycle.txt` |
| Edge Function ไม่ได้ตั้ง `ALLOWED_ORIGIN` แล้วยังตอบคำขอ | CORS เปิดกว้างเกินจำเป็น | fail-closed (500) | Unit edge |
| ข้อผิดพลาดหน้าหนึ่งค้างทุกหน้าจนกด “ลองอีกครั้ง” (ErrorBoundary ไม่ reset เมื่อเปลี่ยนเมนู) | ผู้ใช้เข้าใจว่าระบบล่ม | reset ตามเส้นทาง | E2E “ความทนทานของหน้าจอ” + หน้าจอ 5 ขนาด |
| หน้าอนุมัติล้มเมื่อเซิร์ฟเวอร์ตอบรูปแบบข้อผิดพลาด | หน้าว่าง | ตรวจรูปแบบผลลัพธ์ แสดงข้อความ | E2E เดียวกัน |
| `tsc` ไม่ผ่านเพราะ import `.ts` ของ Edge Function ในชุดทดสอบ | CI typecheck ล้ม | `allowImportingTsExtensions` | `typecheck.txt` |
| ESLint: ตัวแปรไม่ใช้ใน scan-secrets | lint ล้ม | แก้ชื่อ | `eslint.txt` |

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
| T030 | มือถือ | NOT TESTED | E2E Pixel 7 + ขนาด S25 Ultra 412×915 / iPhone 390×844 จำลองผ่าน (ไม่ล้นแนวนอนทุกเมนู) | อุปกรณ์จริง → `UAT_DEVICES.md` |
| T031 | แท็บเล็ต | NOT TESTED | ขนาด Android tablet 800×1280 / iPad 820×1180 จำลองผ่าน | อุปกรณ์จริง → `UAT_DEVICES.md` |
| T032 | โน้ตบุ๊ก | NOT TESTED | ขนาด 1366×768 จำลองผ่าน | Windows จริง → `UAT_DEVICES.md` |
| T033 | อินเทอร์เน็ตขัดข้อง | PASS | E2E “Offline → ปิดปุ่ม” + “ขัดข้องระหว่างบันทึก → ส่งอีกครั้ง” | ไม่สร้างรายการย้อนหลังจาก Offline |
| T034 | ไม่มีขอบเขตจังหวัด | PASS | Integration T034 | |
| T035 | พิกัดสำนักงานยังไม่ยืนยัน | PASS | Integration T035 + E2E T035 | |
| T036 | ส่งคำขอพร้อมกัน | PASS | Integration T011/T036 (5 คำขอ) | |
| T037 | การจัดการ Cache | PASS | หลัง Login + ลงเวลา + Dashboard + รายงาน: cache มีเฉพาะไฟล์ Static same-origin · API/Auth ถูก cache 0 · cache รุ่นเก่าถูกลบ | Supabase จำลอง · Chromium (ไม่ใช่ Safari) |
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

## 3. การตรวจบน Production — BLOCKED (รอเจ้าของโครงการ)
| รายการ | สถานะ | เหตุ / วิธีปลดล็อก |
|---|---|---|
| ชุด SQL บน Production (ผลที่เจ้าของโครงการแจ้ง 5 ธ.ค.) | ชุด 1 PASS · ชุด 2 ติดตั้งแล้ว (48 ฟังก์ชัน/34 policy) · **ชุด 3: P01 FAIL 29 ฟังก์ชัน** · P02–P13, P11b PASS · ชุด 4 ยังไม่ทำ | ดูหัวข้อ 5 — รอผลชุดวินิจฉัย (คู่มือขั้น 4A) |
| ชุด SQL 1–4 บน `ldtzsacbkaoolyyvfyhw` | BLOCKED | เซสชันพัฒนาไม่มีสิทธิ์/เครือข่ายเข้าถึง Supabase — เจ้าของโครงการทำตาม `OWNER_RUNBOOK.md` แล้วส่งผลขั้น 1 และ 4 |
| Deploy Edge Function | BLOCKED | ต้องมี secret `SUPABASE_ACCESS_TOKEN` และการกดรันของเจ้าของโครงการ |
| เปิด https://yutiam15.github.io/PK-SMART-ATTENDANCE/ | BLOCKED | `github.io` ถูกปิดกั้นจากเครือข่ายเซสชันพัฒนา |
| GitHub Actions Variables | **FAIL (พบปัญหา)** | ตรวจจาก log ของ Build จริง: `VITE_SUPABASE_URL` ว่าง · `VITE_APP_ENV` ไม่ได้ตั้ง (demo) · มีเฉพาะ `VITE_SUPABASE_ANON_KEY` — ทั้งบน PR และเว็บปัจจุบันบน `main` → เจ้าของโครงการต้องตั้งตาม `OWNER_RUNBOOK.md` ขั้น 8 · `ci_pr1_run_47443425976.txt` |
| CI บน PR #1 (commit db73531 · รอบแก้ P01) | PASS | run [47450589542](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/47450589542): `test` (unit, integration 115, ชุด SQL ตรง migration, วงจร 1–5, E2E, secret scan) ✅ · `pg17-compat` (PG17.12 + PostGIS 3.3.7 · LF และ CRLF) ✅ · `build` ✅ · `deploy` ข้าม (ตั้งใจ) |
| CI บน PR #1 (commit 8c956e2) | PASS | test (16 ขั้นตอน รวมตรวจชุด SQL + วงจร 1–5) และ build สำเร็จ · deploy ข้าม (ตั้งใจ) · `ci_pr1_run_47443425976.txt` |
| ทดสอบ Restore จาก Backup ของ Supabase (ระดับ Project) | NOT TESTED | ต้องใช้แผน Pro/PITR · ทดสอบแล้วเฉพาะการกู้ภายในฐานข้อมูล (`backup_v100`) |

## 4. UAT บนอุปกรณ์จริง
ฉบับย่อ 5 อุปกรณ์: [UAT_DEVICES.md](UAT_DEVICES.md) · ฉบับเต็ม: [ACCEPTANCE_CHECKLIST.md](ACCEPTANCE_CHECKLIST.md) ส่วน C · **ยังไม่ได้ทดสอบบนอุปกรณ์จริงทุกเครื่อง (NOT TESTED)**

## 5. Postcheck P01 FAIL บน Production — วิเคราะห์และแก้ไข (รอบ 5 ธ.ค. 2569)
รายละเอียดเต็ม + ตาราง 29 ฟังก์ชัน: [docs/P01_RCA_v1.0.1.md](docs/P01_RCA_v1.0.1.md)

**ผลที่ตรวจแล้ว (มีหลักฐาน)**
| # | รายการ | PG16.15 + PostGIS 3.4.2 | PG17.12 + PostGIS 3.3.7 (image Production) |
|---|---|---|---|
| 1 | ไฟล์ชุดตาม Repository (LF): ชุด 1→2→3 | 0 FAIL · P01 48/48 ตรงทุกไบต์ | 0 FAIL · P01 48/48 ตรงทุกไบต์ · hash ตรงกับ PG16 ทุกตัว |
| 2 | ไฟล์ชุดแบบ CRLF + เกณฑ์ P01 **เดิม** | — | **ทำซ้ำอาการ Production ได้: P01 FAIL 29 ตัวชื่อเดียวกัน** · แถวอื่น PASS |
| 3 | ไฟล์ชุดแบบ CRLF + เกณฑ์ P01 **ใหม่** + P01b | P01 PASS (แจ้ง CRLF 2 ตัวในกรณีทดสอบ) | P01 PASS `ตรงทุกไบต์ 19/48 · ต่างเฉพาะขึ้นบรรทัด (CRLF) 29 ตัว` · P01b PASS · 0 FAIL |
| 4 | ชุดวินิจฉัย `diag_p01_functions.sql` | ตรงทุกไบต์ 48 · ความปลอดภัยตรง 48 | LF: ตรงทุกไบต์ 48 · CRLF: ต่างเฉพาะขึ้นบรรทัด 29 + ตรงทุกไบต์ 19 · ความปลอดภัยตรง 48 |
| 5 | ความเข้มงวด: แก้ตรรกะ / ช่องว่างท้ายบรรทัด / search_path / anon EXECUTE / SECURITY INVOKER | P01 หรือ P01b **FAIL** ถูกต้องทุกกรณี · วินิจฉัยชี้บรรทัด/คุณสมบัติที่ต่าง | (ใช้ SQL เดียวกัน) |

**ข้อสันนิษฐาน (ยังไม่ยืนยันบน Production):** ข้อความชุดที่ 2 ถูกแปลงขึ้นบรรทัดเป็น CRLF ระหว่างคัดลอก/วาง — ตรรกะและสิทธิ์ของฟังก์ชันจึงตรงกับ Repository

**รอทดสอบ:** (1) ชุดวินิจฉัยบน Production (ขั้น 4A.1) · (2) ชุดที่ 3 ฉบับใหม่บน Production (ขั้น 4A.2) ต้องได้ P01, P01b, P02–P13, P11b = PASS ทุกแถว

**CI:** งาน `pg17-compat` ผ่านบน GitHub Actions แล้ว (run 47450589542)

## 6. เครื่องมือสำรองฐานข้อมูลภายนอก (Supabase Free) — รอบ 5 ธ.ค. 2569
คู่มือ: [BACKUP_GUIDE.md](BACKUP_GUIDE.md) · เครื่องมือ: `tools/backup/PKSA-Backup.cmd` · ทดสอบ: `.github/workflows/backup-tool.yml` (ข้อมูลสมมติ ไม่เชื่อมต่อ Production)

**ผลที่ตรวจแล้ว (GitHub Actions run [47472585275](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/runs/47472585275) · หลักฐาน `backup_tool_ci_linux-supabase-pg17.txt`, `backup_tool_ci_windows.txt`)**
| # | รายการ | Linux · Supabase Postgres 17.12 + PostGIS 3.3.7 (จำลอง Production หลังชุด 1–4) | Windows Server 2025 · PowerShell 5.1 · PostgreSQL 17.12 |
|---|---|---|---|
| 1 | สำรอง (snapshot เดียวกันทุกไฟล์) | PASS · 38 ตาราง · ฟังก์ชัน 48 · Policy 34 · Trigger 19 · Auth ผู้ใช้ 8/identities 8/MFA 2 | PASS ผ่าน `PKSA-Backup.cmd` จริง |
| 2 | ตรวจไฟล์ (SHA256 + จำนวนแถวในไฟล์ = ฐานข้อมูล ทุกตาราง) | PASS | PASS (รวมตรวจไฟล์ชุดจาก Linux ด้วย pg_restore บน Windows) |
| 3 | กู้คืนลงฐานว่างแบบ Supabase Project ใหม่ แล้วเทียบ 12 หมวด (ข้อมูล md5 ทุกแถว, ฟังก์ชัน, Policy, RLS, Trigger, Constraint, Index, Enum, Sequence, Auth, สิทธิ์ GRANT) | **PASS ทุกหมวด** | **PASS ทุกหมวด** |
| 4 | ฐานที่กู้คืนผ่านชุดตรวจรับ (ชุดที่ 3) | P01–P13, P01b, P11b = PASS · 0 FAIL | — |
| 5 | สิทธิ์อัตโนมัติของ Supabase ไม่ทำให้ anon ได้สิทธิ์เกิน | P01b PASS | `anon: falsefalse` |
| 6 | ตัวป้องกัน: ปลายทางไม่ว่าง → ปฏิเสธ · ปลายทาง Production → ปฏิเสธ · ไฟล์ถูกแก้ 1 ไบต์ → ตรวจพบ | PASS ทั้ง 3 | — |
| 7 | ไม่มีรหัสผ่านในไฟล์สำรอง/บันทึก | PASS | PASS |
| 8 | ดาวน์โหลดเครื่องมือ PostgreSQL 17.12 จาก EnterpriseDB + ลายเซ็นดิจิทัล | — | PASS · `Valid CN=EnterpriseDB Corporation` ทั้ง 3 ไฟล์ |
| 9 | DPAPI · สิทธิ์โฟลเดอร์เฉพาะผู้ใช้/SYSTEM/Administrators · Task Scheduler · สำเนาสคริปต์ UTF-8 BOM | — | PASS |
| 10 | ข้อความภาษาไทย/เครื่องหมายคำพูด/ขึ้นบรรทัด กลับมาตรงทุกตัวอักษร | md5 ทุกแถวตรง | PASS |

**ข้อสันนิษฐาน (ยังไม่ยืนยันกับ Supabase จริง):** (1) บน Project จริง role `postgres` อ่านตาราง `auth.*` ได้ (ถ้าอ่านไม่ได้ เครื่องมือจะเตือนและข้ามเฉพาะส่วนนั้น) · (2) Session pooler รองรับ snapshot ข้ามการเชื่อมต่อ (ถ้าไม่รองรับ เครื่องมือสำรองต่อแบบไม่ล็อกจุดเวลาและเตือน) · (3) กู้คืนข้อมูล Auth ลง Project ใหม่ได้เมื่อโครงสร้างตาราง Auth รุ่นเดียวกัน

**รอทดสอบ:** ตั้งค่าบนเครื่องเจ้าของโครงการกับ Production (BACKUP_GUIDE เกณฑ์ B2–B5) · (ทางเลือก) ทดสอบกู้คืนลง Supabase Project ทดสอบจริง (B7) · การตั้งเวลาแบบ “หลังเข้าสู่ระบบ” บนบัญชีที่ไม่ใช่ผู้ดูแลเครื่อง (มีทางสำรองเป็นรายวันอย่างเดียวถ้าไม่ได้รับอนุญาต)


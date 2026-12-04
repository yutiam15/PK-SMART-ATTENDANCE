# SECURITY_PATCH_V1.0.1 — รายละเอียดการแก้ไขความปลอดภัย

## 1. ไฟล์ที่เกี่ยวข้อง
| ไฟล์ | หน้าที่ |
|---|---|
| `supabase/migrations/20261204000100_v1_0_1_enum.sql` | เพิ่มสถานะ `NOT_APPROVED` (ต้องแยกไฟล์ตามข้อจำกัด PostgreSQL) |
| `supabase/migrations/20261204000200_security_hardening_v1_0_1.sql` | แพตช์หลัก: Pre-check → constraint → helper → policy → RPC → GRANT/REVOKE |
| `supabase/ops/set1_backup_and_precheck.sql` | ชุดที่ 1: สำรองข้อมูลภายในฐานข้อมูล (`backup_v100`) + ตรวจความพร้อม |
| `supabase/ops/set2_apply_v1.0.1.sql` | ชุดที่ 2: ติดตั้งทั้งสองไฟล์ใน transaction เดียว + ตัวป้องกัน (ต้องมีสำเนา · ไม่ติดตั้งซ้ำ) |
| `supabase/ops/set3_postcheck.sql` | ชุดที่ 3: คำนวณสรุปใหม่ + ตรวจรับ P01–P17 |
| `supabase/ops/set4_bootstrap_system_admin_B.sql` | ชุดที่ 4: SYSTEM_ADMIN แยกจากผู้อำนวยการ (ทางเลือก B) |
| `supabase/ops/set5_rollback_to_v1.0.0.sql` · `restore_1_preview.sql` · `restore_2_missing_rows.sql` | ย้อนกลับ / กู้แถวที่หายจากสำเนา |
| `scripts/build-ops-sets.py` · `scripts/ops-cycle-test.sh` | สร้างชุด SQL จาก migration (ลายนิ้วมือฟังก์ชัน) · ทดสอบวงจรชุด 1–5 + กู้ข้อมูล |
| `supabase/rollback/v1.0.1_to_v1.0.0.sql` | ย้อนกลับ (ไม่ลบข้อมูล) |
| `supabase/functions/admin-invite-user/index.ts` + `handler.ts` | Edge Function (ตรรกะแยกให้ทดสอบได้ · fail-closed เมื่อไม่ตั้ง ALLOWED_ORIGIN) |
| `.github/workflows/deploy-edge-function.yml` | Deploy Edge Function แบบกดรันเอง + Smoke test |
| `scripts/scan-secrets.mjs` · `scripts/check-frontend-config.mjs` | สแกนคีย์ลับ (รองรับ base64url) · ตรวจรูปแบบ GitHub Variables |
| `eslint.config.mjs` · `tools/lint/` | ESLint (กฎความปลอดภัย no-eval/no-implied-eval/no-new-func = error) |
| `src/…` | Frontend (ดูข้อ 4) |
| `.github/workflows/ci-deploy.yml` | npm audit · ESLint · ทดสอบ · ตรวจชุด SQL · สแกนคีย์ก่อน/หลัง Build · Build บน PR โดยไม่ Deploy |
| `tests/integration/security_v1_0_1.test.ts` | ทดสอบความปลอดภัย 45 กรณี |

**หลักการ:** ไม่ลบตาราง/ข้อมูล · ไม่ปิด RLS · ไม่แก้พิกัดสำนักงาน · ไม่แตะบัญชี DIR001 · ฟังก์ชัน SECURITY DEFINER ทุกตัวกำหนด `search_path = ''` · ปฏิเสธเป็นค่าเริ่มต้น (fail-closed)

## 2. การแก้ไขรายประเด็น

| รหัส | วิธีแก้ไข | หลักฐานการทดสอบ |
|---|---|---|
| SEC-001 | `get_report`: `if not coalesce(v_staff,false) and (p_kind is distinct from 'INDIVIDUAL' or p_user_id is distinct from auth.uid())` → `NOT_AUTHORIZED` · ตรวจ kind/กลุ่มงาน/ผู้ใช้ (ต่างหน่วยงาน → `NOT_FOUND`) · ทบทวนเงื่อนไขลักษณะเดียวกันในทุก RPC และ helper (`can_approve_for`, `is_staff_viewer` ใช้ `coalesce`) | T023, T024 + 3 กรณี |
| SEC-002 | `app.is_backup_approver()` ต้อง ACTIVE + หน่วยงานเดียวกัน + MFA aal2 เมื่อเปิดบังคับ · `app.can_approve_any()` ใช้ร่วมกันทั้ง Backend และ `get_my_status.can_approve` · `list_pending_approvals` คืนว่างถ้าไม่มีสิทธิ์ · Composite FK `system_settings_backup_same_org` · Audit `approver_is_backup` | T039 + 3 กรณี |
| SEC-003 | ตรวจ NULL/NaN/Infinity/ช่วงพิกัด/enum/timestamp · บังคับ `p_client_time` · ธงใหม่ `ACCURACY_IMPLAUSIBLE` (< 1 ม.) · `DEVICE_CLOCK_SKEW`, `SPEED_ANOMALY`, `ACCURACY_IMPLAUSIBLE` → รอพิจารณา · `IDEMPOTENCY_CONFLICT` · advisory lock ต่อผู้ใช้ · ใช้เวลาเซิร์ฟเวอร์ | T010, T011/T036, T012 + 3 กรณี |
| SEC-004 | ต้นฉบับต้องเป็นของผู้ยื่น/หน่วยงาน/วันที่/ประเภทเดียวกัน · ไม่ระบุต้นฉบับ → ผูกรายการที่มีผลอัตโนมัติ · ห้ามเวลาอนาคต · ห้ามออกก่อนเข้า (`INVALID_SEQUENCE`) ทั้งตอนยื่นและตอนอนุมัติ (lock) · `review_flags`: `EARLIER_THAN_RECORDED`, `LATER_THAN_RECORDED`, `ORIGINAL_WAS_LATE` แสดงต่อผู้อนุมัติ · Audit มีค่าก่อน/หลัง | T018, T019, T020 + 2 กรณี |
| SEC-005 | `get_my_status` บัญชีไม่ ACTIVE → `ACCOUNT_INACTIVE` เท่านั้น · นโยบาย RLS `profiles_self`, `roles_self`, `ack_self`, `leave_read`, `assign_read` ต้อง ACTIVE · ทุก RPC ใช้ `app.current_org_id()` (ACTIVE เท่านั้น) · Edge Function: ระงับ → ban ใน Auth (ยกเลิก Session) หลังสถานะโปรไฟล์ไม่ ACTIVE · Frontend แสดงข้อความบัญชีถูกระงับ | T003, T038 |
| SEC-006 | Edge Function ตรวจ JWT ฝั่งเซิร์ฟเวอร์ · บทบาท SYSTEM_ADMIN ต้องอยู่ในหน่วยงานของผู้เรียก · MFA aal2 · ตรวจ UUID/ความยาว · บทบาท dedupe + EMPLOYEE · `service_provision_profile` (service_role เท่านั้น) ตรวจผู้เรียก/กลุ่มงาน/บทบาท · ขั้นตอน Bootstrap: `set4_bootstrap_system_admin_B.sql` (ทางเลือก B: บัญชีแยกจากผู้อำนวยการ — อนุมัติแล้ว) | T021 + 2 กรณี · ชุดที่ 4 (STOP 3 กรณี + สำเร็จ + รันซ้ำ) |
| SEC-007 | `classify_location` เรียงสำนักงานตาม `ครอบคลุมแน่นอน → อาจครอบคลุม → ระยะจากขอบ → ระยะ` · คำนึงถึงรัศมี/Polygon และ accuracy · ไม่มีสำนักงานที่ยืนยัน → `LOCATION_UNCERTAIN` | T034, T035 + 2 กรณี |
| SEC-008 | `get_dashboard`: `pending_today` (วันที่เลือก) แยกจาก `pending_total` (สะสม) · รายการต่อคน `pending_items` · KPI แตะเพื่อดูรายชื่อ | 1 กรณี + E2E |
| SEC-009 | `app.fallback_day_status()` ใช้ร่วมกันใน Summary/Dashboard/Report: ลา → ไปราชการ → วันหยุด → ยังไม่ลงเวลา · เพิ่ม `NOT_APPROVED` · **ไม่มีสถานะ “ขาดราชการ” อัตโนมัติ** | 3 กรณี |
| SEC-010 | ตรวจ input ทุก RPC (NULL, ค่าว่าง, enum, UUID, วันที่, timestamp, JSON object, NaN/Infinity, ความยาว, ช่วงค่า) → `INVALID_INPUT` | หลายกรณีใน T040 |
| SEC-011 | `app.effective_event()` ไม่นับ REJECTED · CORRECTION ที่อนุมัติแทนต้นฉบับ (ไม่นับซ้ำ) · ออก ≤ เข้า → `PENDING` · ไม่ได้รับอนุมัติอย่างเดียว → `NOT_APPROVED` · Trigger คำนวณใหม่เมื่อวันลา/คำสั่ง/วันหยุดเปลี่ยน | 1 กรณี + T012 |
| SEC-012 | ช่วงค่าปลอดภัย (ความแม่นยำ 10–200 ม., อายุพิกัด 15–300 วิ., นาฬิกา 30–900 วิ., Rate 2–20/นาที, ความเร็ว 80–1000 กม./ชม., แก้ย้อนหลัง 1–90 วัน, ผ่อนผัน 0–60 นาที, เข้างาน 06:00–12:00, เลิกงาน 12:00–21:00, วันทำงาน 1–7 วัน, เก็บข้อมูล 365–3650 วัน) · **ค่าเชิงนโยบาย** (MFA, ผู้อนุมัติสำรอง, Privacy Notice, Retention, ขอบเขตจังหวัด) ต้องเป็น DIRECTOR · ค่าเชิงเทคนิคต้องเป็น SYSTEM_ADMIN · Audit ค่าก่อน/หลัง | 3 กรณี |
| SEC-013 | advisory lock · `DUPLICATE_VERSION` · Exclusion constraint `office_locations_no_overlap` (btree_gist) · ย้อนหลังต้องมีเหตุผล ≥ 10 ตัวอักษร · ล่วงหน้าไม่เกิน 1 ปี · **ยืนยันพิกัดเป็นอำนาจ DIRECTOR** · ยืนยันซ้ำ/ฉบับเก่า → `ALREADY_CONFIRMED`/`SUPERSEDED` · ใช้เฉพาะพิกัดที่ยืนยันแล้ว | 3 กรณี |
| SEC-014 | Audit: `OFFICE_SAVED`, `OFFICE_CONFIRMED`, `SETTINGS_CHANGED`/`SECURITY_SETTINGS_CHANGED`, `ROLE_GRANTED/REVOKED`, `ACCOUNT_STATUS_CHANGED`, `REPORT_VIEW`, `REPORT_EXPORT`, คำขอแก้ไข/อนุมัติ (มีค่าก่อน/หลัง) + Trigger ระดับแถวเดิม (วันลา/คำสั่ง/สิทธิ์/โปรไฟล์) · `app.stamp_actor()` บังคับ `recorded_by/created_by` = ผู้เรียก · audit_logs แก้/ลบไม่ได้ | T026, T027 + 1 กรณี |
| SEC-015 | Composite FK (หน่วยงาน, ผู้ใช้) สำหรับผู้อนุมัติสำรอง ผู้อนุมัติคำสั่ง ผู้ตัดสินคำขอ · ทดสอบบัญชี 2 หน่วยงาน: อ่าน/เพิ่ม/แก้/กลุ่มงาน/สิทธิ์/อนุมัติ/พิกัด/รายงาน ข้ามหน่วยงาน ไม่ได้ | T022 + 1 กรณี |
| ADD-01 | `revoke execute … from public, anon` ทุกฟังก์ชัน + `alter default privileges` · grant เฉพาะที่จำเป็น | T040 |
| ADD-02 | `src/lib/supabase.ts` ปฏิเสธ `sb_secret_…` และ JWT role `service_role` · ใช้ `VITE_SUPABASE_PUBLISHABLE_KEY` (รองรับ `VITE_SUPABASE_ANON_KEY` เดิม) | ตรวจด้วย typecheck/E2E |
| ADD-03 | Workflow: ตรวจค่าตัวแปรก่อน Build (URL ต้องเป็น `*.supabase.co`, ห้าม secret) + สแกน `dist/` หลัง Build | `security_secret_scan.txt` |
| ADD-04 | `get_report` เปลี่ยนเป็น VOLATILE และบันทึก `REPORT_VIEW` | T027 |
| ADD-05 | หน้าหลักแจ้งเตือน “พิกัดสำนักงานยังไม่ยืนยัน / ไม่มีขอบเขตจังหวัด” และพาผู้อำนวยการไปหน้ายืนยัน | E2E T035 |

## 3. การเปลี่ยนแปลงที่มีผลต่อผู้ใช้ (Breaking changes)
| เรื่อง | เดิม | ใหม่ | ผลกระทบ |
|---|---|---|---|
| แก้ค่าเชิงนโยบาย | SYSTEM_ADMIN | DIRECTOR (ต้อง MFA ถ้าบังคับ) | ผู้ดูแลระบบแก้ MFA/ผู้อนุมัติสำรอง/Retention เองไม่ได้ |
| แก้ค่าเชิงเทคนิค | SYSTEM_ADMIN หรือ DIRECTOR | SYSTEM_ADMIN | **DIR001 มีเพียง DIRECTOR → ต้องเลือกทางเลือก Bootstrap** |
| ยืนยันพิกัดสำนักงาน | ผู้ดูแลระบบ/ผู้อำนวยการ | ผู้อำนวยการเท่านั้น | ตามหลักแบ่งแยกหน้าที่ |
| `admin_save_office` | 7 พารามิเตอร์ | + `p_reason` (ไม่บังคับ ยกเว้นย้อนหลัง) | Frontend ปรับแล้ว |
| `confirm_office` | `(uuid)` | `(uuid, p_note)` | Frontend ปรับแล้ว |
| `record_attendance` | เวลาเครื่องไม่บังคับ | ต้องส่ง `p_client_time` | Frontend ส่งอยู่แล้ว |

## 4. Frontend
`labels.ts` (สถานะ/ธงใหม่) · `Dashboard.tsx` (15 KPI แตะดูรายชื่อ, รออนุมัติวันนี้/สะสม) · `Home.tsx` (ชื่อหน่วยงาน, สถานะพื้นที่/ระยะ/ความแม่นยำ, คำเตือนตั้งค่าไม่ครบ) · `Admin.tsx` (แยกสิทธิ์แก้ค่า, ยืนยันพิกัด, เหตุผลย้อนหลัง) · `Approvals.tsx` (ธงพิจารณา) · `session.tsx` (บัญชีระงับ) · `supabase.ts` (ปฏิเสธ Secret key) · Service Worker 1.0.1 (ล้าง cache เก่า, ไม่ cache API)

## 5. การติดตั้ง/ย้อนกลับ
ดู [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) ส่วน “อัปเกรด 1.0.1” · [DATABASE_BACKUP_GUIDE.md](DATABASE_BACKUP_GUIDE.md) · [ROLLBACK_GUIDE.md](ROLLBACK_GUIDE.md)
ทดสอบวงจร ติดตั้ง → ย้อนกลับ → ติดตั้งซ้ำ บนสำเนาฐานข้อมูลรุ่น 1.0.0 ภายในเครื่องแล้ว ข้อมูลเดิมครบ

## ภาคผนวก — เพิ่มเติมรอบ Production Readiness (4–5 ธ.ค. 2569)
| เรื่อง | การแก้ไข | ทดสอบ |
|---|---|---|
| MFA (ข้อ 1.4) | `app.mfa_missing_privileged()` + `admin_update_settings` ปฏิเสธการเปิดบังคับ MFA (`MFA_NOT_READY`) ถ้าผู้อำนวยการ/ผู้ดูแลระบบ/ผู้อนุมัติสำรองที่ ACTIVE ยังไม่มี factor ที่ยืนยันแล้ว · ไม่บังคับ MFA โดยอัตโนมัติ | Integration ข้อ 1.4 · `ops_sets_cycle.txt` |
| Edge Function | ไม่ตั้ง `ALLOWED_ORIGIN` → 500 ทุกคำขอ (fail-closed) · ตรวจรูปแบบ body · audit `AUTH_BAN`/`AUTH_UNBAN` | Unit 10 กรณี · Deno check/smoke |
| CI | สแกน service_role JWT แบบ base64url (ของเดิมใช้ `base64 -d` อาจพลาด) · ตรวจ Variables ก่อน Build | `security_secret_scan.txt` |
| Dependencies | uuid ≥ 11.1.1 ผ่าน `overrides` (advisory กระทบ v3/v5/v6 ที่ส่ง buf; exceljs ใช้ v4) → `npm audit` 0 | `npm_audit.txt` |

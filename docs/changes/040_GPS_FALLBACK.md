# คำสั่ง 040/2569 — ลงเวลาสำรองกรณี GPS ขัดข้อง

> สถานะ: **พัฒนาและทดสอบในเครื่องแล้ว · Draft PR · ยังไม่ Merge / ยังไม่ Deploy / ยังไม่รัน SQL บน Production**
> ข้อมูลทดสอบทั้งหมดเป็นข้อมูลสมมติจาก `supabase/seed` — ไม่มีข้อมูลบุคลากรจริง

## 1. หลักการ (ตามเงื่อนไขอนุมัติ 10 ข้อ)

| ข้อ | เงื่อนไข | การดำเนินการ |
|---|---|---|
| 1 / Q1 | แยกเวลา 3 ค่า | `failure_reported_at` (เวลารับแจ้งเหตุ) · `submitted_at` (เวลารับคำขอ) · `certified_time` (เวลาปฏิบัติราชการที่ได้รับการรับรอง) — ทั้งหมดเป็นเวลา Server · ผู้อนุมัติต้อง **เลือก** ฐานเวลาเอง ไม่มีค่าเริ่มต้น · **ต้องระบุเหตุผล (≥10) และหลักฐานที่ใช้ตรวจสอบ (≥5)** ทุกครั้ง บันทึกใน Audit |
| 2 | ใช้กระบวนการอนุมัติ/Audit เดิม ห้ามอนุมัติอัตโนมัติ | คำขอสำรองสร้าง `correction_requests` ประเภท `GPS_UNAVAILABLE` ผ่าน `submit_correction_request` เดิม · อนุมัติด้วย `decide_correction_request` เดิม · Trigger ห้ามอนุมัติถ้ายังไม่รับรองเวลา (`GPS_NOT_CERTIFIED`) |
| 3 | ห้ามพิกัดเทียม/ห้ามเปลี่ยนเวลา Server/ห้ามถือเวลารับแจ้งเหตุเป็นเวลาราชการอัตโนมัติ | ไม่มีคอลัมน์พิกัด · รายการที่อนุมัติเป็น `CORRECTION` + `LOCATION_UNAVAILABLE` · ไม่แตะ `app.server_now()` · เวลารับรองเป็น null จนผู้อนุมัติเลือก |
| 4 | กันส่งซ้ำ/จำกัดความถี่/กันใช้ผิดวัตถุประสงค์ | idempotency key (unique ต่อผู้ใช้) → `GPS_FALLBACK_REPLAY` · ≤4 คำขอ/24 ชม. · ≤20 บันทึกเหตุ/ชม. · ห้ามใช้เมื่อลงเวลา GPS สำเร็จแล้ว · ธง `GPS_FALLBACK_FREQUENT` (≥3 ใน 30 วัน, Q4: ไม่ปิดกั้น) · `NO_PRIOR_GPS_FAILURE` · `DEVICE_NOT_VERIFIED` |
| 5 | Dashboard แยกรายการ | สรุปรายวันเป็น "รอพิจารณา" ระหว่างคำขอค้าง · หน้า Dashboard มีส่วน "GPS ขัดข้อง — รอพิจารณา" แยก ไม่นับใน "ลงเวลาแล้ว" |
| 6 | คำแนะนำ Android / Samsung / PWA | `src/lib/gpsHelp.ts` — คำแนะนำตามรหัสข้อผิดพลาด × แพลตฟอร์ม × PWA |
| 7 | ทดสอบร่วมระบบเดิม | ลงเวลาปกติ · OT (PR #25) · Kiosk · Device Binding · คำสั่ง 039 (PR #29) — ดู `docs/test-evidence/040/` |
| 8 | Unit / DB / E2E / Security / Regression | ดูหัวข้อ 5 |
| 9 | แผนทดสอบ Samsung Galaxy S25 Ultra จริง | `docs/test-plans/040_S25_ULTRA.md` (แยกผลจำลองกับผลอุปกรณ์จริง) |
| 10 | Branch `claude/gps-fallback` + Draft PR | ✔ |

Q2 ไม่เก็บพิกัด เก็บเฉพาะตัวเลขความแม่นยำ · Q3 ไม่มีไฟล์แนบใน v1 · Q5 แตกจาก main และทดสอบรวมกับ PR #25/#29 ในเครื่อง

## 2. ฐานข้อมูล (`supabase/migrations/20261217000100_gps_fallback.sql`)

| วัตถุ | รายละเอียด |
|---|---|
| `public.gps_failure_reports` | บันทึกเหตุขัดข้อง (รหัส ครั้งที่ลอง ความแม่นยำดีที่สุด แพลตฟอร์ม PWA สิทธิ์ตำแหน่ง) · เวลา Server · INSERT ได้เฉพาะคอลัมน์วินิจฉัย |
| `public.gps_fallback_requests` | คำขอสำรอง 1:1 กับ `correction_requests` · ผู้ใช้ INSERT ได้เฉพาะคอลัมน์ข้อมูลคำขอ · ผู้อนุมัติ UPDATE ได้เฉพาะ `certified_basis`, `certified_reason`, `certified_evidence` · CHECK: มีเวลารับรอง ⇔ มีเหตุผลและหลักฐาน · ไม่มี DELETE |
| schema `gps_guard` | ฟังก์ชัน Trigger (SECURITY DEFINER, `search_path=''`) · ไม่ให้สิทธิ์ authenticated/anon · ไม่เพิ่มฟังก์ชันใน public/app |
| Trigger บน `correction_requests` | ห้ามอนุมัติคำขอสำรองที่ยังไม่รับรอง · คำนวณสรุปรายวันใหม่เมื่อสถานะเปลี่ยน |
| Trigger บน `attendance_daily_summary` | วันที่มีคำขอสำรองค้าง → `PENDING_REVIEW` (ไม่ทับ `ON_LEAVE`) · ทำงานหลัง Trigger 039 (ลำดับตัวอักษร) จึงเปลี่ยน `FIELD_AUDIT_REVIEW` เป็น `PENDING_REVIEW` ระหว่างคำขอค้าง และกลับเป็นสถานะตามจริงเมื่ออนุมัติ/ยกเลิก |
| Audit | `GPS_FALLBACK_SUBMITTED`, `GPS_FALLBACK_CERTIFIED` + `CORRECTION_SUBMITTED`/อนุมัติเดิม + `app.audit_row_change` |

**ผลต่อชุดตรวจ Production v1.0.1:** ไม่แก้ฟังก์ชันเดิม (P01 = 48 ตัวเท่าเดิม) · P04 ไม่นับตาราง `gps_*` (เหมือนที่ไม่นับ `leave_requests`) — Policy ของ v1.0.1 ยัง = 34 · ปรับ `scripts/build-ops-sets.py` และ `supabase/ops/_src/postcheck_query.sql` แล้วสร้าง `set3_postcheck.sql` ใหม่

> เมื่อรวมกับ PR #25 (OT) ต้องรวมเงื่อนไข P04 เป็น `not like 'gps\_%' and not like 'ot\_%'` (ทดสอบรวมแล้ว ผ่าน)

## 3. ลำดับการใช้งาน

1. บุคลากรกดลงเวลา → อ่านพิกัดไม่ได้ → แสดงข้อความเดิม + **คำแนะนำตามเครื่อง** + บันทึกเหตุขัดข้อง (ไม่มีพิกัด)
2. ลองแก้ตามคำแนะนำ → ลงเวลาปกติได้ = จบ (ไม่มีคำขอ)
3. ยังไม่ได้ → "ลงเวลาสำรอง (GPS ขัดข้อง)" กรอกเหตุผล ≥10 ตัวอักษร → ระบบสร้างคำขอแก้ไขเดิม สถานะ "รอพิจารณา"
4. ผู้อนุมัติเห็นเวลา 3 ค่า + ธง → **เลือกเวลาที่รับรอง** (เวลารับแจ้งเหตุ หรือ เวลารับคำขอ) + **กรอกเหตุผลและหลักฐาน** → อนุมัติ/ไม่อนุมัติตามกระบวนการเดิม
5. อนุมัติ → รายการ `CORRECTION` เวลา = เวลาที่รับรอง ไม่มีพิกัด · สรุปรายวันคำนวณใหม่

## 3.1 OT (PR #25) ไม่ได้รับผลกระทบ

โมดูล OT ใช้ตาราง `ot_events` ของตนเอง ไม่อ่าน `attendance_events` · การทดสอบรวมยืนยันจำนวน `ot_events` ไม่เปลี่ยนเมื่อยื่น/อนุมัติคำขอสำรอง

## 3.2 สภาพแวดล้อมทดสอบเครื่องจริง (Sandbox — ไม่ใช่ Production · ไม่มีค่าใช้จ่าย)

- Build ด้วย `VITE_APP_ENV=sandbox` (`bash scripts/build-sandbox.sh <base> <out>`) — ใช้ Backend จำลองในเบราว์เซอร์ (`src/sandbox/backend.ts`, localStorage) ไม่เชื่อม Supabase ใด ๆ · มีแถบม่วง "SANDBOX" ทุกหน้า
- Build ปกติ/Production ตัดโค้ด Sandbox ออกทั้งหมด · CI ตรวจด้วย `scripts/check-sandbox-excluded.mjs dist`
- บัญชีสมมติ `@sandbox.pksa.invalid` เท่านั้น · ส่งออกหลักฐาน .json (ไม่มีพิกัด)
- คู่มือเจ้าของโครงการ: `docs/test-plans/040_S25_ULTRA_GUIDE.md`

## 4. การติดตั้ง/ถอน (ยังไม่ดำเนินการ — ต้องได้รับอนุมัติเป็นลายลักษณ์อักษร)

- ติดตั้ง: รัน migration ไฟล์เดียว (idempotent) → deploy Frontend → รัน `set3_postcheck.sql` (คาด P01/P04 PASS)
- ถอน: ลบ Trigger 6 ตัวในไฟล์ migration (คำขอสำรองที่ค้างใช้ช่องทางคำขอแก้ไขเดิมต่อได้) · ตารางเก็บไว้เป็นหลักฐาน ไม่ลบข้อมูล · Frontend ย้อน build เดิม

## 5. ผลทดสอบ (ผลจำลอง — ไม่ใช่ผลบนอุปกรณ์จริง)

| ชุด | ผล | หลักฐาน |
|---|---|---|
| DB + Security (`gps_fallback.test.ts`) | 23/23 | `docs/test-evidence/040/gps_branch_full.txt` |
| Mutation (ใส่ข้อบกพร่อง 7 แบบ รวม M7 ตัดการบังคับเหตุผล/หลักฐาน) | จับได้ 7/7 | `docs/test-evidence/040/mutation.txt` |
| Integration ทั้งหมด (Regression รวม Kiosk/Device Binding/ops sets) | 196/196 | `gps_branch_full.txt` |
| Unit | 96/96 | `gps_branch_full.txt` |
| E2E (Pixel 7 + Desktop, UA Samsung S25 Ultra จำลอง) | 116 ผ่าน / 8 ข้าม (เดิม) | `gps_branch_full.txt` |
| ทดสอบรวม + OT + 039 | Integration 302/302 (รวมสถานการณ์ร่วม 3 ชุด) · Unit 113/113 · E2E 134 ผ่าน 3 ใน 4 รอบ (รอบแรกไม่ผ่าน 1 แบบครั้งคราว ทำซ้ำไม่ได้ — บันทึกไว้) | `docs/test-evidence/040/combined_full.txt` |
| Build ปกติไม่มีโค้ด Sandbox / Build Sandbox + Smoke (S25 UA) | ผ่าน · Smoke 10/10 ขั้น | `gps_branch_full.txt`, `sandbox_smoke.txt` |
| อ้างอิงไฟล์:บรรทัด ทุกข้อกำหนด | 41 รายการ | `docs/test-evidence/040/code_references.md` |
| tsc / lint / scan-secrets | 0 error · warnings เท่าฐาน main (68) · ไม่พบคีย์ลับ | `gps_branch_full.txt` |

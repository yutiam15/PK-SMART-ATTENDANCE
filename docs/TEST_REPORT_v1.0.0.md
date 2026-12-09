# TEST_REPORT — PK Smart Attendance v1.0.0-rc.1

วันที่ทดสอบ: 3 ธันวาคม 2569 (2026-12-03T22:31Z) · ผู้ทดสอบ: ระบบอัตโนมัติในเซสชันพัฒนา (Claude Code)
สภาพแวดล้อม: Linux, Node 22.23, PostgreSQL 16.15, PostGIS 3.4.2, Chromium (Playwright 1.65), ข้อมูลสมมติทั้งหมด

## สรุปผล (ทดสอบจริงแล้ว)
| ชุดทดสอบ | จำนวน | ผ่าน | ไม่ผ่าน | หลักฐาน |
|---|---|---|---|---|
| TypeScript typecheck | — | ผ่าน | — | `docs/test-evidence/typecheck.txt` |
| Production build | — | ผ่าน | — | `docs/test-evidence/build.txt` |
| Unit (Vitest) | 22 | 22 | 0 | `docs/test-evidence/unit.txt` |
| Integration (PostgreSQL+PostGIS จริง, RLS) | 50 | 50 | 0 | `docs/test-evidence/integration.txt` |
| E2E (Playwright: Pixel 7 + Desktop) | 33 (+3 ข้ามตามเงื่อนไข) | 33 | 0 | `docs/test-evidence/e2e.txt`, `docs/test-evidence/report-daily-th.pdf`, `docs/screenshots/` |

ข้อบกพร่องที่พบระหว่างทดสอบและแก้แล้ว: (1) Leaflet ล้มเมื่อแสดงแผนที่ในใบรับลงเวลา ทำให้แอปหยุดทำงานหลังบันทึกสำเร็จ (2) Service Worker ทำให้หน้า reload เมื่อติดตั้งครั้งแรก (3) การต่อ text[] ใน PL/pgSQL ผิดชนิด — ทั้งหมดแก้และทดสอบซ้ำผ่าน

## รายละเอียดตามกรณีข้อกำหนด
| # | กรณี | Expected | Actual | ผล | หลักฐาน (ชื่อ test) |
|---|---|---|---|---|---|
| T01 | Login ถูก/ผิด | เข้าได้ / ข้อความผิดพลาด | ตามคาด | ✅ Pass (mock Auth) | e2e: Authentication › Login … |
| T02 | บัญชีถูกระงับ | ปฏิเสธ + ไม่เห็นข้อมูล | ACCOUNT_INACTIVE, office_locations = 0 แถว, UI แจ้งระงับ | ✅ | integration: บัญชีถูกระงับ…; e2e: บัญชีถูกระงับ |
| T03 | ข้ามผู้ใช้/หน่วยงาน | ไม่เห็น | พนักงานเห็นเฉพาะของตน; Director ต่างหน่วยงานเห็น 0 | ✅ | integration: พนักงานเห็นเฉพาะ…, ผู้ใช้ต่างหน่วยงาน… |
| T04 | เปลี่ยน Role ไม่ได้รับอนุญาต | ถูกปฏิเสธ | permission denied / NOT_AUTHORIZED / SELF_ROLE_CHANGE_FORBIDDEN | ✅ | integration: ผู้ใช้เปลี่ยน role… |
| T05 | ในสำนักงาน | OFFICE, เวลาเซิร์ฟเวอร์ | ตามคาด, ref `PKSA-20261207-nnnnnn` | ✅ | integration + e2e: ไม่แสดงว่าสำเร็จจนกว่า Backend ยืนยัน |
| T06 | ในจังหวัดนอกสำนักงาน | ต้องระบุภารกิจ, PENDING | WORK_TYPE_REQUIRED → WORK_DETAIL_REQUIRED → INSIDE_PROVINCE/PENDING; มีคำสั่ง → NOT_REQUIRED | ✅ | integration |
| T07 | นอกจังหวัด | บันทึกได้ + เหตุผล + PENDING | ตามคาด | ✅ | integration |
| T08 | เส้นเขตจังหวัด | LOCATION_UNCERTAIN | ตามคาด (+NEAR_PROVINCE_EDGE) | ✅ | integration |
| T09 | ความแม่นยำต่ำ | ไม่บันทึก | ACCURACY_TOO_LOW ทั้ง client (ลอง 3 ครั้ง) และ server | ✅ | unit, integration, e2e |
| T10 | พิกัดเก่า | ปฏิเสธ | STALE / POSITION_STALE | ✅ | unit, integration |
| T11 | ปฏิเสธ GPS | ข้อความ + ทางเลือก | PERMISSION_DENIED, ไม่ส่ง RPC | ✅ | unit, e2e |
| T12 | GPS Timeout | ลองใหม่/แจ้ง | ตามคาด | ✅ | unit |
| T13 | โน้ตบุ๊กไม่มี GPS | แจ้ง/ไม่บันทึก | UNSUPPORTED, LOCATION_UNAVAILABLE | ✅ (จำลอง) · ⏳ อุปกรณ์จริง | unit, integration |
| T14 | ปรับเวลาเครื่อง | ใช้เวลาเซิร์ฟเวอร์ | server_timestamp = เวลาเซิร์ฟเวอร์, DEVICE_CLOCK_SKEW | ✅ | integration |
| T15 | กดซ้ำ | ไม่ซ้ำ | REPLAYED (id เดิม), ALREADY_CHECKED_IN | ✅ | integration |
| T16 | ส่งพร้อมกัน | สำเร็จ 1 | 1 สำเร็จ / 4 ALREADY_CHECKED_IN | ✅ | integration |
| T17 | ออกก่อนเข้า | ปฏิเสธ | CHECK_IN_REQUIRED | ✅ | integration |
| T18 | เน็ตขัดข้องระหว่างบันทึก | ส่งซ้ำไม่ซ้ำ | ส่งครั้งที่ 2 ใช้ idempotency key เดิม | ✅ (UI) | e2e |
| T19 | ขอแก้ไข | ส่งได้/กันซ้ำ | SUBMITTED, DUPLICATE_PENDING, INVALID_TIME | ✅ | integration |
| T20 | อนุมัติ/ไม่อนุมัติ | event ใหม่, ต้นฉบับคงเดิม | ตามคาด + approval_records + audit | ✅ | integration |
| T21 | อนุมัติของตนเอง | ห้าม | SELF_APPROVAL_FORBIDDEN, ผู้อนุมัติสำรองพิจารณาได้ | ✅ | integration |
| T22 | วันหยุด | ลงเวลาได้ + ธง | NON_WORKING_DAY | ✅ | integration |
| T23 | ข้ามวัน | work_date ไทย | 23:59 → 11 ธ.ค., 00:01 → 12 ธ.ค. | ✅ | unit, integration |
| T24 | Excel/PDF ไทย | ไม่เพี้ยน | Excel อ่านกลับถูกต้อง; PDF ข้อความไทยดึงกลับได้ครบ | ✅ (Chromium) · ⏳ เครื่องพิมพ์/Safari จริง | unit, e2e: report-pdf |
| T25 | ติดตั้ง PWA | ติดตั้งได้ | manifest/icons/SW scope ถูกต้อง | 🟡 บางส่วน · ⏳ ติดตั้งจริงบนอุปกรณ์ | e2e: Web App Manifest… |
| T26 | อัปเดต SW | แจ้งอัปเดต | ใส่เวอร์ชันใน sw.js/version.json ถูกต้อง | 🟡 บางส่วน · ⏳ flow อัปเดตจริง | e2e |
| T27 | บุคคลภายนอก | ถูกปฏิเสธ | anon: permission denied; ไม่มีปุ่มสมัคร; CSP | ✅ | integration, e2e |
| + | Rate limit / Privacy ack / MFA aal2 / Office versioning / Retention / รายงาน 8 / Dashboard / LATE-EARLY | ตามข้อกำหนด | ตามคาด | ✅ | integration |

## ยังไม่ได้ทดสอบ (ต้องดำเนินการเพิ่ม)
| รายการ | เหตุผล |
|---|---|
| ทดสอบกับ Supabase Project จริง (Auth จริง, PostgREST, Edge Function `admin-invite-user`) | ไม่มี Credential/สิทธิ์สร้าง Project ในเซสชันนี้ |
| อุปกรณ์จริง: Android, Samsung S25 Ultra, iPhone, iPad, Huawei Tablet, Windows Notebook, MacBook | ไม่มีอุปกรณ์ — ใช้ `ACCEPTANCE_CHECKLIST.md` ส่วน C |
| GPS จริงภายในอาคารสำนักงาน/ขอบเขตจังหวัดจริง | ยังไม่มีพิกัดสำนักงานที่ยืนยันแล้ว |
| E2E กับ Backend จริง (ไม่ใช้ mock) | รอ Demo Project |
| Penetration test อิสระ / Load test | นอกขอบเขตเซสชัน |
| `scripts/create-demo-users.mjs` | ต้องใช้ service role ของ Demo Project |

E2E ใช้ mock ของ Supabase HTTP API จึงยืนยัน **พฤติกรรมหน้าจอ** เท่านั้น — ตรรกะ Backend ยืนยันด้วย Integration test บน PostgreSQL/PostGIS จริง

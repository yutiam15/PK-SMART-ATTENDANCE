# TEST_PLAN — PK Smart Attendance v1.0.0

## ระดับการทดสอบ
| ระดับ | เครื่องมือ | สภาพแวดล้อม | ไฟล์ |
|---|---|---|---|
| Unit | Vitest | Node 22 | `tests/unit/*.test.ts` |
| Integration (Backend จริง) | Vitest + node-postgres | PostgreSQL 16 + PostGIS 3.4 + ไฟล์จำลอง auth ของ Supabase (`supabase/local/00_supabase_stub.sql`) เรียกในบทบาท `anon`/`authenticated` พร้อม JWT claims เหมือน PostgREST | `tests/integration/*.test.ts` |
| End-to-End (UI) | Playwright (Pixel 7 + Desktop Chrome) | Build จริง + `vite preview` + **Supabase HTTP API แบบ mock** + GPS จำลอง | `tests/e2e/*.spec.ts` |
| อุปกรณ์จริง (Manual) | ผู้ทดสอบ | Supabase Demo Project + อุปกรณ์ตามรายการ | `ACCEPTANCE_CHECKLIST.md` ส่วน C |

การทดสอบอัตโนมัติ **แยก** จากการทดสอบบนอุปกรณ์จริง · ห้ามใช้ข้อมูลบุคลากรจริงในการทดสอบ (ใช้ข้อมูลสมมติใน seed)

## วิธีรัน
```bash
npm test                    # unit
bash scripts/local-db.sh    # (ทางเลือก) สร้าง DB ทดสอบเอง
npm run test:db             # integration — ต้องตั้ง PGHOST/PGPORT/PGUSER(/PGPASSWORD)
npm run test:e2e            # E2E — build + preview อัตโนมัติ
SCREENSHOTS=1 npx playwright test tests/e2e/screenshots.spec.ts   # ภาพหน้าจอประกอบรายงาน
```

## กรณีทดสอบตามข้อกำหนด (ข้อ 20)
| # | กรณี | ระดับ | ผลที่คาดหวัง |
|---|---|---|---|
| T01 | Login บัญชีถูกต้อง/ไม่ถูกต้อง | E2E (mock) + Manual | เข้าได้ / แสดง "อีเมลหรือรหัสผ่านไม่ถูกต้อง" |
| T02 | บัญชีถูกระงับ | Integration + E2E | RPC ปฏิเสธ ACCOUNT_INACTIVE, RLS ไม่คืนข้อมูล, UI แจ้งถูกระงับ |
| T03 | เข้าถึงข้อมูลข้ามผู้ใช้/ข้ามหน่วยงาน | Integration | เห็นเฉพาะที่มีสิทธิ์ |
| T04 | เปลี่ยน Role โดยไม่ได้รับอนุญาต | Integration | permission denied / NOT_AUTHORIZED / SELF_ROLE_CHANGE_FORBIDDEN |
| T05 | ลงเวลาในสำนักงาน | Integration + E2E | OFFICE, NOT_REQUIRED, เลขอ้างอิง |
| T06 | ในจังหวัดนอกสำนักงาน | Integration | ต้องระบุภารกิจ → INSIDE_PROVINCE, PENDING (หรือไม่ต้องอนุมัติถ้ามีคำสั่ง) |
| T07 | นอกจังหวัด | Integration | ไม่ปฏิเสธ, ต้องมีเหตุผล, OUTSIDE_PROVINCE, PENDING |
| T08 | บริเวณเส้นเขตจังหวัด | Integration | LOCATION_UNCERTAIN |
| T09 | พิกัดคลาดเคลื่อนสูง | Unit + Integration + E2E | ลองใหม่ 3 ครั้ง, ACCURACY_TOO_LOW, ไม่บันทึก |
| T10 | พิกัดเก่า | Unit + Integration | STALE / POSITION_STALE |
| T11 | ผู้ใช้ปฏิเสธ GPS | Unit + E2E | PERMISSION_DENIED, ไม่ลองซ้ำ, แนะนำคำขอเหตุจำเป็น |
| T12 | GPS Timeout | Unit | ลองใหม่ / TIMEOUT |
| T13 | โน้ตบุ๊กไม่มี GPS | Unit + Integration + Manual | UNSUPPORTED / ความแม่นยำต่ำ / LOCATION_UNAVAILABLE |
| T14 | ปรับเวลาบนอุปกรณ์ | Integration | ใช้เวลาเซิร์ฟเวอร์ + DEVICE_CLOCK_SKEW |
| T15 | กดลงเวลาซ้ำ | Integration | REPLAYED / ALREADY_CHECKED_IN |
| T16 | ส่งคำขอพร้อมกัน | Integration | สำเร็จ 1 จาก 5 |
| T17 | ออกก่อนเข้า | Integration | CHECK_IN_REQUIRED |
| T18 | อินเทอร์เน็ตขัดข้องระหว่างบันทึก | E2E | ไม่ทราบผล → ส่งซ้ำด้วยคีย์เดิม |
| T19 | ขอแก้ไขข้อมูล | Integration | SUBMITTED, กันซ้ำ, ห้ามเวลาอนาคต |
| T20 | อนุมัติ/ไม่อนุมัติ | Integration | สร้าง event CORRECTION, ต้นฉบับไม่เปลี่ยน, approval_records, audit |
| T21 | อนุมัติรายการของตนเอง | Integration | SELF_APPROVAL_FORBIDDEN, ผู้อนุมัติสำรองทำได้ |
| T22 | วันหยุดราชการ | Integration | ลงเวลาได้ + NON_WORKING_DAY |
| T23 | วันที่/เวลาข้ามวัน | Unit + Integration | work_date ตามเวลาไทย |
| T24 | ส่งออก Excel/PDF ภาษาไทย | Unit + E2E | อ่านกลับได้/ข้อความไทยถูกต้องใน PDF |
| T25 | ติดตั้ง PWA | E2E (บางส่วน) + Manual | manifest/icons/SW ถูกต้อง; ติดตั้งจริงบนอุปกรณ์ = Manual |
| T26 | อัปเดต Service Worker | E2E (บางส่วน) + Manual | version.json/sw version; flow อัปเดตจริง = Manual |
| T27 | ป้องกันบุคคลภายนอก | Integration + E2E | anon ถูกปฏิเสธ, ไม่มีสมัครเอง, CSP |
| เพิ่ม | Rate limit, Privacy ack, MFA aal2, Office versioning, Retention, รายงาน 8 ประเภท, Dashboard, LATE/EARLY_LEAVE | Integration | ตามข้อกำหนด |

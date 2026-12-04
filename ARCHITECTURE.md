# ARCHITECTURE — PK Smart Attendance v1.0.0

## 1. ภาพรวม
```mermaid
flowchart LR
  U[ผู้ใช้: มือถือ/แท็บเล็ต/โน้ตบุ๊ก<br/>PWA บนเบราว์เซอร์] -- HTTPS --> GH[GitHub Pages<br/>ไฟล์ static: HTML/JS/CSS]
  U -- HTTPS + JWT --> SA[Supabase Auth<br/>Login / Reset / MFA]
  U -- HTTPS RPC --> PR[PostgREST]
  PR --> DB[(PostgreSQL + PostGIS<br/>RLS ทุกตาราง)]
  U -- HTTPS (admin) --> EF[Edge Function<br/>admin-invite-user]
  EF -- service role (ฝั่งเซิร์ฟเวอร์) --> SA
  EF --> DB
  U -- ภาพแผนที่ (ไม่มีข้อมูลบุคคล) --> OSM[OpenStreetMap Tiles]
```
- **Frontend** ไม่มีสิทธิ์เขียนตารางลงเวลา — เรียก RPC `record_attendance` (SECURITY DEFINER) เท่านั้น
- **Backend เป็นผลหลัก**: เวลาทางการ = เวลาเซิร์ฟเวอร์ (`clock_timestamp()`), สถานะพื้นที่ = PostGIS
- **Multi-tenant**: ทุกตารางมี `organization_id` และ RLS เทียบกับ `app.current_org_id()`
- ไม่มี Mock ใน Frontend — ถ้าไม่ตั้งค่า Supabase หน้าเว็บจะแจ้งว่ายังไม่เชื่อมต่อ Backend

## 2. ลำดับการลงเวลา
```mermaid
sequenceDiagram
  participant P as ผู้ใช้ (PWA)
  participant G as GPS อุปกรณ์
  participant R as RPC record_attendance
  participant D as PostgreSQL/PostGIS
  P->>P: 1 ตรวจ Session/ออนไลน์/รับทราบ Privacy Notice
  P->>G: 2-3 getCurrentPosition(highAccuracy, maxAge 0, timeout 15s) ลองได้ 3 ครั้ง
  G-->>P: lat, lng, accuracy, timestamp
  P->>P: 4 ตรวจความสด/ความแม่นยำ (≤ เกณฑ์)
  P->>R: 5 HTTPS + idempotency key + เวลาเครื่อง
  R->>D: 6 ตรวจบัญชี/สิทธิ์/input · advisory lock ต่อผู้ใช้ · idempotency · rate limit
  R->>D: 7 now = เวลาเซิร์ฟเวอร์ · work_date = วันที่ Asia/Bangkok
  R->>D: 8 ตรวจลำดับ Check-in/Check-out และซ้ำ
  R->>D: 9 classify: ST_DWithin/ST_Covers (สำนักงาน), ST_Covers + ระยะถึงเส้นเขต (จังหวัด)
  R->>D: 10 INSERT event + attempt + summary + audit (ธุรกรรมเดียว)
  R-->>P: 11 {ok, reference_no, สถานะ, ระยะ, การอนุมัติ}
  P->>P: แสดง "สำเร็จ" เฉพาะเมื่อได้ ok จาก Backend
```

## 3. การจำแนกพื้นที่ (Location Status)
| เงื่อนไข (r = รัศมีสำนักงาน, a = accuracy) | ผล |
|---|---|
| วงคลาดเคลื่อนอยู่ในสำนักงานทั้งหมด (`ST_DWithin(office, pt, r − a)` หรือ `ST_Covers(polygon, buffer(pt,a))`) | OFFICE |
| วงคลาดเคลื่อนแตะขอบสำนักงาน (`ST_DWithin(office, pt, r + a)`) | LOCATION_UNCERTAIN (+NEAR_OFFICE_EDGE) |
| ระยะถึงเส้นเขตจังหวัด < a | LOCATION_UNCERTAIN (+NEAR_PROVINCE_EDGE) |
| `ST_Covers(จังหวัด, pt)` | INSIDE_PROVINCE |
| อื่น ๆ | OUTSIDE_PROVINCE |
| ไม่มีพิกัด | ไม่บันทึกจาก GPS → ใช้คำขอลงเวลาด้วยเหตุจำเป็น (บันทึกเป็น LOCATION_UNAVAILABLE เมื่ออนุมัติ) |

ใช้ `geography(…, 4326)` เพื่อคำนวณหน่วยเมตรบนทรงรี WGS84

## 4. สถานะที่แยกจากกัน
| มิติ | ค่า | เก็บที่ |
|---|---|---|
| Location Status | OFFICE … LOCATION_UNAVAILABLE | `attendance_events.location_status` |
| Attendance Status | ON_TIME, LATE, EARLY_LEAVE, NOT_CHECKED_IN, ON_LEAVE, OFFICIAL_DUTY, PENDING_REVIEW, NON_WORKING_DAY | `attendance_daily_summary` (คำนวณ) |
| Work Type | OFFICE, AUDIT_FIELD, EXTERNAL_MEETING, OFFICIAL_TRAVEL, OFFSITE, WFH, LEAVE, OTHER | `attendance_events.work_type` |
| Approval Status | NOT_REQUIRED, PENDING, APPROVED, REJECTED | ค่าเริ่มต้นใน event + ผลจริงใน `approval_records` |

ระบบ **ไม่มีสถานะ "ขาดราชการ"** — "ยังไม่ลงเวลา" ต้องให้เจ้าหน้าที่ตรวจสอบการลา/ไปราชการ/เหตุจำเป็นก่อน

## 5. Frontend
- React 19 + TypeScript + Vite, HashRouter (เหมาะกับ GitHub Pages), CSS Design System (`src/styles.css`)
- `src/lib/geo.ts` อ่านพิกัด/ลองใหม่ · `src/lib/api.ts` RPC + แยกเครือข่ายขัดข้อง · `src/lib/session.tsx` Session + หมดเวลา 30 นาที
- `src/lib/reports.ts` + `excel.ts` นิยามรายงานเดียวใช้ทั้งจอ/Excel/พิมพ์
- Service Worker `src/sw/sw.js` (ใส่เวอร์ชันตอน build) · `version.json` สำหรับตรวจเวอร์ชันใหม่
- CSP ฝังใน index.html ตอน build จำกัด connect-src เฉพาะ Supabase ของโครงการ

## 6. ข้อจำกัดเชิงสถาปัตยกรรม
- ไม่รองรับกะข้ามเที่ยงคืน (work_date = วันที่ของเวลาลงเวลาตามเวลาไทย)
- ตรวจจับ Fake GPS ได้เพียงสัญญาณ (ความเร็วผิดธรรมชาติ, นาฬิกาเครื่องคลาดเคลื่อน) ไม่สามารถป้องกันได้ทั้งหมด
- GitHub Pages ไม่รองรับ HTTP security headers แบบกำหนดเอง → ใช้ CSP ผ่าน meta (ไม่รองรับ frame-ancestors)

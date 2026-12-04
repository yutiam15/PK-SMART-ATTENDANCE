# SECURITY — PK Smart Attendance v1.0.0

## มาตรการที่ใช้
| ด้าน | มาตรการ | หลักฐาน/ทดสอบ |
|---|---|---|
| การขนส่ง | HTTPS เท่านั้น (GitHub Pages + Supabase), Geolocation API ใช้ได้เฉพาะ secure context | geo.test: INSECURE_CONTEXT |
| สิทธิ์ | RLS เปิดทุกตาราง, grant เฉพาะ SELECT, เขียนผ่าน RPC/Policy ที่ตรวจ role | integration: Authorization & RLS |
| แยกหน่วยงาน | ทุก policy เทียบ `organization_id = app.current_org_id()` | integration: ข้ามหน่วยงาน |
| เปลี่ยนสิทธิ์ตนเอง | RPC ปฏิเสธ + trigger `guard_self_privilege` + ไม่มี grant INSERT | integration |
| ผู้ดูแลระบบเทคนิค | SYSTEM_ADMIN ไม่เห็นพิกัด/รายการลงเวลาของผู้อื่น และอนุมัติไม่ได้ | integration |
| การอนุมัติ | ห้ามอนุมัติของตนเอง (RPC + CHECK constraint), ผู้อนุมัติสำรอง | integration |
| ความถูกต้องของข้อมูล | attendance_events / approval_records / audit_logs แก้ไข/ลบไม่ได้ (trigger) | integration |
| ซ้ำ/พร้อมกัน | advisory lock ต่อผู้ใช้ + idempotency key + partial unique index | integration: 5 คำขอพร้อมกัน → 1 |
| Rate limit | 6 ครั้ง/นาที/ผู้ใช้ (ปรับได้) | integration |
| Input validation | ตรวจชนิด, ช่วงพิกัด, ความยาวข้อความ, enum, รูปแบบ key ที่ฝั่ง Server | integration |
| เวลา | ใช้เวลาเซิร์ฟเวอร์เสมอ, ติดธงเมื่อนาฬิกาเครื่องคลาดเคลื่อน | integration: ปรับเวลาเครื่อง |
| Session | Supabase JWT + ออกจากระบบเมื่อไม่ใช้งาน 30 นาที · แนะนำ JWT expiry 1 ชม. | — |
| MFA | TOTP (Supabase MFA) + ตัวเลือกบังคับ aal2 สำหรับ DIRECTOR/SYSTEM_ADMIN ที่ระดับฐานข้อมูล | integration: MFA |
| Secret | ไม่มี service role ใน Frontend/Repo · Edge Function อ่านจาก env · CI secret scan | CI step |
| CSP | meta CSP: script-src 'self', connect-src เฉพาะ Supabase ของโครงการ + Nominatim | e2e: CSP |
| ไม่มีสมัครเอง | ปิด Sign-up ใน Supabase + เชิญผ่าน Edge Function ที่ตรวจ SYSTEM_ADMIN | e2e: ไม่มีปุ่มสมัคร |
| Audit | ลงเวลา, คำขอ/อนุมัติ, role, profile, สำนักงาน, settings, ปฏิทิน, ส่งออกรายงาน, privacy ack | integration |

## Anti-Fraud (สัญญาณเพื่อตรวจสอบ ไม่ใช่หลักฐานการทุจริต)
- `SPEED_ANOMALY` — ความเร็วระหว่างสองจุดเกิน 200 กม./ชม. (ปรับได้) → รอพิจารณา
- `DEVICE_CLOCK_SKEW` — นาฬิกาเครื่องต่างจากเซิร์ฟเวอร์เกิน 120 วินาที
- `NEAR_*_EDGE` — วงคลาดเคลื่อนทับเส้นเขต
- พิกัดเก่า (> 120 วินาที ตามนาฬิกาเครื่องเดียวกัน) ถูกปฏิเสธ

**ข้อจำกัดที่ต้องรับทราบ:** ระบบ **ไม่สามารถป้องกัน Fake GPS / Mock Location ได้ทั้งหมด** (เบราว์เซอร์ไม่เปิดเผยสถานะ mock location) · ไม่ใช้ Device Fingerprinting · ไม่ใช้ IP Geolocation แทนพิกัด · ไม่เก็บภาพใบหน้า เลขบัตรประชาชน หรือข้อมูลชีวมิติ

## สิ่งที่ต้องทำก่อนใช้จริง (Production Hardening)
1. Supabase: ปิด "Allow new users to sign up", เปิด Email confirmations, ตั้ง Site URL/Redirect URLs ให้ตรงโดเมนจริง
2. ตั้ง JWT expiry ≤ 3600 วินาที และพิจารณาเปิด `require_mfa_for_privileged`
3. ตั้ง `ALLOWED_ORIGIN` ของ Edge Function ให้ตรงโดเมน GitHub Pages
4. ตรวจภูมิภาค (Region) ของ Supabase Project และสัญญาการประมวลผลข้อมูล
5. เปิด Point-in-Time Recovery/Backup ตามแผนของหน่วยงาน
6. ทดสอบเจาะระบบ (Penetration test) โดยผู้ทดสอบอิสระก่อนขยายผล

## การรายงานช่องโหว่
แจ้งผู้พัฒนา/ผู้ดูแลระบบของหน่วยงานโดยตรง ห้ามเปิดเผยต่อสาธารณะก่อนแก้ไข

## ผลประเมินระดับความรุนแรง (ภายใน)
ไม่พบข้อบกพร่องด้านสิทธิ์ระดับ Critical/High ที่ยังไม่ได้แก้ไข **จากการทดสอบอัตโนมัติในสภาพแวดล้อมจำลอง Supabase** — ยังไม่ได้ทดสอบบน Supabase Project จริง และยังไม่ผ่านการตรวจโดยผู้ทดสอบอิสระ

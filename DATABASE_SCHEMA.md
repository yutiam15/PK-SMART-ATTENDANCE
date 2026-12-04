# DATABASE_SCHEMA — PK Smart Attendance v1.0.0

Migration: `supabase/migrations/2026120300{0100..0500}_*.sql` (ทดสอบบน PostgreSQL 16.15 + PostGIS 3.4.2)

## ER Diagram
```mermaid
erDiagram
  organizations ||--o{ work_groups : has
  organizations ||--o{ profiles : employs
  organizations ||--|| system_settings : configures
  organizations ||--o{ office_locations : "offices (versioned)"
  organizations ||--o{ holidays : calendar
  profiles ||--o{ user_roles : granted
  work_groups ||--o{ profiles : groups
  profiles ||--o{ attendance_events : records
  profiles ||--o{ attendance_daily_summary : summarized
  profiles ||--o{ leave_records : leave
  profiles ||--o{ work_assignments : missions
  profiles ||--o{ correction_requests : requests
  correction_requests ||--o| attendance_events : "approved -> new CORRECTION event"
  attendance_events }o--|| office_locations : nearest_office
  attendance_events ||--o{ approval_records : decisions
  correction_requests ||--o{ approval_records : decisions
  profiles ||--o{ privacy_notice_acknowledgements : acknowledges
  organizations ||--o{ audit_logs : logs
  province_boundaries ||..o{ attendance_events : "boundary_version"
```

## ตาราง
| ตาราง | หน้าที่ | ข้อกำหนดสำคัญ |
|---|---|---|
| organizations | หน่วยงาน (แยก tenant) | code unique, is_demo |
| profiles | บุคลากร (id = auth.users.id) | unique(org, employee_code), status ACTIVE/SUSPENDED/DISABLED |
| user_roles | EMPLOYEE / HR_OFFICER / DIRECTOR / SYSTEM_ADMIN | unique(user, role), trigger ห้ามแก้ของตนเอง |
| work_groups | กลุ่มตรวจสอบ | unique(org, name) |
| office_locations | สำนักงาน + รัศมี + Polygon + วันที่มีผล + version | radius 10–5000, ต้อง confirmed ก่อนใช้, GiST index |
| province_boundaries | ขอบเขตจังหวัด (MultiPolygon + เส้นขอบ) | unique(code, version), active ได้ 1 ชุด, source/license |
| attendance_events | รายการลงเวลา (append-only) | ดูด้านล่าง |
| attendance_attempts | ความพยายามลงเวลา (rate limit/ตรวจสอบ) | ไม่มีสิทธิ์อ่านจาก client |
| attendance_daily_summary | สรุปรายวัน | PK(user, work_date) |
| work_assignments | ภารกิจ/คำสั่งไปราชการ | ห้ามอนุมัติของตนเอง |
| leave_records | การลา | HR บันทึกให้ผู้อื่นเท่านั้น |
| holidays | วันหยุดราชการ/พิเศษ | unique(org, date) |
| correction_requests | คำขอแก้ไข | 1 คำขอรอพิจารณา/วัน/ประเภท, original_data snapshot |
| approval_records | ผลอนุมัติ (append-only) | decided_by ≠ subject_user |
| system_settings | ค่าตั้งระบบ | CHECK ช่วงค่า |
| audit_logs | บันทึกตรวจสอบ (append-only) | trigger ห้าม UPDATE/DELETE |
| privacy_notice_acknowledgements | การรับทราบประกาศ | unique(user, version) |

### attendance_events
`id, reference_no (unique), organization_id, user_id, event_type, source (DEVICE_GPS|CORRECTION), server_timestamp, effective_time, position_timestamp, client_reported_time, clock_skew_s, work_date, latitude, longitude, accuracy_meters, location (geography Point), distance_from_office, nearest_office_id, location_status, work_type, work_detail, outside_reason, approval_ref, approval_status, attendance_flags[], boundary_version, office_config_version, idempotency_key, correction_request_id, location_purged_at, created_at`

Constraints: `unique(user_id, idempotency_key)` · partial unique `(user_id, work_date, event_type) where source='DEVICE_GPS'` · GPS required สำหรับ DEVICE_GPS · LEAVE ได้เฉพาะ CORRECTION · trigger immutable

## RPC (เรียกได้โดย authenticated)
| ฟังก์ชัน | ผู้ใช้ |
|---|---|
| record_attendance, get_my_status, acknowledge_privacy_notice | ทุกคน (ACTIVE) |
| submit_correction_request, cancel_correction_request | ทุกคน |
| decide_correction_request, decide_attendance_event, list_pending_approvals | DIRECTOR หรือผู้อนุมัติสำรอง (ห้ามของตนเอง) |
| get_dashboard | HR_OFFICER, DIRECTOR |
| get_report | HR/DIRECTOR ทุกประเภท · พนักงานเฉพาะ INDIVIDUAL ของตนเอง |
| get_event_location, get_map_layers, log_report_export | ตาม RLS |
| admin_save_office, retire_office, admin_update_settings, admin_set_role, admin_set_account_status | SYSTEM_ADMIN |
| confirm_office | SYSTEM_ADMIN หรือ DIRECTOR |
| admin_update_profile | SYSTEM_ADMIN หรือ HR |
| service_provision_profile, service_import_province_boundary, app.run_retention_purge | service_role เท่านั้น |

รหัสผลลัพธ์ของ `record_attendance`: RECORDED, REPLAYED, AUTH_REQUIRED, ACCOUNT_INACTIVE, INVALID_INPUT, INVALID_WORK_TYPE, RATE_LIMITED, PRIVACY_NOTICE_REQUIRED, LOCATION_UNAVAILABLE, ACCURACY_TOO_LOW, POSITION_STALE, ALREADY_CHECKED_IN, ALREADY_CHECKED_OUT, CHECK_IN_REQUIRED, WORK_TYPE_REQUIRED, WORK_DETAIL_REQUIRED, OUTSIDE_REASON_REQUIRED

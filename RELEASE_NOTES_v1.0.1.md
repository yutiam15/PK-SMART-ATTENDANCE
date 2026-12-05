## PK Smart Attendance v1.0.1 — Security Hardening + Production Readiness (ร่าง · ยังไม่เผยแพร่)

> ร่างนี้ **ยังไม่เผยแพร่และยังไม่สร้าง tag** · เผยแพร่ได้หลังเจ้าของโครงการส่งผลชุดที่ 1 และ 3 ผู้ตรวจยืนยัน และอนุมัติการเผยแพร่ แล้ว merge PR #1

- แก้ช่องโหว่ SEC-001–015 · แยกอำนาจผู้อำนวยการ/ผู้ดูแลระบบ (ทางเลือก B) · เตรียม MFA (ยังไม่บังคับ)
- ชุด SQL สำหรับเจ้าของโครงการ (สำรอง/ตรวจ/ติดตั้ง/ตรวจรับ/ผู้ดูแลระบบ/ย้อนกลับ/กู้ข้อมูล)
- ESLint + npm audit + สแกนคีย์ลับใน CI · Edge Function fail-closed + Workflow Deploy

ขั้นตอน: [OWNER_RUNBOOK.md](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/OWNER_RUNBOOK.md) · รายละเอียด: [CHANGELOG.md](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/CHANGELOG.md) · ผลทดสอบ: [TEST_REPORT.md](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/TEST_REPORT.md)

ข้อจำกัด: ยังไม่ทดสอบบน Supabase Production และอุปกรณ์จริง · ระบบ PWA ป้องกันแอปปลอมตำแหน่งได้ไม่ 100% · ยังไม่อนุมัตินำข้อมูลเจ้าหน้าที่จริงเข้า

---
### วิธีสร้าง Release (เจ้าของโครงการ · หลัง merge และอนุมัติแล้วเท่านั้น)
1. [Releases → Draft a new release](https://github.com/yutiam15/PK-SMART-ATTENDANCE/releases/new)
2. Choose a tag → พิมพ์ `v1.0.1` → **Create new tag** · Target = `main`
3. Title `v1.0.1` → คัดลอกเนื้อหาด้านบน (ตัดบรรทัด “ร่างนี้ยังไม่เผยแพร่”) → **Publish release**

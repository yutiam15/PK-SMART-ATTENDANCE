# DEPLOYMENT_GUIDE — ขั้นตอนนำขึ้นใช้งาน (ผู้พัฒนาดำเนินการเอง)

> เซสชันพัฒนานี้ **ไม่มีสิทธิ์/Credential ในการสร้าง Supabase Project และไม่ได้ Deploy** — ทำตามขั้นตอนด้านล่าง
> แนะนำให้สร้าง **2 Project แยกกัน**: `pksa-demo` (ข้อมูลสมมติ) และ `pksa-prod` (ข้อมูลจริง)

## ขั้นที่ 1 — Repository ✅ (ดำเนินการแล้ว 4 ธ.ค. 2569)
- Repository: `yutiam15/PK-SMART-ATTENDANCE` (**private**) — base path `/PK-SMART-ATTENDANCE/`
- ⚠️ GitHub Pages ของ Repository **private** ต้องใช้แผน GitHub Pro/Team/Enterprise — ถ้าใช้บัญชีฟรี ให้เลือก (ก) อัปเกรดแผน หรือ (ข) เปลี่ยนเป็น public (โค้ดไม่มีข้อมูลลับ ข้อมูลบุคลากรอยู่ใน Supabase) หรือ (ค) ใช้ Cloudflare Pages/Netlify ที่รองรับ private repo

## ขั้นที่ 2 — สร้าง Supabase Project
1. https://supabase.com → New project → ตั้งชื่อ, รหัสผ่านฐานข้อมูล (เก็บในที่ปลอดภัย), เลือก Region (แนะนำ Southeast Asia (Singapore) — ให้หน่วยงานพิจารณาตาม PDPA)
2. Database → Extensions: เปิด `postgis` (schema `extensions`) — migration จะสร้างให้ถ้ายังไม่มี

## ขั้นที่ 3 — นำเข้า SQL Migration
เลือกวิธีใดวิธีหนึ่ง
- **SQL Editor**: เปิดไฟล์ `supabase/migrations/*.sql` ทีละไฟล์ตามลำดับชื่อ แล้ว Run
- **Supabase CLI**:
  ```bash
  npx supabase login
  npx supabase link --project-ref <PROJECT_REF>
  npx supabase db push
  ```
⚠️ ห้ามรัน `supabase/local/*.sql` บน Project จริง (เป็นไฟล์จำลองสำหรับทดสอบในเครื่อง)

## ขั้นที่ 4 — นำเข้าขอบเขตจังหวัดสิงห์บุรี
SQL Editor → รันไฟล์ `supabase/seed/10_boundary_TH-17.sql` → ผลต้องเป็น `{"ok": true, "area_km2": 844.75}` (โดยประมาณ)
ถ้ามีข้อมูลทางการที่ดีกว่า: `node scripts/boundary-to-sql.mjs <file.geojson> TH-17 <version> > out.sql` แล้วรัน (ระบบเก็บได้หลาย version)

## ขั้นที่ 5 — ตั้งค่า Authentication
Authentication → Providers → Email: เปิด · **ปิด "Allow new users to sign up"** · เปิด Confirm email
Authentication → URL Configuration:
- Site URL: `https://<github-user>.github.io/PK-SMART-ATTENDANCE/`
- Redirect URLs: `https://<github-user>.github.io/PK-SMART-ATTENDANCE/**`
Authentication → Sessions: JWT expiry 3600 · Multi-Factor: เปิด TOTP
Authentication → Email Templates: แปลข้อความเชิญ/รีเซ็ตรหัสผ่านเป็นภาษาไทย (ไม่บังคับ)
**CORS**: Supabase REST/Auth อนุญาตทุก origin ด้วย anon key อยู่แล้ว (การป้องกันอยู่ที่ RLS) · Edge Function จำกัดด้วย `ALLOWED_ORIGIN`

## ขั้นที่ 6 — สร้างหน่วยงานและผู้ดูแลระบบคนแรก (Production)
1. Authentication → Users → **Add user** → อีเมลผู้ดูแลระบบ + รหัสผ่านชั่วคราว (Auto confirm) → คัดลอก User UID
2. SQL Editor (แก้ค่าในวงเล็บ):
```sql
insert into public.organizations(code, name_th, is_demo) values ('SAO-SGB', 'สำนักตรวจเงินแผ่นดินจังหวัดสิงห์บุรี', false) returning id;
insert into public.system_settings(organization_id) values ('<ORG_ID>');
insert into public.profiles(id, organization_id, employee_code, first_name, last_name, position, email)
values ('<ADMIN_UID>', '<ORG_ID>', '<รหัส>', '<ชื่อ>', '<นามสกุล>', '<ตำแหน่ง>', '<อีเมล>');
insert into public.user_roles(organization_id, user_id, role) values
  ('<ORG_ID>', '<ADMIN_UID>', 'SYSTEM_ADMIN'), ('<ORG_ID>', '<ADMIN_UID>', 'EMPLOYEE');
```
3. เข้าระบบด้วยบัญชีนี้ → เปลี่ยนรหัสผ่าน → เปิด MFA → ตั้งค่าสำนักงาน (พิกัดจริง) → ให้ผู้อำนวยการกด "ยืนยัน"
4. เชิญบุคลากรผ่านหน้า "ตั้งค่าระบบ" (ต้อง Deploy Edge Function ก่อน)

**Demo Project:** `SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DEMO_PASSWORD=... node scripts/create-demo-users.mjs` (รันในเครื่องผู้พัฒนาเท่านั้น) แล้วรัน `supabase/seed/00_demo_org.sql` · ถ้า Auth ไม่รับโดเมน `.invalid` ให้เปลี่ยนเป็นอีเมลทดสอบของหน่วยงานทั้งในสคริปต์และ seed

## ขั้นที่ 7 — Deploy Edge Function
```bash
npx supabase functions deploy admin-invite-user
npx supabase secrets set ALLOWED_ORIGIN=https://<github-user>.github.io
```

## ขั้นที่ 8 — GitHub Pages + Actions (Repository เปลี่ยนเป็น public และเปิด Pages แล้ว 4 ธ.ค. 2569)
1. Repository → Settings → Pages → Source: **GitHub Actions**
2. Settings → Secrets and variables → Actions → **Variables**: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (Project Settings → API → anon public), `VITE_APP_ENV` = `demo` หรือ `production`
3. Push ไปที่ `main` → Workflow "CI and Deploy" จะทดสอบ แล้วเผยแพร่ที่ `https://<github-user>.github.io/PK-SMART-ATTENDANCE/`
4. ตรวจ: เปิดเว็บ → Login → ลงเวลา → ดูเลขอ้างอิง → ตรวจตาราง `attendance_events` ใน Supabase

**ห้าม** ใส่ `service_role` key ใน Variables ของ Frontend หรือในไฟล์ใด ๆ ของ Repository

## ขั้นที่ 9 — Retention (เมื่อหน่วยงานอนุมัตินโยบายแล้ว)
```sql
update public.system_settings set retention_days = <วัน>, retention_policy_approved = true where organization_id = '<ORG_ID>';
-- ตั้งงานรายวันด้วย pg_cron (Database → Extensions → pg_cron)
select cron.schedule('pksa-retention', '30 19 * * *', $$select app.run_retention_purge()$$);
```

## ตรวจหลัง Deploy (Smoke test)
| ตรวจ | วิธี |
|---|---|
| Base path / PWA scope | เปิด `/PK-SMART-ATTENDANCE/manifest.webmanifest` และ `version.json` ได้ |
| Redirect reset password | กด "ลืมรหัสผ่าน" → ลิงก์ในอีเมลพากลับมาหน้า "ตั้งรหัสผ่านใหม่" |
| RLS | Login เป็นพนักงาน → เปิด `#/dashboard` ต้องขึ้นไม่มีสิทธิ์ |
| เวลา | ลงเวลาแล้วเวลาในใบรับตรงกับนาฬิกาไทย |

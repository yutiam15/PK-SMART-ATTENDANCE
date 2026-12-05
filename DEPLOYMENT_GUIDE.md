# DEPLOYMENT_GUIDE — ขั้นตอนนำขึ้นใช้งาน

> **ข้อมูลโครงการ** · Supabase Project `ldtzsacbkaoolyyvfyhw` · Production URL https://yutiam15.github.io/PK-SMART-ATTENDANCE/
> ลิงก์ลัด: [SQL Editor](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/sql/new) · [API Keys](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/settings/api-keys) · [Auth Users](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/auth/users) · [MFA](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/auth/mfa) · [Backups](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/database/backups/scheduled) · [GitHub Variables](https://github.com/yutiam15/PK-SMART-ATTENDANCE/settings/variables/actions) · [GitHub Actions](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions)

## อัปเกรด 1.0.0 → 1.0.1 (ฐานข้อมูล Production ที่มีอยู่แล้ว)
**คู่มือทีละขั้นสำหรับโทรศัพท์: [`OWNER_RUNBOOK.md`](OWNER_RUNBOOK.md)** · ไฟล์ทั้งหมดอยู่ใน [`supabase/ops/`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/tree/release/v1.0.1/supabase/ops) (สร้างอัตโนมัติด้วย `scripts/build-ops-sets.py` และ CI ตรวจว่าตรงกับ migration ทุกครั้ง)

| ลำดับ | ไฟล์ | ประเภท | ผลที่คาดหวัง | ถ้าไม่ตรง |
|---|---|---|---|---|
| 1 📤 | [`set1_backup_and_precheck.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set1_backup_and_precheck.sql) | สำรอง + ตรวจ (ไม่แตะข้อมูลเดิม) | แถว 00 `ไม่ตรง 0` · 07 = `MISSING=9 · UNCHANGED=19 · V1_0_0=22` · 08 ตรงกับ Repository · 04/09 ว่าง · 19 = `0 / 0 / 0` | หยุด ส่งผลให้ผู้ตรวจ |
| 2 | [`set2_apply_v1.0.1.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set2_apply_v1.0.1.sql) | ติดตั้ง (transaction เดียว · หยุดเองถ้าไม่มีสำเนาหรือติดตั้งแล้ว) | `ติดตั้งสำเร็จ — ทำชุดที่ 3 ต่อ` | Error = ไม่มีอะไรเปลี่ยน · ส่งข้อความให้ผู้ตรวจ |
| 3 📤 | [`set3_postcheck.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set3_postcheck.sql) | คำนวณสรุปใหม่ + ตรวจรับ | P01–P13 + P11b = `PASS` · P14–P17 = `INFO` | ROLLBACK_GUIDE.md |
| 4 | [`set4_bootstrap_system_admin_B.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set4_bootstrap_system_admin_B.sql) | ผู้ดูแลระบบแยกจาก DIR001 (ทางเลือก B) | ADM… = SYSTEM_ADMIN · DIR001 = DIRECTOR | ข้อความ `STOP:` บอกวิธีแก้ |
| 5 | Merge PR #1 (หลังผู้ตรวจอนุมัติ) | หน้าเว็บ 1.0.1 | `version.json` = 1.0.1 | ROLLBACK_GUIDE ส่วนที่ 2 |
| 6 | Edge Function `admin-invite-user` (ทันทีหลัง merge) | GitHub Actions → [Deploy Edge Function](https://github.com/yutiam15/PK-SMART-ATTENDANCE/actions/workflows/deploy-edge-function.yml) → Branch `main` → พิมพ์ `DEPLOY` | check + deploy เขียว · ไม่มี JWT → 401 · origin อื่น → 401/403 | OWNER_RUNBOOK ขั้น 7 |
| ฉุกเฉิน | [`set5_rollback_to_v1.0.0.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/set5_rollback_to_v1.0.0.sql) · [`restore_1_preview.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/restore_1_preview.sql) · [`restore_2_missing_rows.sql`](https://github.com/yutiam15/PK-SMART-ATTENDANCE/blob/release/v1.0.1/supabase/ops/restore_2_missing_rows.sql) | ย้อนกลับ / กู้แถวที่หาย | ดู ROLLBACK_GUIDE / DATABASE_BACKUP_GUIDE | — |

**ลำดับ:** ฐานข้อมูล (1–4) → หน้าเว็บ (5) → Edge Function (6) — GitHub แสดงปุ่ม Run workflow เฉพาะ workflow ที่อยู่ใน `main` จึง Deploy ผ่านโทรศัพท์ได้หลัง merge (ถ้าใช้คอมพิวเตอร์ Deploy ด้วย CLI ก่อน merge ได้) · ช่วงรอ ฐานข้อมูลยังตรวจสิทธิ์การสร้างบัญชีทุกคำขอ · ช่วงเปลี่ยนผ่าน หน้าเว็บ 1.0.0 ใช้กับฐานข้อมูล 1.0.1 ได้ (ทดสอบ `tests/integration/compat_v100_frontend.test.ts` 10/10) ยกเว้นผู้ดูแลระบบแก้ค่าเชิงนโยบายไม่ได้แล้ว (ตั้งใจ — SEC-012)
หลักฐาน: วงจร 1→2→3→4→5→2→3 + กู้ข้อมูล บนสำเนา v1.0.0 — `docs/test-evidence/v1.0.1/ops_sets_cycle.txt` (CI รันซ้ำทุกครั้ง)

### Edge Function — รายละเอียดการ Deploy
- Workflow: `.github/workflows/deploy-edge-function.yml` (กดรันเองเท่านั้น) ต้องมี Repository secret `SUPABASE_ACCESS_TOKEN` (สร้างที่ [Account → Access Tokens](https://supabase.com/dashboard/account/tokens))
- ขั้นตอนใน workflow: ทดสอบตรรกะ (vitest) + `deno check` → `supabase secrets set ALLOWED_ORIGIN=https://yutiam15.github.io` → `supabase functions deploy admin-invite-user` → Smoke test (ไม่มี JWT ต้องได้ 401, origin อื่นต้องได้ 401/403)
- ฟังก์ชันปฏิเสธทุกคำขอถ้าไม่ได้ตั้ง `ALLOWED_ORIGIN` (fail-closed) · `SUPABASE_URL`/`SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY` Supabase ใส่ให้อัตโนมัติฝั่งเซิร์ฟเวอร์ — ห้ามใส่ใน Repository
- ทางเลือกจากคอมพิวเตอร์: `npx supabase functions deploy admin-invite-user --project-ref ldtzsacbkaoolyyvfyhw`

### ตัวแปร GitHub Actions (รุ่น 1.0.1)
[Settings → Secrets and variables → Actions → Variables](https://github.com/yutiam15/PK-SMART-ATTENDANCE/settings/variables/actions)
| ชื่อ | ค่า | ที่มา |
|---|---|---|
| `VITE_SUPABASE_URL` | `https://ldtzsacbkaoolyyvfyhw.supabase.co` | — |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | ขึ้นต้น `sb_publishable_` | [API Keys](https://supabase.com/dashboard/project/ldtzsacbkaoolyyvfyhw/settings/api-keys) → Publishable key |
| `VITE_APP_ENV` | `production` | — |
`VITE_SUPABASE_ANON_KEY` (คีย์ anon แบบ JWT เดิม) ยังใช้ได้ถ้ายังไม่สร้าง publishable key · **ห้ามใส่ Secret key (`sb_secret_…`) หรือ service_role** — Workflow จะหยุด Build ทันทีถ้าพบ

---

## การติดตั้งครั้งแรก (อ้างอิงรุ่น 1.0.0)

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
3. เข้าระบบด้วยบัญชีนี้ → เปลี่ยนรหัสผ่าน → เปิด MFA → ตั้งค่าสำนักงาน (พิกัดจริง) → ให้ผู้อำนวยการกด "ยืนยันพิกัด" (รุ่น 1.0.1: เฉพาะ DIRECTOR)
4. เชิญบุคลากรผ่านหน้า "ตั้งค่าระบบ" (ต้อง Deploy Edge Function ก่อน)

**Demo Project:** `SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DEMO_PASSWORD=... node scripts/create-demo-users.mjs` (รันในเครื่องผู้พัฒนาเท่านั้น) แล้วรัน `supabase/seed/00_demo_org.sql` · ถ้า Auth ไม่รับโดเมน `.invalid` ให้เปลี่ยนเป็นอีเมลทดสอบของหน่วยงานทั้งในสคริปต์และ seed

## ขั้นที่ 7 — Deploy Edge Function
```bash
npx supabase functions deploy admin-invite-user
npx supabase secrets set ALLOWED_ORIGIN=https://<github-user>.github.io
```

## ขั้นที่ 8 — GitHub Pages + Actions (Repository เปลี่ยนเป็น public และเปิด Pages แล้ว 4 ธ.ค. 2569)
1. Repository → Settings → Pages → Source: **GitHub Actions**
2. Settings → Secrets and variables → Actions → **Variables**: ดูตาราง “ตัวแปร GitHub Actions (รุ่น 1.0.1)” ด้านบน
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

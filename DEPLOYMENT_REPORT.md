# DEPLOYMENT_REPORT — PK Smart Attendance v1.0.1

| รายการ | ค่า |
|---|---|
| วันที่ตรวจ | 5 ธันวาคม 2569 |
| Repository / Branch / PR | `yutiam15/PK-SMART-ATTENDANCE` · `release/v1.0.1` · [PR #1](https://github.com/yutiam15/PK-SMART-ATTENDANCE/pull/1) (open · mergeable · ยังไม่ Merge) |
| URL ระบบจริง | https://yutiam15.github.io/PK-SMART-ATTENDANCE/ (ไม่เปลี่ยน) |
| Supabase | `ldtzsacbkaoolyyvfyhw` |
| สถานะการเผยแพร่ | **ยังไม่ Deploy** · รอเงื่อนไขในหัวข้อ 5 และการอนุมัติของเจ้าของโครงการ |

## 1. สถานะจริงของระบบ ณ วันที่ตรวจ (ตรวจจากระบบจริง ไม่ได้อ้างจากรายงาน)

| ส่วน | สถานะ | หลักฐาน |
|---|---|---|
| หน้าเว็บ Production | 🟡 **ยังเป็น v1.0.0** (`build 8a8c5df`, Deploy 4 ธ.ค. 2569 18:45 UTC) · Build ไม่มีค่า Supabase จึงแสดง **โหมดสาธิต (DEMO)** และยังไม่เชื่อมฐานข้อมูลจริง | `go-live/live_prod_smoke_before_merge.txt` (S01–S03) |
| ฐานข้อมูล | 🟢 **v1.0.1 ติดตั้งแล้ว**: พบลายเซ็นฟังก์ชันเฉพาะของ v1.0.1 บนระบบจริง · anon ถูกปฏิเสธทุกตารางและทุก RPC | `go-live/prod_v101_signature_probe.txt`, `go-live/prod_anon_rpc_probe.txt` |
| Edge Function `admin-invite-user` | 🔴 **ยังไม่ Deploy** (HTTP 404) จึงยังเชิญหรือระงับบัญชีผ่านหน้าเว็บไม่ได้ | smoke E01 |
| Supabase Auth | 🟡 อีเมลอย่างเดียว · ปิดผู้ใช้นิรนาม · **ยังเปิดสมัครเอง** (ต้องปิด) | smoke A01–A03 |

## 2. GitHub Actions, Variables และ Secrets (ไม่เปิดเผยค่าลับ)

| รายการ | ผลตรวจ | วิธีตรวจ |
|---|---|---|
| `VITE_SUPABASE_URL` | ✅ `https://ldtzsacbkaoolyyvfyhw.supabase.co` | log ขั้น “ตรวจ GitHub Variables” ของงาน build บน PR (run 47486591270) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | ✅ รูปแบบ `sb_publishable_…` ยาว 46 ตัว (คีย์สาธารณะ ไม่ใช่ Secret) | `scripts/check-frontend-config.mjs` ปฏิเสธ `sb_secret_`/service_role |
| `VITE_APP_ENV` | ✅ `production` | log เดียวกัน |
| `VITE_SUPABASE_ANON_KEY` | ℹ️ มีตั้งไว้ (JWT แบบเดิม) · ระบบใช้ Publishable key ก่อน | log เดียวกัน |
| Secret `SUPABASE_ACCESS_TOKEN` | ❔ **ตรวจไม่ได้**: เครื่องมือของผู้พัฒนาไม่มีสิทธิ์อ่านรายการ Secrets · Workflow จะหยุดพร้อมข้อความชัดเจนถ้ายังไม่ตั้ง | `OWNER_FINAL_ACTIONS.md` ข้อ 6 |

**Workflow**
| ไฟล์ | หน้าที่ | ทริกเกอร์ |
|---|---|---|
| `ci-deploy.yml` | test (audit, lint, typecheck, unit, integration, ชุด SQL, วงจร 1→5, E2E, secret scan) · pg17-compat · build (ตรวจ Variables + สแกน dist) · deploy (GitHub Pages) · **smoke (เพิ่มใหม่)** | PR = ตรวจอย่างเดียว · push `main` = Build + Deploy + smoke |
| `deploy-edge-function.yml` | ทดสอบตรรกะ + `deno check` → `supabase secrets set ALLOWED_ORIGIN, ALLOWED_REDIRECT_PREFIX` → deploy → smoke 401/403 | กดเองเท่านั้น และต้องพิมพ์ `DEPLOY` |
| `backup-tool.yml` | ทดสอบเครื่องมือสำรองบน Supabase PG 17.12 (Linux) และ Windows · สแกน Microsoft Defender | PR/push ที่แก้ `tools/backup` |

## 3. ผลทดสอบ Build และ Deploy ในสภาพแวดล้อมทดสอบ

| การทดสอบ | ผล | หลักฐาน |
|---|---|---|
| Build v1.0.1 ด้วยค่า Production จริง (Vite) | ✅ `version.json = 1.0.1` · secret scan ไม่พบคีย์ลับ · มี CSP | สร้างในเซสชัน + CI build ทุก PR |
| เปิด Build นี้กับ Supabase จริง (4 ขนาดจอ: Android Pixel 7, iPhone 14, iPad mini, โน้ตบุ๊ก 1366) | ✅ ทั้ง 4 ขนาดแสดงหน้าเข้าสู่ระบบ ไม่มี DEMO ไม่เลื่อนแนวนอน และ Service Worker ลงทะเบียน · กรอกบัญชีที่ไม่มีจริงแล้ว Supabase ตอบ “อีเมลหรือรหัสผ่านไม่ถูกต้อง” · ไม่มี JavaScript error | `go-live/prod_build_smoke.json`, `go-live/login-*.png` |
| **อัปเกรดจากเว็บจริง v1.0.0 → v1.0.1 → ออฟไลน์ → Rollback** (โปรไฟล์เบราว์เซอร์ต่อเนื่อง, จำลอง cache ของ GitHub Pages `max-age=600`) | ✅ หลังแก้ GL-02: ได้ v1.0.1 ทันทีเมื่อเปิดแอป · ออฟไลน์ก็ไม่กลับไปหน้า DEMO · Rollback กลับ v1.0.0 ได้ · **ก่อนแก้ FAIL** (ออฟไลน์เปิด DEMO) | `go-live/pwa_upgrade_v100_to_v101.txt`, `scripts/pwa-upgrade-test.mjs` |
| Rollback ฐานข้อมูล (ชุด 5) และติดตั้งซ้ำ บนสำเนา v1.0.0 | ✅ ทดสอบใน CI ทุกครั้ง (`ops-cycle-test.sh`) | งาน `test` |
| Deploy GitHub Pages จริง / Deploy Edge Function จริง | ⛔ **ไม่ได้ทดสอบ**: ต้อง Merge เข้า `main` ของระบบจริง ซึ่งห้ามทำก่อนอนุมัติ · GitHub Pages ของ repository ส่วนตัวต้องใช้แผนเสียเงิน จึงไม่มี “Pages ทดสอบ” แยก | — ใช้ smoke job ตรวจหลัง Deploy แทน |

## 4. ขั้นตอน Deploy และ Rollback (สำหรับวันเผยแพร่)
1. **Deploy หน้าเว็บ**
   - เจ้าของโครงการกด Merge PR #1
   - `ci-deploy.yml` จะรัน test → build → deploy → smoke
   - smoke ตรวจระบบจริงแบบอ่านอย่างเดียว: เวอร์ชัน 1.0.1, เชื่อม Supabase จริง, ไม่มี DEMO, ไม่มีคีย์ลับ, anon ถูกปฏิเสธ และ Auth ปิดการสมัคร
2. **Deploy Edge Function**
   - กดรันเองใน Actions → Deploy Edge Function โดยพิมพ์ `DEPLOY`
   - workflow ตั้งค่า `ALLOWED_ORIGIN` และ `ALLOWED_REDIRECT_PREFIX` ให้อัตโนมัติ
3. **Rollback หน้าเว็บ**
   - เปิด PR ที่ Merge แล้ว → **Revert** → Merge
   - ระบบจะ Build ใหม่จากโค้ด v1.0.0 (ดู `ROLLBACK_GUIDE.md`)
   - ผลทดสอบ: ผู้ใช้ได้หน้าเดิมกลับ (ข้อ 3 แถวอัปเกรด/Rollback)
4. **Rollback ฐานข้อมูล**
   - ทำเฉพาะเมื่อผู้ตรวจแนะนำ ด้วยชุด 5
   - **ห้ามทำเอง**

## 5. เงื่อนไขก่อน Merge/Deploy (Go / No-Go)

| # | เงื่อนไข | สถานะ |
|---|---|---|
| D1 | CI ของ PR #1 ผ่านทุกงาน | ✅ ผ่าน (ดูเลข run ล่าสุดใน `FINAL_ACCEPTANCE_REPORT.md`) |
| D2 | ไม่มี Merge conflict | ✅ `mergeable_state = clean` |
| D3 | Variables ครบและถูกชนิด | ✅ |
| D4 | สำรองข้อมูลภายนอกสำเร็จ และตรวจไฟล์สมบูรณ์ (B2–B4) | 🔴 **BLOCKED**: ยังไม่มีหลักฐานจากเครื่องเจ้าของโครงการ |
| D5 | ปิดการสมัครสมาชิกเอง | 🔴 รอเจ้าของโครงการ |
| D6 | ตั้ง SMTP | 🔴 รอเจ้าของโครงการ (ไม่บล็อกการ Deploy หน้าเว็บ แต่บล็อกการเชิญบุคลากร) |
| D7 | SQL ตรวจความพร้อม G01–G03, G05–G07, G10–G12 = PASS | 🟡 รอผลจากเจ้าของโครงการ |
| D8 | `SUPABASE_ACCESS_TOKEN` | 🟡 รอเจ้าของโครงการ (บล็อกเฉพาะ Edge Function) |
| D9 | การอนุมัติเผยแพร่ของเจ้าของโครงการ | 🔴 ยังไม่ได้รับ |

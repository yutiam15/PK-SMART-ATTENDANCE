# หลักฐานทดสอบผ่าน URL จริง — Sandbox คำสั่ง 040/2569 (16 ธ.ค. 2569)

URL: https://yutiam15.github.io/pksa-040-sandbox/ · build `b161a15` · repo `yutiam15/pksa-040-sandbox` @ `c689db5`
ทดสอบด้วย Playwright (Chromium) โปรไฟล์มือถือ + UA Samsung S25 Ultra — **ผลจำลองบนเครื่องคลาวด์ ไม่ใช่ผลบนโทรศัพท์จริง**

| ไฟล์ | เนื้อหา |
|---|---|
| `live_files.txt` | SHA-256 ไฟล์ที่เผยแพร่จริงตรงกับไฟล์ที่ผ่าน `sandbox-audit.sh` 17/17 · install.html = 404 · ระบบจริงยัง `eaf7b86` |
| `live_smoke.txt` | ขั้นตอนหลัก 10/10 ผ่าน · คำขอเครือข่ายไปเฉพาะ `yutiam15.github.io` |
| `live_isolation.json` | ใส่ข้อมูล **จำลอง** ของระบบจริงในเบราว์เซอร์ทดสอบชั่วคราว แล้วเปิด Sandbox → cache / กุญแจเครื่อง / session ของระบบจริงไม่ถูกแตะ |
| `sbx-evidence.json` | ไฟล์ส่งออกจาก Sandbox (ไม่มีพิกัด ไม่มีข้อความเหตุผล) |
| `live-form.png`, `live-submitted.png` | ภาพหน้าจอจาก URL จริง |

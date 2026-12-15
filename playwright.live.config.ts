// E2E ผ่านหน้าเว็บกับ "Supabase โครงการทดสอบ" จริง (ไม่ใช้ mock) · ใช้โดย .github/workflows/ot-testproject.yml เท่านั้น
// ต้องมี VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY ของโครงการทดสอบ และ DEMO_PASSWORD (สุ่มใน CI) — ไม่มีค่าเริ่มต้นใด ๆ
import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';

const exe = process.env.PW_CHROMIUM_PATH ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const BASE = '/PK-SMART-ATTENDANCE/';
for (const k of ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'DEMO_PASSWORD'])
  if (!process.env[k]) throw new Error(`ต้องกำหนด ${k} (ใช้กับโครงการทดสอบเท่านั้น)`);
if (process.env.VITE_SUPABASE_URL!.includes('ldtzsacbkaoolyyvfyhw')) throw new Error('STOP: URL เป็นของ Production');

export default defineConfig({
  testDir: 'tests/e2e-live',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'evidence/e2e-live-results.json' }]],   // ไฟล์นี้ไม่อัปโหลด — ใช้ e2e-summary.mjs สรุปแทน
  use: {
    baseURL: `http://localhost:4173${BASE}`,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: exe ? { executablePath: exe } : {},
  },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'], launchOptions: exe ? { executablePath: exe } : {} } }],
  webServer: {
    command: `npx vite build && npx vite preview --port 4173 --strictPort`,
    url: `http://localhost:4173${BASE}`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: { VITE_APP_ENV: 'demo', VITE_BASE_PATH: BASE },
  },
});

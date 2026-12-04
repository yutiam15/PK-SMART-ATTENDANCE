import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';

// ในเครื่อง CI ใช้ browser ของ Playwright ตามปกติ · ใน cloud sandbox ใช้ chromium ที่ติดตั้งไว้
const exe = process.env.PW_CHROMIUM_PATH ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const BASE = '/PK-SMART-ATTENDANCE/';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  fullyParallel: false,
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-results.json' }]],
  use: {
    baseURL: `http://localhost:4173${BASE}`,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    launchOptions: exe ? { executablePath: exe } : {},
  },
  projects: [
    { name: 'mobile-android', use: { ...devices['Pixel 7'], launchOptions: exe ? { executablePath: exe } : {} } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], launchOptions: exe ? { executablePath: exe } : {} } },
  ],
  webServer: {
    command: `npx vite build --mode e2e && npx vite preview --port 4173 --strictPort`,
    url: `http://localhost:4173${BASE}`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: { VITE_SUPABASE_URL: 'https://e2e-mock.supabase.co', VITE_SUPABASE_ANON_KEY: 'e2e-public-anon-key', VITE_APP_ENV: 'demo', VITE_BASE_PATH: BASE },
  },
});

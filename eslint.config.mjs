// ESLint (flat config) — เครื่องมือติดตั้งแยกใน tools/lint เพราะ typescript-eslint ยังไม่รองรับ TypeScript 7 ที่ใช้ build
// ติดตั้ง: npm run lint:install · ตรวจ: npm run lint
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const req = createRequire(new URL('./tools/lint/package.json', import.meta.url));
const load = async (name) => { const m = await import(pathToFileURL(req.resolve(name)).href); return m.default ?? m; };
const js = await load('@eslint/js');
const tseslint = await load('typescript-eslint');
const reactHooks = await load('eslint-plugin-react-hooks');
const globals = await load('globals');

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'tools/**', 'test-results/**', 'playwright-report/**', 'coverage/**', 'public/sw.js'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // ผล RPC เป็น JSON ที่ Backend ตรวจแล้ว — อนุญาต any แบบเตือน (ทยอยกำหนด type)
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    files: ['src/sw/**/*.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['tests/**/*.ts', 'scripts/**/*.{js,mjs}', '*.config.{ts,mjs}'],
    languageOptions: { globals: globals.node },
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    files: ['supabase/functions/**/*.ts'],
    languageOptions: { globals: { Deno: 'readonly', ...globals.browser } },
  },
  {
    rules: {
      // ความปลอดภัย: ห้ามรันโค้ดจากข้อความ
      'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
);

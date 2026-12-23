import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/** ฝัง CSP (เฉพาะ build), สร้าง version.json และใส่เลขเวอร์ชันใน sw.js */
function pksaBuild(supabaseUrl: string, buildId: string, env = ''): Plugin {
  let origin = 'https://*.supabase.co';
  try { if (supabaseUrl) origin = new URL(supabaseUrl).origin; } catch { /* keep default */ }
  const ws = origin.replace(/^http/, 'ws');
  const csp = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://tile.openstreetmap.org https://*.tile.openstreetmap.org", "font-src 'self'",
    (env === 'vipdemo' ? `connect-src 'self' ${origin}` : `connect-src 'self' ${origin} ${ws} https://nominatim.openstreetmap.org`), "manifest-src 'self'", "worker-src 'self'",
    "base-uri 'self'", "form-action 'self'", "object-src 'none'",
  ].join('; ');
  return {
    name: 'pksa-build',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: pkg.version, build: buildId }) });
      const sw = readFileSync(new URL('./src/sw/sw.js', import.meta.url), 'utf8')
        .replaceAll('__PKSA_VERSION__', `${pkg.version}+${buildId}`);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const buildId = env.GITHUB_SHA?.slice(0, 7) || new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  return {
    base: env.VITE_BASE_PATH || '/PK-SMART-ATTENDANCE/',
    plugins: [react(), pksaBuild(env.VITE_SUPABASE_URL ?? '', buildId, env.VITE_APP_ENV ?? '')],
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_ID__: JSON.stringify(buildId),
    },
    build: { sourcemap: false, target: 'es2020', chunkSizeWarningLimit: 1200 },
    server: { port: 5173 },
    preview: { port: 4173 },
  };
});

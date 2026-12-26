#!/usr/bin/env node
/**
 * Writes public/version.json and prepares Capacitor/PWA offline assets in dist/
 * after Next.js builds so `npx cap sync android` and CI artifact verification
 * always have complete branding, manifest, service worker, offline fallback,
 * and version metadata.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(FRONTEND, 'public');
const DIST_DIR = path.join(FRONTEND, 'dist');

function gitSha() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: FRONTEND, encoding: 'utf8' }).trim();
  } catch {
    return 'local';
  }
}

const version = {
  app: 'PHANTOMS',
  runtime: 'nextjs',
  commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || gitSha(),
  builtAt: new Date().toISOString(),
};

fs.mkdirSync(PUBLIC_DIR, { recursive: true });
fs.writeFileSync(path.join(PUBLIC_DIR, 'version.json'), JSON.stringify(version, null, 2) + '\n', 'utf8');

fs.mkdirSync(DIST_DIR, { recursive: true });
for (const entry of ['manifest.json', 'sw.js', 'offline.html', 'version.json', 'branding']) {
  const src = path.join(PUBLIC_DIR, entry);
  const dst = path.join(DIST_DIR, entry);
  if (fs.existsSync(src)) {
    fs.cpSync(src, dst, { recursive: true, force: true });
  }
}

// Offline Capacitor bootstrap shell for dist/index.html (live Capacitor WebView loads server.url)
const offlineShell = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>PHANTOMS — نظام إدارة الفريق</title>
  <link rel="manifest" href="/manifest.json" />
  <link rel="icon" href="/branding/phantoms-mark.png" />
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0c;color:#f4f4f6;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px}
    .card{max-width:420px;padding:32px;border-radius:20px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1)}
    img{width:56px;height:56px;border-radius:14px;margin-bottom:16px}
    h1{margin:0 0 8px;font-size:20px}
    p{margin:0 0 20px;color:#a1a1aa;font-size:14px;line-height:1.6}
    a{display:inline-block;padding:10px 20px;border-radius:12px;background:#7c5cff;color:#fff;text-decoration:none;font-weight:700}
  </style>
</head>
<body>
  <main class="card">
    <img src="/branding/phantoms-mark.png" alt="PHANTOMS" />
    <h1>PHANTOMS</h1>
    <p>تعذر الاتصال بالخادم حالياً. تأكد من اتصالك بالإنترنت ثم أعد المحاولة.<br/>Unable to reach PHANTOMS right now. Check your connection and retry.</p>
    <a href="https://dashboard.phantoms.theseif.com/">إعادة المحاولة / Retry</a>
  </main>
</body>
</html>
`;

fs.writeFileSync(path.join(DIST_DIR, 'index.html'), offlineShell, 'utf8');
console.log(`[prepare-pwa-capacitor] Synced PWA/Capacitor assets (commit ${version.commit})`);

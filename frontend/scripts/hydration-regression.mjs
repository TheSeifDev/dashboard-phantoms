import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';

const RESTRICTED_MEMBER_COLUMNS = new Set(['*', 'session_token', 'push_subscription']);

function createMockSupabase() {
  return http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const auth = req.headers.authorization || '';
    const authed = auth === 'Bearer test_valid_jwt';

    if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
      res.writeHead(authed ? 200 : 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(authed ? { id: 'u-admin', email: 'admin@phantoms.test' } : { message: 'Unauthorized' }));
    }

    if (url.pathname === '/rest/v1/members') {
      const select = (url.searchParams.get('select') || '').split(',').map((c) => c.trim());
      if (select.some((col) => RESTRICTED_MEMBER_COLUMNS.has(col))) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ code: '42501', message: 'permission denied for table members' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify([
          {
            id: 1,
            full_name: 'Seif Admin',
            email: 'admin@phantoms.test',
            phone: null,
            residence: 'Cairo',
            device: 'Laptop',
            work_status: 'active',
            work_conditions: null,
            can_go_alexandria: true,
            meeting_attendance: 10,
            completion_rank: 1,
            team_notes: null,
            bonus_infinite: false,
            custom_fields: { github: 'TheSeifDev' },
            gender: 'male',
            bio: null,
            specialization: 'Frontend',
            academic_number: null,
            academic_group: null,
            university_email: null,
            linkedin_url: null,
            portfolio_url: null,
            created_at: '2026-01-10T10:00:00.000Z',
          },
        ]),
      );
    }

    if (url.pathname === '/rest/v1/tasks') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify([
          {
            id: 101,
            title: 'Ship Next.js hydration fix',
            description: 'Verify zero React #418/#441 errors',
            status: 'active',
            deadline: '2026-12-30T12:00:00.000Z',
            created_at: '2026-12-20T09:00:00.000Z',
            tracking: { '1': { status: 'approved', updated_at: '2026-12-25T14:00:00.000Z' } },
          },
        ]),
      );
    }

    if (url.pathname === '/rest/v1/rpc/get_member_password_access') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ active: true, must_change_password: false }));
    }

    if (url.pathname === '/rest/v1/rpc/get_admin_access') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          role: 'owner',
          permissions: { owner: true, tasks: true, members: true, ranking: true, ai_assistant: true },
          teams: [],
        }),
      );
    }

    if (url.pathname === '/rest/v1/rpc/get_task_contributions') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          timezone: 'Africa/Cairo',
          tracking_started_at: '2026-01-01T00:00:00.000Z',
          today: '2026-12-26',
          year: 2026,
          history_complete_since: '2026-01-01T00:00:00.000Z',
          days: [{ date: '2026-12-25', count: 2 }],
          total_approvals: 2,
        }),
      );
    }

    if (url.pathname.startsWith('/rest/v1/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify([]));
    }

    res.writeHead(404);
    res.end();
  });
}

async function waitForServer(url) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const mode = process.argv.includes('--dev') ? 'dev' : 'start';
const port = mode === 'dev' ? 3212 : 3211;
const mockSupa = createMockSupabase();
await new Promise((resolve) => mockSupa.listen(0, '127.0.0.1', resolve));
const mockPort = mockSupa.address().port;

const nextProc = spawn('npx', ['next', mode, '-H', '127.0.0.1', '-p', String(port)], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env,
    NODE_ENV: mode === 'dev' ? 'development' : 'production',
    PHANTOMS_APP_ORIGIN: `http://127.0.0.1:${port}`,
    SUPABASE_URL: `http://127.0.0.1:${mockPort}`,
    SUPABASE_ANON_KEY: 'mock-anon-key',
  },
  stdio: 'pipe',
});

let browser;
try {
  await waitForServer(`http://127.0.0.1:${port}/api/version`);
  const executablePath = fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
  browser = await chromium.launch({ headless: true, executablePath });

  const testCases = [
    { name: 'desktop-dark-en', viewport: { width: 1440, height: 900 }, theme: 'dark', locale: 'en', view: '3d' },
    { name: 'mobile-light-ar', viewport: { width: 390, height: 844 }, theme: 'light', locale: 'ar', view: 'hex' },
  ];

  const routes = [
    '/login',
    '/admin/dashboard',
    '/admin/members',
    '/admin/tasks',
    '/admin/meetings',
    '/admin/ledger',
    '/admin/performance',
    '/account/settings',
    '/member',
  ];

  for (const tc of testCases) {
    // 1) Unauthenticated /login pass: verify legacy PHANTOMS login card, Show/Hide Password toggle, invalid credentials, and RTL
    {
      const anonCtx = await browser.newContext({ viewport: tc.viewport });
      await anonCtx.addInitScript(
        ({ theme, locale }) => {
          localStorage.setItem('tms_theme', theme);
          localStorage.setItem('phantoms_locale', locale);
        },
        { theme: tc.theme, locale: tc.locale },
      );
      const loginPage = await anonCtx.newPage();
      const loginErrors = [];
      loginPage.on('pageerror', (err) => loginErrors.push(`pageerror: ${err.message}`));
      loginPage.on('console', (msg) => {
        if (msg.type() === 'error') loginErrors.push(`console.error: ${msg.text()}`);
      });
      const loginRes = await loginPage.goto(`http://127.0.0.1:${port}/login`, {
        waitUntil: mode === 'dev' ? 'load' : 'networkidle',
        timeout: 60_000,
      });
      assert.ok(loginRes && loginRes.status() === 200, `[${tc.name}] /login returned HTTP ${loginRes?.status()}`);
      const pwInput = loginPage.locator('#member-password');
      const toggleBtn = loginPage.locator('[data-testid="login-password-toggle"]');
      await pwInput.waitFor({ timeout: 10_000 });
      await toggleBtn.waitFor({ timeout: 10_000 });
      assert.equal(await pwInput.getAttribute('type'), 'password');
      assert.equal(await toggleBtn.getAttribute('aria-pressed'), 'false');
      await toggleBtn.click();
      await loginPage.waitForFunction(
        () => document.querySelector('#member-password')?.getAttribute('type') === 'text',
        null,
        { timeout: 5_000 },
      );
      assert.equal(await pwInput.getAttribute('type'), 'text');
      assert.equal(await toggleBtn.getAttribute('aria-pressed'), 'true');
      await toggleBtn.click();
      await loginPage.waitForFunction(
        () => document.querySelector('#member-password')?.getAttribute('type') === 'password',
        null,
        { timeout: 5_000 },
      );
      assert.equal(await pwInput.getAttribute('type'), 'password');
      if (tc.locale === 'ar') {
        assert.equal(await loginPage.locator('.auth-shell').getAttribute('dir'), 'rtl');
      }
      // Test invalid credentials safe error state
      await loginPage.locator('#member-email').fill('invalid@phantoms.test');
      await pwInput.fill('wrong-password-check');
      await loginPage.locator('button[type="submit"]').click();
      await loginPage.locator('[data-testid="login-error"]').waitFor({ timeout: 10_000 });
      const hydrationOrRsc = loginErrors.filter((e) =>
        /(#418|#441|hydration|server components|did not match|something went wrong)/i.test(e),
      );
      assert.deepEqual(hydrationOrRsc, [], `[${tc.name}] /login hydration errors: ${hydrationOrRsc.join(' | ')}`);
      console.log(`PASS [${mode}] [${tc.name}] /login (unauthenticated: eye-toggle, invalid-error, RTL/mobile OK)`);
      await anonCtx.close();
    }

    const context = await browser.newContext({ viewport: tc.viewport });
    await context.addCookies([
      {
        name: 'phantoms_access',
        value: 'test_valid_jwt',
        domain: '127.0.0.1',
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
    await context.addInitScript(
      ({ theme, locale, view }) => {
        localStorage.setItem('tms_theme', theme);
        localStorage.setItem('phantoms_locale', locale);
        localStorage.setItem('phantoms_contrib_view', view);
      },
      { theme: tc.theme, locale: tc.locale, view: tc.view },
    );

    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    for (const route of routes) {
      errors.length = 0;
      const res = await page.goto(`http://127.0.0.1:${port}${route}`, {
        waitUntil: 'load',
        timeout: 60_000,
      });
      await page.waitForTimeout(400);
      assert.ok(res && res.status() < 400, `[${tc.name}] ${route} returned HTTP ${res?.status()}`);
      const bodyText = await page.locator('body').innerText();
      assert.equal(
        bodyText.includes('Something went wrong'),
        false,
        `[${tc.name}] ${route} rendered error boundary. Errors: ${errors.join(' | ')}`,
      );
      if (route === '/admin/dashboard') {
        await page.locator('[data-testid="dashboard-ready"]').waitFor({ timeout: 10_000 });
      }
      if (route === '/admin/members') {
        await page.locator('[data-testid="team-directory"]').waitFor({ timeout: 10_000 });
      }
      if (route === '/account/settings') {
        await page.locator('[data-testid="account-settings-page"]').waitFor({ timeout: 10_000 });
      }
      if (route === '/admin/meetings') {
        await page.locator('[data-testid="meetings-qr-attendance"]').waitFor({ timeout: 10_000 });
      }
      if (route === '/admin/ledger') {
        await page.locator('[data-testid="finance-ledger-dashboard"]').waitFor({ timeout: 10_000 });
      }
      if (route === '/admin/tasks' && tc.name === 'desktop-dark-en') {
        // Verify redesigned sidebar search & Cmd+K modal
        await page.keyboard.press('Control+k');
        const cmdInput = page.locator('.ph-cmd-input');
        await cmdInput.waitFor({ timeout: 5_000 });
        await cmdInput.fill('Ledger');
        await page.keyboard.press('Escape');
      }
      const hydrationOrRscErrors = errors.filter((e) =>
        /(#418|#441|hydration|server components|did not match|something went wrong)/i.test(e),
      );
      assert.deepEqual(
        hydrationOrRscErrors,
        [],
        `[${tc.name}] ${route} had hydration/RSC errors: ${hydrationOrRscErrors.join(' | ')}`,
      );
      console.log(`PASS [${mode}] [${tc.name}] ${route} (HTTP ${res.status()}, 0 hydration/RSC errors)`);
    }
    await context.close();
  }

  console.log(`ALL HYDRATION & RSC REGRESSION CHECKS PASSED (${mode} mode)`);
} finally {
  if (browser) await browser.close();
  nextProc.kill('SIGTERM');
  mockSupa.closeAllConnections?.();
  mockSupa.close();
}
process.exit(0);

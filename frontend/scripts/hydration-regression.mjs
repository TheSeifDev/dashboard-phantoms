import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';

const RESTRICTED_MEMBER_COLUMNS = new Set(['*', 'session_token', 'push_subscription']);

// Exact live column contracts from PHANTOMS Supabase (`wxwoaputugxwysuhcebv`)
const LIVE_TABLE_COLUMNS = {
  members: new Set([
    'id', 'created_at', 'email', 'full_name', 'completion_rank', 'team_notes', 'residence',
    'work_conditions', 'bio', 'phone', 'device', 'gender', 'meeting_attendance', 'work_status',
    'can_go_alexandria', 'bonus_infinite', 'custom_fields', 'academic_number', 'academic_group',
    'specialization', 'linkedin_url', 'portfolio_url', 'university_email',
  ]),
  tasks: new Set([
    'id', 'created_at', 'title', 'description', 'has_deadline', 'deadline_date',
    'assigned_to', 'tracking', 'bonus_points', 'team_id',
  ]),
  notes: new Set([
    'id', 'created_at', 'text', 'author', 'author_role', 'date',
    'target_member_id', 'target_name', 'source_task_id', 'source_member_id', 'team_id',
  ]),
  teams: new Set([
    'id', 'slug', 'name', 'is_active', 'created_at', 'created_by', 'updated_at',
  ]),
  team_memberships: new Set([
    'team_id', 'member_id', 'status', 'created_at', 'created_by',
    'approved_at', 'approved_by', 'updated_at',
  ]),
  announcements: new Set([
    'id', 'created_at', 'team_id', 'title', 'content', 'target_audience',
    'priority', 'send_push', 'send_whatsapp', 'whatsapp_sent_at',
    'whatsapp_sent_count', 'whatsapp_errors', 'expires_at', 'is_active',
    'created_by', 'read_receipts',
  ]),
};

const KNOWN_RPCS = new Set([
  'get_member_password_access',
  'get_admin_access',
  'has_admin_permission',
  'get_task_contributions',
  'work_task_list',
  'work_my_notifications',
  'product_member_snapshot',
  'admin_list_member_deletion_requests',
  'admin_list_meetings',
  'member_meetings',
  'admin_ledger_overview',
  'member_ledger',
  'owner_list_teams',
  'owner_list_team_members',
  'team_list_roster',
  'team_list_custom_fields',
  'team_list_ranking',
  'team_list_evaluations',
  'team_list_notes',
]);

const TEAM_UUID = '11111111-2222-4333-8444-555555555555';

const ROLE_TOKENS = {
  admin: {
    token: 'test_admin_jwt',
    email: 'admin@phantoms.test',
    memberId: 1,
    access: {
      role: 'owner',
      permissions: { owner: true, tasks: true, members: true, ranking: true, ai_assistant: true, notes: true },
      teams: [{ team_id: TEAM_UUID, name: 'Web Core', slug: 'web-core', role: 'head', is_active: true }],
    },
  },
  head: {
    token: 'test_head_jwt',
    email: 'head@phantoms.test',
    memberId: 2,
    access: {
      role: 'team_head',
      permissions: { tasks: true, members: true, ranking: true },
      teams: [
        {
          team_id: TEAM_UUID,
          name: 'Web Core',
          slug: 'web-core',
          role: 'head',
          is_active: true,
          permissions: { dashboard: true, tasks: true, members: true, ranking: true, notes: true },
        },
      ],
    },
  },
  monitor: {
    token: 'test_monitor_jwt',
    email: 'monitor@phantoms.test',
    memberId: 3,
    access: {
      role: 'monitor',
      permissions: { tasks: true, members: true },
      teams: [
        {
          team_id: TEAM_UUID,
          name: 'Web Core',
          slug: 'web-core',
          role: 'monitor',
          is_active: true,
          permissions: { dashboard: true, tasks: true, members: true },
        },
      ],
    },
  },
  member: {
    token: 'test_member_jwt',
    email: 'member@phantoms.test',
    memberId: 4,
    access: {
      role: null,
      permissions: {},
      teams: [],
    },
  },
};

function resolveRole(authHeader) {
  for (const cfg of Object.values(ROLE_TOKENS)) {
    if (authHeader === `Bearer ${cfg.token}`) return cfg;
  }
  return null;
}

function validateSelect(table, selectParam, res) {
  const cols = (selectParam || '').split(',').map((c) => c.trim()).filter(Boolean);
  if (table === 'members' && cols.some((c) => RESTRICTED_MEMBER_COLUMNS.has(c))) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: '42501', message: 'permission denied for table members' }));
    return false;
  }
  const allowed = LIVE_TABLE_COLUMNS[table];
  if (allowed) {
    const unknown = cols.filter((c) => !allowed.has(c));
    if (unknown.length > 0) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: '42703', message: `column ${table}.${unknown[0]} does not exist` }));
      return false;
    }
  }
  return true;
}

function createMockSupabase(schemaViolations) {
  return http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const roleCfg = resolveRole(req.headers.authorization || '');

    if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
      res.writeHead(roleCfg ? 200 : 401, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify(roleCfg ? { id: `u-${roleCfg.memberId}`, email: roleCfg.email } : { message: 'Unauthorized' }),
      );
    }

    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const rpcName = url.pathname.replace('/rest/v1/rpc/', '');
      if (!KNOWN_RPCS.has(rpcName)) {
        schemaViolations.push(`Unknown RPC called: ${rpcName}`);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ code: 'PGRST202', message: `Could not find the function public.${rpcName}` }));
      }
      if (rpcName === 'get_member_password_access') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            active: true,
            email: roleCfg?.email ?? 'admin@phantoms.test',
            member_id: roleCfg?.memberId ?? 1,
            must_change_password: false,
          }),
        );
      }
      if (rpcName === 'get_admin_access') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(roleCfg?.access ?? ROLE_TOKENS.admin.access));
      }
      if (rpcName === 'has_admin_permission') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(roleCfg?.access?.role === 'owner' || roleCfg?.access?.role === 'team_head'));
      }
      if (rpcName === 'get_task_contributions') {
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
      if (rpcName === 'work_my_notifications') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify([
            {
              eventId: 'evt-1',
              type: 'task_assigned',
              assignmentId: '11111111-1111-4111-8111-111111111111',
              createdAt: '2026-12-25T10:00:00.000Z',
              readAt: null,
            },
          ]),
        );
      }
      if (rpcName === 'admin_list_member_deletion_requests') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ requests: [] }));
      }
      if (rpcName === 'admin_list_meetings' || rpcName === 'member_meetings') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ meetings: [], upcoming: [], history: [] }));
      }
      if (rpcName === 'admin_ledger_overview' || rpcName === 'member_ledger') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ summary: { balance: 0 }, entries: [], dues: [], receivers: [] }));
      }
      if (rpcName === 'product_member_snapshot') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ profile: {}, teams: [], evaluations: [], ranking: [], notes: [] }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify([]));
    }

    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.replace('/rest/v1/', '');
      if (table === 'team_members') {
        schemaViolations.push('Non-existent table team_members queried');
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ code: 'PGRST205', message: 'relation public.team_members does not exist' }));
      }
      if (!validateSelect(table, url.searchParams.get('select'), res)) {
        schemaViolations.push(`Invalid select on ${table}: ${url.searchParams.get('select')}`);
        return;
      }

      if (table === 'members') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        // Include complete admin row AND incomplete/legacy row (null fields + invalid date)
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
              meeting_attendance: '10',
              completion_rank: 1,
              team_notes: null,
              bonus_infinite: false,
              custom_fields: { github: 'TheSeifDev' },
              gender: 'male',
              bio: null,
              specialization: 'software',
              academic_number: '20260001',
              academic_group: 'G1',
              university_email: null,
              linkedin_url: null,
              portfolio_url: null,
              created_at: '2026-01-10T10:00:00.000Z',
            },
            {
              id: 99,
              full_name: null,
              email: null,
              phone: null,
              residence: null,
              device: null,
              work_status: null,
              work_conditions: null,
              can_go_alexandria: false,
              meeting_attendance: null,
              completion_rank: null,
              team_notes: null,
              bonus_infinite: false,
              custom_fields: null,
              gender: null,
              bio: null,
              specialization: null,
              academic_number: null,
              academic_group: null,
              university_email: null,
              linkedin_url: null,
              portfolio_url: null,
              created_at: 'not-a-valid-date',
            },
          ]),
        );
      }

      if (table === 'tasks') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify([
            {
              id: 101,
              title: 'Ship Next.js RSC #441 fix',
              description: 'Verify zero React #418/#441 errors',
              has_deadline: true,
              deadline_date: '2026-12-30',
              assigned_to: ['1'],
              bonus_points: 10,
              team_id: TEAM_UUID,
              created_at: '2026-12-20T09:00:00.000Z',
              tracking: { '1': { status: 'approved', updated_at: '2026-12-25T14:00:00.000Z' } },
            },
            {
              id: 102,
              title: null,
              description: null,
              has_deadline: false,
              deadline_date: null,
              assigned_to: null,
              bonus_points: null,
              team_id: null,
              created_at: '2026-12-21T09:00:00.000Z',
              tracking: null,
            },
          ]),
        );
      }

      if (table === 'notes') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify([
            {
              id: 1,
              created_at: '2026-12-24T10:00:00.000Z',
              team_id: TEAM_UUID,
              text: 'Great progress on RSC fix',
              author: 'Seif Admin',
              author_role: 'owner',
              date: '2026-12-24',
              target_member_id: 1,
              target_name: 'Seif Admin',
              source_task_id: 101,
              source_member_id: 1,
            },
          ]),
        );
      }

      if (table === 'teams') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify([{ id: TEAM_UUID, name: 'Web Core', slug: 'web-core', is_active: true }]));
      }

      if (table === 'team_memberships') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify([{ team_id: TEAM_UUID, member_id: 1, status: 'active' }]));
      }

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
const schemaViolations = [];
const mockSupa = createMockSupabase(schemaViolations);
await new Promise((resolve) => mockSupa.listen(0, '127.0.0.1', resolve));
const mockPort = mockSupa.address().port;

const serverStderr = [];
const nextBin = new URL('../node_modules/.bin/next', import.meta.url).pathname;
const nextProc = spawn(nextBin, [mode, '-H', '127.0.0.1', '-p', String(port)], {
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
nextProc.stderr.on('data', (chunk) => serverStderr.push(chunk.toString()));

let browser;
try {
  await waitForServer(`http://127.0.0.1:${port}/api/version`);
  const executablePath = fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
  browser = await chromium.launch({ headless: true, executablePath });

  const testCases = [
    { name: 'desktop-dark-en', viewport: { width: 1440, height: 900 }, theme: 'dark', locale: 'en', view: '3d' },
    { name: 'mobile-light-ar', viewport: { width: 390, height: 844 }, theme: 'light', locale: 'ar', view: 'hex' },
  ];

  const adminRoutes = [
    '/login',
    '/admin/dashboard',
    '/admin/members',
    '/admin/tasks',
    '/admin/meetings',
    '/admin/ledger',
    '/admin/performance',
    '/account/settings',
    '/member',
    '/member/notifications',
  ];

  for (const tc of testCases) {
    // 1) Unauthenticated /login pass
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
      await toggleBtn.click();
      await loginPage.waitForFunction(
        () => document.querySelector('#member-password')?.getAttribute('type') === 'text',
        null,
        { timeout: 5_000 },
      );
      await toggleBtn.click();
      if (tc.locale === 'ar') {
        assert.equal(await loginPage.locator('.auth-shell').getAttribute('dir'), 'rtl');
      }
      await loginPage.locator('#member-email').fill('invalid@phantoms.test');
      await pwInput.fill('wrong-password-check');
      await loginPage.locator('button[type="submit"]').click();
      await loginPage.locator('[data-testid="login-error"]').waitFor({ timeout: 10_000 });
      const hydrationOrRsc = loginErrors.filter((e) =>
        /(#418|#441|hydration|server components|did not match|something went wrong)/i.test(e),
      );
      assert.deepEqual(hydrationOrRsc, [], `[${tc.name}] /login hydration errors: ${hydrationOrRsc.join(' | ')}`);
      console.log(`PASS [${mode}] [${tc.name}] /login (unauthenticated OK)`);
      await anonCtx.close();
    }

    // 2) Authenticated Admin/Owner pass across all routes (strict DB schema + legacy rows + overflow check)
    {
      const context = await browser.newContext({ viewport: tc.viewport });
      await context.addCookies([
        {
          name: 'phantoms_access',
          value: ROLE_TOKENS.admin.token,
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

      for (const route of adminRoutes) {
        errors.length = 0;
        const res = await page.goto(`http://127.0.0.1:${port}${route}`, {
          waitUntil: 'load',
          timeout: 60_000,
        });
        await page.waitForTimeout(350);
        assert.ok(res && res.status() < 400, `[${tc.name}] ${route} returned HTTP ${res?.status()}`);
        const bodyText = await page.locator('body').innerText();
        assert.equal(
          bodyText.includes('Something went wrong') || bodyText.includes('حدث خطأ غير متوقع'),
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
          await page.waitForLoadState('networkidle').catch(() => {});
          const trigger = page.locator('button:has-text("⌘K")').first();
          if (await trigger.isVisible().catch(() => false)) {
            await trigger.click();
          } else {
            await page.keyboard.press('Control+k');
          }
          const cmdInput = page.locator('.ph-cmd-input');
          await cmdInput.waitFor({ timeout: 5_000 });
          await cmdInput.fill('Ledger');
          await page.keyboard.press('Escape');
        }
        // Assert no horizontal overflow
        const overflow = await page.evaluate(() => {
          const doc = document.documentElement;
          return doc.scrollWidth - doc.clientWidth;
        });
        assert.ok(
          overflow <= 4,
          `[${tc.name}] ${route} has horizontal overflow: ${overflow}px`,
        );
        const hydrationOrRscErrors = errors.filter((e) =>
          /(#418|#441|ErrorBoundary|hydration|server components|did not match|something went wrong)/i.test(e),
        );
        assert.deepEqual(
          hydrationOrRscErrors,
          [],
          `[${tc.name}] ${route} had hydration/RSC errors: ${hydrationOrRscErrors.join(' | ')}`,
        );
        console.log(`PASS [${mode}] [${tc.name}] [admin] ${route} (HTTP ${res.status()}, overflow=${overflow}px)`);
      }
      await context.close();
    }
  }

  // 3) Role matrix checks: Team Head, Monitor, Member
  const roleChecks = [
    { role: 'head', routes: [`/team/${TEAM_UUID}`, `/team/${TEAM_UUID}/members`, `/team/${TEAM_UUID}/tasks`, '/account/settings'] },
    { role: 'monitor', routes: [`/team/${TEAM_UUID}`, `/team/${TEAM_UUID}/members`, '/account/settings'] },
    { role: 'member', routes: ['/member', '/member/notifications', '/account/settings'] },
  ];
  for (const check of roleChecks) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addCookies([
      {
        name: 'phantoms_access',
        value: ROLE_TOKENS[check.role].token,
        domain: '127.0.0.1',
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    for (const route of check.routes) {
      errors.length = 0;
      const res = await page.goto(`http://127.0.0.1:${port}${route}`, {
        waitUntil: 'load',
        timeout: 60_000,
      });
      await page.waitForTimeout(250);
      assert.ok(res && res.status() < 400, `[${check.role}] ${route} returned HTTP ${res?.status()}`);
      const bodyText = await page.locator('body').innerText();
      assert.equal(
        bodyText.includes('Something went wrong') || bodyText.includes('حدث خطأ غير متوقع'),
        false,
        `[${check.role}] ${route} rendered error boundary`,
      );
      const rscErrors = errors.filter((e) => /(#418|#441|ErrorBoundary|server components)/i.test(e));
      assert.deepEqual(rscErrors, [], `[${check.role}] ${route} had RSC/hydration errors: ${rscErrors.join(' | ')}`);
      console.log(`PASS [${mode}] [role=${check.role}] ${route} (HTTP ${res.status()})`);
    }
    await context.close();
  }

  // 4) Strictly assert zero PostgREST schema/RPC violations occurred during the entire run!
  assert.deepEqual(
    schemaViolations,
    [],
    `PostgREST schema/RPC contract violations detected: ${schemaViolations.join(' | ')}`,
  );

  console.log(`ALL HYDRATION, RSC, SCHEMA & MULTI-ROLE REGRESSION CHECKS PASSED (${mode} mode)`);
} catch (err) {
  if (serverStderr.length > 0) {
    console.error('--- SERVER STDERR ---\n' + serverStderr.join(''));
  }
  throw err;
} finally {
  if (browser) await browser.close();
  nextProc.kill('SIGTERM');
  mockSupa.closeAllConnections?.();
  mockSupa.close();
}
process.exit(0);

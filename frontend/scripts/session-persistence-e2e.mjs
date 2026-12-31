import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { once } from 'node:events';
import { mkdtemp, rm, access, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'TestPassword#123';
const NEW_PASSWORD = 'S3cure-Changed-Pass!234';
const TEAM_ID = '00000000-0000-4000-8000-000000000001';
const ROLE_EMAILS = {
  owner: 'owner@example.test',
  admin: 'admin@example.test',
  head: 'head@example.test',
  monitor: 'monitor@example.test',
  member: 'member@example.test',
};
const AUTH_KEYS = new Set(['phantoms_access', 'phantoms_refresh', 'phantoms_recovery_access']);

function say(message) {
  process.stdout.write(`[session-e2e] ${message}\n`);
}

function json(response, status, value, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function jwt(exp, sub, sessionId) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({ sub, session_id: sessionId, exp })).toString('base64url');
  return `${header}.${claims}.fixture-signature`;
}

async function startMockSupabase() {
  const sessions = new Map();
  const accessTokens = new Map();
  const refreshReplay = new Map();
  const stats = {
    refreshCalls: 0,
    passwordChanges: 0,
    recoveryRequests: 0,
    recoveryCompletions: 0,
    globalLogouts: 0,
    localLogouts: 0,
  };
  let sequence = 0;
  const disabledEmails = new Set();
  let invalidateNextRefresh = false;
  let unavailableNextRefresh = false;

  function makeAccess(session, lifetimeSeconds = 3600) {
    const token = jwt(Math.floor(Date.now() / 1000) + lifetimeSeconds, session.email, session.id);
    accessTokens.set(token, session);
    return token;
  }

  function currentSession(request) {
    const bearer = request.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    const session = bearer ? accessTokens.get(bearer) : undefined;
    if (!session || session.revoked) return null;
    return session;
  }

  function memberAccess(session) {
    if (!session || session.role !== 'member') return null;
    return {
      active: !session.disabled,
      email: session.email,
      member_id: 41,
      must_change_password: false,
    };
  }

  function adminAccess(session) {
    if (!session) return null;
    if (session.role === 'owner') return { role: 'owner', permissions: {}, teams: [] };
    if (session.role === 'admin') {
      return {
        role: 'admin',
        permissions: { dashboard: true, tasks: true, members: true },
        teams: [],
      };
    }
    if (session.role === 'head' || session.role === 'monitor') {
      return {
        role: null,
        permissions: {},
        teams: [{
          team_id: TEAM_ID,
          name: 'Session Test Team',
          role: session.role,
          permissions: { dashboard: true, tasks: true },
        }],
      };
    }
    return { role: null, permissions: {}, teams: [] };
  }

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password' && request.method === 'POST') {
        const input = await readJson(request);
        const email = String(input.email ?? '').toLowerCase();
        const role = Object.entries(ROLE_EMAILS).find(([, value]) => value === email)?.[0];
        if (!role || input.password !== PASSWORD) return json(response, 400, { error: 'invalid_credentials' });
        sequence += 1;
        const session = {
          id: `session-${sequence}`,
          role,
          email,
          disabled: disabledEmails.has(email),
          revoked: false,
          refreshToken: `fixture-refresh-${sequence}-1`,
          refreshVersion: 1,
        };
        sessions.set(session.id, session);
        const accessToken = makeAccess(session);
        return json(response, 200, {
          access_token: accessToken,
          refresh_token: session.refreshToken,
          expires_in: 3600,
          token_type: 'bearer',
          user: { id: email, email },
        });
      }

      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'pkce' && request.method === 'POST') {
        const input = await readJson(request);
        if (!input.auth_code || !input.code_verifier) return json(response, 400, { error: 'invalid_pkce' });
        const email = ROLE_EMAILS.member;
        sequence += 1;
        const session = {
          id: `recovery-session-${sequence}`,
          role: 'member',
          email,
          disabled: disabledEmails.has(email),
          revoked: false,
          refreshToken: `fixture-recovery-refresh-${sequence}`,
          refreshVersion: 1,
        };
        sessions.set(session.id, session);
        return json(response, 200, {
          access_token: makeAccess(session),
          expires_in: 3600,
          token_type: 'bearer',
          user: { id: email, email },
        });
      }

      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token' && request.method === 'POST') {
        stats.refreshCalls += 1;
        const input = await readJson(request);
        const provided = String(input.refresh_token ?? '');
        const replay = refreshReplay.get(provided);
        const replaySession = replay ? sessions.get(replay.sessionId) : undefined;
        if (replay && replaySession && !replaySession.revoked && Date.now() - replay.createdAt <= 10_000) {
          return json(response, 200, replay.payload);
        }
        if (unavailableNextRefresh) {
          unavailableNextRefresh = false;
          return json(response, 503, { error: 'temporarily_unavailable' });
        }
        const session = [...sessions.values()].find((candidate) => candidate.refreshToken === provided);
        if (!session || session.revoked || invalidateNextRefresh) {
          invalidateNextRefresh = false;
          return json(response, 400, { error: 'invalid_grant' });
        }
        session.refreshVersion += 1;
        const nextRefresh = `fixture-refresh-${session.id}-${session.refreshVersion}`;
        session.refreshToken = nextRefresh;
        const payload = {
          access_token: makeAccess(session),
          refresh_token: nextRefresh,
          expires_in: 3600,
          token_type: 'bearer',
          user: { id: session.email, email: session.email },
        };
        refreshReplay.set(provided, { sessionId: session.id, createdAt: Date.now(), payload });
        return json(response, 200, payload);
      }

      if (url.pathname === '/auth/v1/logout' && request.method === 'POST') {
        const session = currentSession(request);
        const scope = url.searchParams.get('scope');
        if (!session) return json(response, 401, { error: 'unauthorized' });
        if (scope === 'global') {
          for (const candidate of sessions.values()) {
            if (candidate.email === session.email) candidate.revoked = true;
          }
          stats.globalLogouts += 1;
        } else {
          session.revoked = true;
          stats.localLogouts += 1;
        }
        response.writeHead(204);
        return response.end();
      }

      if (url.pathname === '/functions/v1/member-password-enrollment' && request.method === 'POST') {
        const input = await readJson(request);
        if (input.action === 'request_recovery') {
          stats.recoveryRequests += 1;
          return json(response, 200, { ok: true });
        }
        const session = currentSession(request);
        if (!session) return json(response, 401, { error: 'unauthorized' });
        if (input.action === 'change_password') {
          stats.passwordChanges += 1;
          return json(response, 200, { ok: true });
        }
        if (input.action === 'complete_recovery') {
          stats.recoveryCompletions += 1;
          return json(response, 200, { ok: true, membership: 'active' });
        }
        return json(response, 400, { error: 'invalid_action' });
      }

      const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(get_member_password_access|get_admin_access|member_password_self_recovery_access)$/)?.[1];
      if (rpc && request.method === 'POST') {
        const session = currentSession(request);
        if (!session) return json(response, 401, { code: 'PGRST301', message: 'JWT expired' });
        if (rpc === 'member_password_self_recovery_access') {
          return json(response, 200, session.role === 'member' && !session.disabled);
        }
        return json(response, 200, rpc === 'get_member_password_access' ? memberAccess(session) : adminAccess(session));
      }

      if (url.pathname === '/rest/v1/members' && request.method === 'GET') {
        const session = currentSession(request);
        if (!session) return json(response, 401, { code: 'PGRST301' });
        if (session.role !== 'member' || session.disabled) return json(response, 200, []);
        return json(response, 200, [{
          id: 41,
          full_name: 'Session Test Member',
          email: session.email,
          custom_fields: {},
        }]);
      }

      return json(response, 404, { error: 'mock_route_not_found' });
    } catch {
      return json(response, 500, { error: 'mock_internal_error' });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  return {
    server,
    url: `http://127.0.0.1:${port}`,
    stats,
    disableAccount(email) {
      disabledEmails.add(email);
      for (const session of sessions.values()) {
        if (session.email === email) session.disabled = true;
      }
    },
    enableAccount(email) {
      disabledEmails.delete(email);
      for (const session of sessions.values()) {
        if (session.email === email) session.disabled = false;
      }
    },
    unavailableNextRefresh() {
      unavailableNextRefresh = true;
    },
    invalidateRefresh() {
      invalidateNextRefresh = true;
    },
    close() {
      return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForPage(baseUrl, child) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Next.js exited before becoming ready (${child.exitCode}).`);
    try {
      const response = await fetch(`${baseUrl}/login`, { redirect: 'manual' });
      if (response.status < 500) return;
    } catch {
      // The production server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error('Timed out waiting for the Next.js production server.');
}

function startNext(port, mockUrl, appUrl) {
  const nextBin = path.join(FRONTEND, 'node_modules', 'next', 'dist', 'bin', 'next');
  const child = spawn(process.execPath, [nextBin, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: FRONTEND,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      SUPABASE_URL: mockUrl,
      SUPABASE_ANON_KEY: 'e2e-fixture-anon-key-not-a-secret',
      PHANTOMS_APP_ORIGIN: appUrl,
      PHANTOMS_ALLOWED_ORIGINS: '',
      VERCEL_ENV: '',
    },
    stdio: 'ignore',
  });
  return child;
}

async function startTlsProxy(port, nextPort, keyPath, certPath) {
  const [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)]);
  const server = createHttpsServer({ key, cert }, (incoming, outgoing) => {
    const upstream = httpRequest({
      hostname: '127.0.0.1',
      port: nextPort,
      path: incoming.url,
      method: incoming.method,
      headers: {
        ...incoming.headers,
        host: `localhost:${port}`,
        'x-forwarded-host': incoming.headers.host ?? `localhost:${port}`,
        'x-forwarded-proto': 'https',
      },
    }, (response) => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(outgoing);
    });
    upstream.on('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502, { 'Content-Type': 'text/plain' });
      outgoing.end('Test application unavailable');
    });
    incoming.pipe(upstream);
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function stopChild(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    once(child, 'exit'),
    new Promise((resolve) => setTimeout(resolve, 8000)),
  ]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

function findCookie(cookies, name) {
  return cookies.find((cookie) => cookie.name === name);
}

function expiredJwtForTest() {
  return jwt(Math.floor(Date.now() / 1000) - 60, 'expired-fixture', 'expired-fixture');
}

async function expireAccessCookie(context, baseUrl) {
  await context.addCookies([{
    name: 'phantoms_access',
    value: expiredJwtForTest(),
    url: baseUrl,
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    expires: Math.floor(Date.now() / 1000) + 3600,
  }]);
}

function noTokenFields(value) {
  const serialized = JSON.stringify(value).toLowerCase();
  return !/(?:access|refresh)[_-]?token|bearer\s|fixture-refresh|fixture-signature/.test(serialized);
}

async function browserStorageSnapshot(page) {
  return page.evaluate(() => {
    const all = {};
    for (const storage of [window.localStorage, window.sessionStorage]) {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key) all[key] = storage.getItem(key);
      }
    }
    return {
      keys: Object.keys(all),
      hasPassword: Object.values(all).some((value) => typeof value === 'string' && value.includes('TestPassword#123')),
      hasAuthToken: Object.keys(all).some((key) => /auth-token|phantoms_(?:access|refresh)|device_token/i.test(key)),
      documentCookie: document.cookie,
    };
  });
}

async function loginThroughApi(page, email) {
  const result = await page.evaluate(async ({ email, password }) => {
    const response = await fetch('/api/work/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      cache: 'no-store',
    });
    return {
      status: response.status,
      cacheControl: response.headers.get('cache-control'),
      data: await response.json(),
    };
  }, { email, password: PASSWORD });
  assert.equal(result.status, 200, `Login failed for ${email}.`);
  assert.match(result.cacheControl ?? '', /no-store/i, 'Session login responses must not be cached.');
  assert.equal(result.data.ok, true);
  assert.equal(typeof result.data.redirectTo, 'string');
  assert.ok(noTokenFields(result.data), 'Login JSON must not disclose access or refresh tokens.');
  assert.equal(Object.hasOwn(result.data, 'access_token'), false);
  assert.equal(Object.hasOwn(result.data, 'refresh_token'), false);
  return result.data;
}

async function getSessionFromPage(page) {
  const result = await page.evaluate(async () => {
    const response = await fetch('/api/work/session', { cache: 'no-store' });
    return {
      status: response.status,
      cacheControl: response.headers.get('cache-control'),
      data: await response.json(),
    };
  });
  assert.match(result.cacheControl ?? '', /no-store/i, 'Session GET responses must not be cached.');
  return result;
}

async function cookieSnapshot(context, baseUrl) {
  return context.cookies(baseUrl);
}

async function resolveChromiumExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    chromium.executablePath(),
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter((candidate) => typeof candidate === 'string' && candidate.length > 0);
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try the next preinstalled browser path.
    }
  }
  throw new Error('No Chromium executable is available; install Playwright Chromium or set PLAYWRIGHT_CHROMIUM_EXECUTABLE.');
}

async function main() {
  try {
    await access(path.join(FRONTEND, '.next', 'BUILD_ID'));
  } catch {
    throw new Error('Build the Next app first (`npm run build`) before running this E2E test.');
  }

  const mock = await startMockSupabase();
  const nextPort = await freePort();
  const tlsPort = await freePort();
  const nextUrl = `http://127.0.0.1:${nextPort}`;
  const appUrl = `https://localhost:${tlsPort}`;
  const profileDir = await mkdtemp(path.join(tmpdir(), 'phantoms-session-profile-'));
  const certificateDir = await mkdtemp(path.join(tmpdir(), 'phantoms-session-tls-'));
  const keyPath = path.join(certificateDir, 'localhost.key');
  const certPath = path.join(certificateDir, 'localhost.crt');
  const chromiumExecutable = await resolveChromiumExecutable();
  let currentNext = startNext(nextPort, mock.url, appUrl);
  let tlsProxy;
  let context;
  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath,
      '-out', certPath, '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ], { stdio: 'ignore' });
    await waitForPage(nextUrl, currentNext);
    tlsProxy = await startTlsProxy(tlsPort, nextPort, keyPath, certPath);
    context = await chromium.launchPersistentContext(profileDir, {
      headless: true,
      executablePath: chromiumExecutable,
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 960 },
      serviceWorkers: 'allow',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--ignore-certificate-errors'],
    });
    let page = await context.newPage();
    await page.goto(`${appUrl}/login`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: /One team|فريق واحد/i }).waitFor({ timeout: 20_000 });

    await page.evaluate(() => {
      localStorage.setItem('phantoms-member-auth', 'legacy-fixture-only');
      sessionStorage.setItem('sb-fixture-auth-token', 'legacy-fixture-only');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: /One team|فريق واحد/i }).waitFor();
    await page.waitForFunction(() =>
      !localStorage.getItem('phantoms-member-auth') && !sessionStorage.getItem('sb-fixture-auth-token'),
    );
    const migratedStorage = await browserStorageSnapshot(page);
    assert.equal(migratedStorage.hasAuthToken, false, 'Legacy Vite auth storage should be removed on Next startup.');
    assert.equal(migratedStorage.keys.includes('phantoms-member-auth'), false);
    assert.equal(migratedStorage.keys.includes('sb-fixture-auth-token'), false);

    const initialDir = await page.locator('.auth-shell').getAttribute('dir');
    assert.equal(initialDir, 'rtl', 'The Arabic login view should retain RTL layout.');
    const languageToggle = page.getByRole('button', { name: /Switch to Arabic|التبديل للإنجليزية/i });
    await languageToggle.click();
    await page.waitForFunction(() => document.querySelector('.auth-shell')?.getAttribute('dir') === 'ltr');
    await page.getByRole('button', { name: /Switch to Arabic/i }).click();
    await page.waitForFunction(() => document.querySelector('.auth-shell')?.getAttribute('dir') === 'rtl');

    await page.getByLabel(/Email|البريد/i).fill(ROLE_EMAILS.member);
    const passwordInput = page.locator('#member-password');
    await passwordInput.fill(PASSWORD);
    const showPassword = page.getByRole('button', { name: /Show password|إظهار كلمة المرور/i });
    await showPassword.click();
    assert.equal(await passwordInput.getAttribute('type'), 'text');
    await page.getByRole('button', { name: /Hide password|إخفاء كلمة المرور/i }).click();
    assert.equal(await passwordInput.getAttribute('type'), 'password');

    const initialStorage = await browserStorageSnapshot(page);
    assert.equal(initialStorage.hasPassword, false);
    assert.equal(initialStorage.hasAuthToken, false);
    assert.equal(initialStorage.documentCookie.includes('phantoms_'), false);

    const pwaStatus = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) {
        return { supported: false, ready: false, secureContext: window.isSecureContext, origin: location.origin };
      }
      const existing = await navigator.serviceWorker.getRegistration('/').catch(() => undefined);
      let registerError = null;
      if (!existing) {
        try {
          await navigator.serviceWorker.register('/sw.js');
        } catch (error) {
          registerError = error instanceof Error ? error.message : 'registration failed';
        }
      }
      const ready = navigator.serviceWorker.ready
        .then((registration) => Boolean(registration.active))
        .catch(() => false);
      const timedOut = new Promise((resolve) => setTimeout(() => resolve(false), 10_000));
      const readyState = await Promise.race([ready, timedOut]);
      const registration = await navigator.serviceWorker.getRegistration('/').catch(() => undefined);
      return {
        supported: true,
        secureContext: window.isSecureContext,
        origin: location.origin,
        automaticRegistration: Boolean(existing),
        registerError,
        ready: readyState,
        scope: registration?.scope ?? null,
        activeState: registration?.active?.state ?? null,
        installingState: registration?.installing?.state ?? null,
        waitingState: registration?.waiting?.state ?? null,
      };
    });
    assert.equal(pwaStatus.ready, true, `The PWA service worker should activate in the browser profile (${JSON.stringify(pwaStatus)}).`);
    assert.equal(pwaStatus.automaticRegistration, true, 'ClientBootstrap should register the PWA service worker automatically.');
    say('Login UI, RTL/LTR, password visibility, and PWA service worker passed.');

    for (const [role, email] of Object.entries(ROLE_EMAILS)) {
      if (role !== 'member') await context.clearCookies();
      const login = await loginThroughApi(page, email);
      const expectedKind = role === 'owner' || role === 'admin' ? 'admin' : role === 'member' ? 'member' : 'team';
      assert.equal(login.workspaces[0]?.kind, expectedKind, `${role} must receive its server-derived workspace.`);
      if (role === 'head' || role === 'monitor') assert.equal(login.workspaces[0]?.teamId, TEAM_ID);

      let cookies = await cookieSnapshot(context, appUrl);
      const accessCookie = findCookie(cookies, 'phantoms_access');
      const refreshCookie = findCookie(cookies, 'phantoms_refresh');
      assert.ok(accessCookie && refreshCookie, `${role} login should issue both session cookies.`);
      assert.equal(accessCookie.httpOnly, true);
      assert.equal(refreshCookie.httpOnly, true);
      assert.equal(accessCookie.secure, true);
      assert.equal(refreshCookie.secure, true);
      assert.equal(accessCookie.sameSite, 'Lax');
      assert.equal(refreshCookie.sameSite, 'Lax');
      assert.equal(accessCookie.path, '/');
      assert.equal(refreshCookie.path, '/');
      assert.ok(refreshCookie.expires - Date.now() / 1000 > 300 * 24 * 60 * 60);

      await expireAccessCookie(context, appUrl);
      const refreshed = await getSessionFromPage(page);
      assert.equal(refreshed.status, 200);
      assert.equal(refreshed.data.authenticated, true, `${role} access-token refresh should preserve the server session.`);
      assert.equal(refreshed.data.workspaces[0]?.kind, expectedKind);
      assert.ok(noTokenFields(refreshed.data), 'Session JSON must not disclose access or refresh tokens.');
      assert.equal(Object.hasOwn(refreshed.data, 'access_token'), false);
      assert.equal(Object.hasOwn(refreshed.data, 'refresh_token'), false);

      const storage = await browserStorageSnapshot(page);
      assert.equal(storage.hasPassword, false);
      assert.equal(storage.hasAuthToken, false);
      assert.equal(storage.documentCookie.includes('phantoms_'), false);
      assert.equal(storage.keys.some((key) => /^sb-.*-auth-token$/.test(key)), false);
      say(`${role} workspace and near-expiry refresh passed.`);
    }

    // Member sessions are persisted by the browser profile and survive a server restart.
    let cookies = await cookieSnapshot(context, appUrl);
    const beforeRestartRefresh = findCookie(cookies, 'phantoms_refresh')?.value;
    assert.ok(beforeRestartRefresh);
    await expireAccessCookie(context, appUrl);
    await context.close();
    context = undefined;
    await stopChild(currentNext);
    currentNext = startNext(nextPort, mock.url, appUrl);
    await waitForPage(nextUrl, currentNext);
    context = await chromium.launchPersistentContext(profileDir, {
      headless: true,
      executablePath: chromiumExecutable,
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 960 },
      serviceWorkers: 'allow',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--ignore-certificate-errors'],
    });
    page = await context.newPage();
    const afterRestart = await page.goto(`${appUrl}/api/work/session`, { waitUntil: 'domcontentloaded' });
    assert.equal(afterRestart.status(), 200);
    const persistedSession = await afterRestart.json();
    assert.equal(persistedSession.authenticated, true, 'A durable browser profile should refresh after a Next.js restart.');
    assert.ok(noTokenFields(persistedSession));
    cookies = await cookieSnapshot(context, appUrl);
    assert.notEqual(findCookie(cookies, 'phantoms_refresh')?.value, beforeRestartRefresh, 'Refresh token should rotate server-side.');
    assert.equal(findCookie(cookies, 'phantoms_access')?.httpOnly, true);
    say('Browser close/reopen, persistent profile, server restart, and refresh rotation passed.');

    // Two independent tabs concurrently presenting the same old refresh token are handled by Supabase's reuse window.
    await expireAccessCookie(context, appUrl);
    const tabOne = await context.newPage();
    const tabTwo = await context.newPage();
    const concurrentResponses = await Promise.all([
      tabOne.goto(`${appUrl}/api/work/session`, { waitUntil: 'domcontentloaded' }),
      tabTwo.goto(`${appUrl}/api/work/session`, { waitUntil: 'domcontentloaded' }),
    ]);
    for (const response of concurrentResponses) {
      assert.equal(response.status(), 200);
      assert.equal((await response.json()).authenticated, true);
    }
    assert.ok(mock.stats.refreshCalls >= 7, 'Expected refresh attempts across roles, restart, and concurrent tabs.');
    await tabOne.close();
    await tabTwo.close();
    say('Concurrent multi-tab refresh passed.');

    // A transient provider failure must preserve cookies and allow a later retry.
    const refreshBeforeOutage = findCookie(await cookieSnapshot(context, appUrl), 'phantoms_refresh')?.value;
    await expireAccessCookie(context, appUrl);
    mock.unavailableNextRefresh();
    const temporaryFailure = await getSessionFromPage(page);
    assert.equal(temporaryFailure.status, 503);
    assert.equal(temporaryFailure.data.authenticated, undefined);
    assert.equal(findCookie(await cookieSnapshot(context, appUrl), 'phantoms_refresh')?.value, refreshBeforeOutage);
    assert.ok(findCookie(await cookieSnapshot(context, appUrl), 'phantoms_access'));
    const retryAfterOutage = await getSessionFromPage(page);
    assert.equal(retryAfterOutage.status, 200);
    assert.equal(retryAfterOutage.data.authenticated, true);
    say('Temporary refresh outage preserves cookies and retries successfully.');

    // Exercise explicit local and global logout semantics.
    const logoutBefore = mock.stats.localLogouts;
    const localLogout = await page.evaluate(async () => {
      const response = await fetch('/api/work/session', { method: 'DELETE', cache: 'no-store' });
      return { status: response.status, data: await response.json() };
    });
    assert.equal(localLogout.status, 200);
    assert.equal(localLogout.data.localCleared, true);
    assert.equal(localLogout.data.scope, 'local');
    assert.ok(mock.stats.localLogouts > logoutBefore);
    assert.equal((await cookieSnapshot(context, appUrl)).some((cookie) => AUTH_KEYS.has(cookie.name)), false);

    await loginThroughApi(page, ROLE_EMAILS.member);
    const globalLogout = await page.evaluate(async () => {
      const response = await fetch('/api/work/session?scope=global', { method: 'DELETE', cache: 'no-store' });
      return { status: response.status, data: await response.json() };
    });
    assert.equal(globalLogout.status, 200);
    assert.equal(globalLogout.data.remoteRevoked, true);
    assert.equal(globalLogout.data.scope, 'global');
    assert.equal((await cookieSnapshot(context, appUrl)).some((cookie) => AUTH_KEYS.has(cookie.name)), false);
    say('Local-device and global logout/revocation passed.');

    // Password changes revoke the remote session and clear both browser cookies.
    await loginThroughApi(page, ROLE_EMAILS.member);
    const changedPassword = await page.evaluate(async ({ currentPassword, newPassword }) => {
      const response = await fetch('/api/account/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword: newPassword }),
        cache: 'no-store',
      });
      return { status: response.status, data: await response.json() };
    }, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    assert.equal(changedPassword.status, 200);
    assert.equal(changedPassword.data.ok, true);
    assert.ok(mock.stats.passwordChanges >= 1);
    assert.equal((await cookieSnapshot(context, appUrl)).some((cookie) => AUTH_KEYS.has(cookie.name)), false);
    say('Password-change global invalidation and local cookie clearing passed.');

    // Disabled accounts are not treated as active merely because their refresh token rotates successfully.
    await loginThroughApi(page, ROLE_EMAILS.member);
    mock.disableAccount(ROLE_EMAILS.member);
    await expireAccessCookie(context, appUrl);
    const disabledSession = await getSessionFromPage(page);
    assert.equal(disabledSession.status, 200);
    assert.equal(disabledSession.data.authenticated, false);
    assert.equal((await cookieSnapshot(context, appUrl)).some((cookie) => AUTH_KEYS.has(cookie.name)), false);
    say('Disabled-account rejection and stale-cookie clearing passed.');

    // An invalid refresh token redirects once with a clear reason and removes cookies.
    mock.enableAccount(ROLE_EMAILS.member);
    await context.clearCookies();
    const expiredLogin = await page.goto(`${appUrl}/login`, { waitUntil: 'domcontentloaded' });
    assert.ok(expiredLogin.status() < 500);
    const login = await loginThroughApi(page, ROLE_EMAILS.member);
    assert.equal(login.workspaces[0]?.kind, 'member');
    await expireAccessCookie(context, appUrl);
    mock.invalidateRefresh();
    const protectedResponse = await page.goto(`${appUrl}/member`, { waitUntil: 'domcontentloaded' });
    assert.ok(protectedResponse.status() < 500);
    await page.waitForURL(/\/login\?reason=session_expired/);
    await page.getByText(/Your session expired or was revoked|انتهت الجلسة أو تم إبطالها/i).waitFor();
    // Hosted CI can need a few refresh cycles before the response that clears
    // both HttpOnly cookies reaches the browser context.
    const cleanupDeadline = Date.now() + 15_000;
    let remainingAuthCookieNames = [];
    do {
      remainingAuthCookieNames = (await cookieSnapshot(context, appUrl))
        .filter((cookie) => AUTH_KEYS.has(cookie.name))
        .map((cookie) => cookie.name);
      if (remainingAuthCookieNames.length === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < cleanupDeadline);
    assert.deepEqual(
      remainingAuthCookieNames,
      [],
      'expired-session redirect must clear authentication cookies (names only; values are never logged)',
    );
    say('Expired/revoked refresh, redirect reason, and one-hop cleanup passed.');

    // Full server-side recovery flow: PKCE verifier/access cookies remain HttpOnly and are cleared after reset.
    const recoveryRequest = await page.evaluate(async (email) => {
      const response = await fetch('/api/account/recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request', email }),
        cache: 'no-store',
      });
      return { status: response.status, cacheControl: response.headers.get('cache-control'), data: await response.json() };
    }, ROLE_EMAILS.member);
    assert.equal(recoveryRequest.status, 200);
    assert.match(recoveryRequest.cacheControl ?? '', /no-store/i);
    assert.equal(recoveryRequest.data.ok, true);
    assert.ok(noTokenFields(recoveryRequest.data));
    assert.equal(mock.stats.recoveryRequests, 1);
    let recoveryCookies = await context.cookies(`${appUrl}/api/account/recovery`);
    const verifierCookie = findCookie(recoveryCookies, 'phantoms_recovery_verifier');
    assert.ok(verifierCookie);
    assert.equal(verifierCookie.httpOnly, true);
    assert.equal(verifierCookie.secure, true);
    assert.equal(verifierCookie.path, '/api/account/recovery');

    const recoveryVerified = await page.evaluate(async () => {
      const response = await fetch('/api/account/recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify', code: 'fixture-recovery-code-1234567890' }),
        cache: 'no-store',
      });
      return { status: response.status, cacheControl: response.headers.get('cache-control'), data: await response.json() };
    });
    assert.equal(recoveryVerified.status, 200);
    assert.match(recoveryVerified.cacheControl ?? '', /no-store/i);
    assert.equal(recoveryVerified.data.ok, true);
    assert.ok(noTokenFields(recoveryVerified.data));
    recoveryCookies = await context.cookies(`${appUrl}/api/account/recovery`);
    const recoveryAccessCookie = findCookie(recoveryCookies, 'phantoms_recovery_access');
    assert.ok(recoveryAccessCookie);
    assert.equal(recoveryAccessCookie.httpOnly, true);
    assert.equal(recoveryAccessCookie.secure, true);
    assert.equal(recoveryAccessCookie.sameSite, 'Strict');
    assert.equal(recoveryAccessCookie.path, '/api/account/recovery');

    const recoveryCompleted = await page.evaluate(async ({ password }) => {
      const response = await fetch('/api/account/recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'complete', password, confirmPassword: password }),
        cache: 'no-store',
      });
      return { status: response.status, data: await response.json() };
    }, { password: NEW_PASSWORD });
    assert.equal(recoveryCompleted.status, 200);
    assert.equal(recoveryCompleted.data.ok, true);
    assert.equal(recoveryCompleted.data.sessionsRevoked, true);
    assert.equal(mock.stats.recoveryCompletions, 1);
    recoveryCookies = await context.cookies(`${appUrl}/api/account/recovery`);
    assert.equal(recoveryCookies.some((cookie) => AUTH_KEYS.has(cookie.name) || cookie.name.startsWith('phantoms_recovery_')), false);
    say('PKCE recovery request/verify/reset, HttpOnly cookies, and global invalidation passed.');

    // Mobile and PWA reopen behavior use the same persistent profile and do not expose credentials to JS.
    await context.clearCookies();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${appUrl}/login`, { waitUntil: 'domcontentloaded' });
    await page.locator('#member-email').waitFor();
    const mobileStorage = await browserStorageSnapshot(page);
    assert.equal(mobileStorage.hasPassword, false);
    assert.equal(mobileStorage.hasAuthToken, false);
    assert.equal(mobileStorage.documentCookie.includes('phantoms_'), false);
    say('Mobile viewport and credential-free client storage passed.');

    await context.close();
    context = undefined;
    await stopChild(currentNext);
    say('PASS: persistent-session production integration suite completed without logging credential values.');
  } finally {
    if (context) await context.close().catch(() => undefined);
    if (currentNext.exitCode === null) await stopChild(currentNext).catch(() => undefined);
    if (tlsProxy) await new Promise((resolve) => tlsProxy.close(() => resolve()));
    await mock.close().catch(() => undefined);
    await rm(profileDir, { recursive: true, force: true });
    await rm(certificateDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  // Only the assertion/step message is printed; request bodies and tokens are never logged.
  process.stderr.write(`[session-e2e] FAIL: ${error instanceof Error ? error.message : 'unknown failure'}\n`);
  process.exitCode = 1;
});

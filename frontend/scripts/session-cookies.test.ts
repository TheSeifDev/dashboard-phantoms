import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ACCESS_COOKIE,
  ACCESS_TOKEN_MAX_AGE_SECONDS,
  REFRESH_COOKIE,
  REFRESH_COOKIE_MAX_AGE_SECONDS,
  accessCookieMaxAge,
  accessTokenExpiry,
  authCookieOptions,
  isSecureRequest,
  shouldRefreshSession,
} from '../src/next/server/session-cookies.ts';

function jwt(exp: number): string {
  const payload = Buffer.from(JSON.stringify({ exp }), 'utf8').toString('base64url');
  return `e30.${payload}.signature`;
}

test('session cookie names and refresh lifetime are durable without a Domain scope', () => {
  assert.equal(ACCESS_COOKIE, 'phantoms_access');
  assert.equal(REFRESH_COOKIE, 'phantoms_refresh');
  assert.equal(REFRESH_COOKIE_MAX_AGE_SECONDS, 400 * 24 * 60 * 60);
  const opts = authCookieOptions(true, REFRESH_COOKIE_MAX_AGE_SECONDS);
  assert.equal(opts.httpOnly, true);
  assert.equal(opts.secure, true);
  assert.equal(opts.sameSite, 'lax');
  assert.equal(opts.path, '/');
  assert.equal(opts.maxAge, REFRESH_COOKIE_MAX_AGE_SECONDS);
  assert.equal('domain' in opts, false);
});

test('access cookie lifetime never exceeds token lifetime or one hour', () => {
  assert.equal(accessCookieMaxAge(1800), 1800);
  assert.equal(accessCookieMaxAge(7200), ACCESS_TOKEN_MAX_AGE_SECONDS);
  assert.equal(accessCookieMaxAge(0), ACCESS_TOKEN_MAX_AGE_SECONDS);
  assert.equal(accessCookieMaxAge(45), 45);
  assert.equal(authCookieOptions(false, 0).maxAge, 0);
});

test('secure follows production and HTTPS while allowing plain HTTP local development', () => {
  assert.equal(isSecureRequest('http://localhost:3000', 'development'), false);
  assert.equal(isSecureRequest('https://preview.example.test', 'development'), true);
  assert.equal(isSecureRequest('http://localhost:3000', 'production'), true);
});

test('JWT exp is a refresh timing hint only and never trusts malformed tokens', () => {
  const now = 2_000_000_000;
  assert.equal(accessTokenExpiry(jwt(now + 120)), now + 120);
  assert.equal(accessTokenExpiry('not-a-jwt'), null);
  assert.equal(shouldRefreshSession(jwt(now + 120), 'refresh-token', now), false);
  assert.equal(shouldRefreshSession(jwt(now + 30), 'refresh-token', now), true);
  assert.equal(shouldRefreshSession(jwt(now + 30), null, now), false);
  assert.equal(shouldRefreshSession(null, 'refresh-token', now), true);
  assert.equal(shouldRefreshSession('malformed', 'refresh-token', now), true);
});

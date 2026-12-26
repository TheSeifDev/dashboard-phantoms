import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkSameOrigin,
  normalizeOriginEntry,
  parseConfiguredOrigins,
  resolveAllowedOrigins,
} from '../src/next/server/origin.ts';

const PROD_ENV = {
  NODE_ENV: 'production',
  VERCEL_ENV: 'production',
  VERCEL_URL: 'phantoms-q9r0a3tjh-theseifdev.vercel.app',
  VERCEL_PROJECT_PRODUCTION_URL: 'phantoms-web-red.vercel.app',
  PHANTOMS_APP_ORIGIN:
    'https://phantoms-web-theseifdev.vercel.app,https://dashboard.phantoms.theseif.com',
};

const PREVIEW_ENV = {
  NODE_ENV: 'production',
  VERCEL_ENV: 'preview',
  VERCEL_URL: 'phantoms-preview-123-theseifdev.vercel.app',
  VERCEL_BRANCH_URL: 'phantoms-web-git-fix-origin-theseifdev.vercel.app',
  PHANTOMS_APP_ORIGIN:
    'https://phantoms-web-theseifdev.vercel.app,https://dashboard.phantoms.theseif.com',
};

const DEV_ENV = {
  NODE_ENV: 'development',
  PHANTOMS_APP_ORIGIN:
    'https://phantoms-web-theseifdev.vercel.app,https://dashboard.phantoms.theseif.com',
};

function makeRequest(origin, url = 'https://phantoms-web-theseifdev.vercel.app/api/work/session') {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (origin !== undefined) headers.set('origin', origin);
  return new Request(url, { method: 'POST', headers, body: '{}' });
}

describe('origin allowlist normalization', () => {
  it('accepts exact https origins and loopback http origins only', () => {
    assert.equal(
      normalizeOriginEntry('https://phantoms-web-theseifdev.vercel.app'),
      'https://phantoms-web-theseifdev.vercel.app',
    );
    assert.equal(
      normalizeOriginEntry('https://dashboard.phantoms.theseif.com'),
      'https://dashboard.phantoms.theseif.com',
    );
    assert.equal(normalizeOriginEntry('http://localhost:3000'), 'http://localhost:3000');
    assert.equal(normalizeOriginEntry('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  });

  it('rejects wildcards, arbitrary schemes, downgraded https, and paths', () => {
    assert.equal(normalizeOriginEntry('*'), null);
    assert.equal(normalizeOriginEntry('https://*.vercel.app'), null);
    assert.equal(normalizeOriginEntry('http://phantoms-web-theseifdev.vercel.app'), null);
    assert.equal(normalizeOriginEntry('https://dashboard.phantoms.theseif.com/login'), null);
    assert.equal(normalizeOriginEntry('javascript:alert(1)'), null);
    assert.deepEqual(
      parseConfiguredOrigins('*,https://*.vercel.app,https://dashboard.phantoms.theseif.com'),
      ['https://dashboard.phantoms.theseif.com'],
    );
  });
});

describe('production origin validation', () => {
  it('allows canonical Vercel deployment and custom production domain', () => {
    assert.equal(
      checkSameOrigin(makeRequest('https://phantoms-web-theseifdev.vercel.app'), PROD_ENV).ok,
      true,
    );
    assert.equal(
      checkSameOrigin(makeRequest('https://dashboard.phantoms.theseif.com'), PROD_ENV).ok,
      true,
    );
  });

  it('rejects foreign origins, arbitrary *.vercel.app, phantoms-web-red, and downgraded http', () => {
    for (const bad of [
      'https://evil.example',
      'https://other-project.vercel.app',
      'https://phantoms-web-red.vercel.app',
      'http://phantoms-web-theseifdev.vercel.app',
      'http://localhost:3000',
      'null',
    ]) {
      const res = checkSameOrigin(makeRequest(bad), PROD_ENV);
      assert.equal(res.ok, false, `Expected ${bad} to be rejected in production`);
    }
  });

  it('rejects missing Origin header intentionally', () => {
    const res = checkSameOrigin(makeRequest(undefined), PROD_ENV);
    assert.deepEqual(res, { ok: false, reason: 'missing' });
  });
});

describe('preview origin validation', () => {
  it('allows exact current preview deployment and branch URLs plus configured origins', () => {
    assert.equal(
      checkSameOrigin(
        makeRequest('https://phantoms-preview-123-theseifdev.vercel.app'),
        PREVIEW_ENV,
      ).ok,
      true,
    );
    assert.equal(
      checkSameOrigin(
        makeRequest('https://phantoms-web-git-fix-origin-theseifdev.vercel.app'),
        PREVIEW_ENV,
      ).ok,
      true,
    );
    assert.equal(
      checkSameOrigin(makeRequest('https://phantoms-web-theseifdev.vercel.app'), PREVIEW_ENV).ok,
      true,
    );
  });

  it('rejects unrelated *.vercel.app preview URLs and foreign origins', () => {
    assert.equal(
      checkSameOrigin(makeRequest('https://attacker-preview.vercel.app'), PREVIEW_ENV).ok,
      false,
    );
    assert.equal(
      checkSameOrigin(makeRequest('https://phantoms-web-red.vercel.app'), PREVIEW_ENV).ok,
      false,
    );
    assert.equal(
      checkSameOrigin(makeRequest('https://evil.example'), PREVIEW_ENV).ok,
      false,
    );
  });
});

describe('local development origin validation', () => {
  it('allows approved localhost origins and rejects foreign origins', () => {
    const allowed = resolveAllowedOrigins(DEV_ENV, 'http://127.0.0.1:3100/api/work/session');
    assert.equal(allowed.has('http://localhost:3000'), true);
    assert.equal(allowed.has('http://127.0.0.1:3000'), true);
    assert.equal(allowed.has('http://127.0.0.1:3100'), true);
    assert.equal(
      checkSameOrigin(
        makeRequest('http://localhost:3000', 'http://localhost:3000/api/work/session'),
        DEV_ENV,
      ).ok,
      true,
    );
    assert.equal(
      checkSameOrigin(
        makeRequest('https://evil.example', 'http://localhost:3000/api/work/session'),
        DEV_ENV,
      ).ok,
      false,
    );
  });
});

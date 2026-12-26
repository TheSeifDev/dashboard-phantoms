export interface OriginEnv {
  NODE_ENV?: string;
  VERCEL_ENV?: string;
  VERCEL_URL?: string;
  VERCEL_BRANCH_URL?: string;
  PHANTOMS_APP_ORIGIN?: string;
  PHANTOMS_ALLOWED_ORIGINS?: string;
}

const APPROVED_LOCAL_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
] as const;

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

/**
 * Parses a single origin entry strictly.
 * - Rejects wildcards (`*`), paths, query/hash, credentials, and non-HTTP(S) schemes.
 * - Requires `https:` except for loopback (`localhost` / `127.0.0.1`).
 */
export function normalizeOriginEntry(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('*')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null;
    if (parsed.protocol === 'https:') {
      return parsed.origin;
    }
    if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function parseConfiguredOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  const results: string[] = [];
  for (const entry of raw.split(',')) {
    const normalized = normalizeOriginEntry(entry);
    if (normalized) results.push(normalized);
  }
  return results;
}

function normalizeVercelHost(host: string | undefined): string | null {
  if (!host) return null;
  const cleaned = host.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!cleaned || cleaned.includes('/') || cleaned.includes('*')) return null;
  return normalizeOriginEntry(`https://${cleaned}`);
}

/**
 * Computes the exact allowed Origin set for the current runtime environment:
 * - Always includes valid origins from `PHANTOMS_APP_ORIGIN` (and optional `PHANTOMS_ALLOWED_ORIGINS`).
 * - Preview (`VERCEL_ENV === 'preview'`): also includes the exact current deployment's
 *   `VERCEL_URL` and `VERCEL_BRANCH_URL` (never wildcard `*.vercel.app`).
 * - Production (`VERCEL_ENV === 'production'`): ONLY explicitly configured origins are allowed.
 * - Local development (`NODE_ENV !== 'production'`): includes approved localhost origins
 *   and the request's own loopback origin if running on a local dev port.
 */
export function resolveAllowedOrigins(
  env: OriginEnv = process.env,
  requestUrl?: string,
): Set<string> {
  const allowed = new Set<string>();

  for (const origin of parseConfiguredOrigins(env.PHANTOMS_APP_ORIGIN)) {
    allowed.add(origin);
  }
  for (const origin of parseConfiguredOrigins(env.PHANTOMS_ALLOWED_ORIGINS)) {
    allowed.add(origin);
  }

  if (env.VERCEL_ENV === 'preview') {
    const previewUrl = normalizeVercelHost(env.VERCEL_URL);
    if (previewUrl) allowed.add(previewUrl);
    const branchUrl = normalizeVercelHost(env.VERCEL_BRANCH_URL);
    if (branchUrl) allowed.add(branchUrl);
  }

  if (env.NODE_ENV !== 'production') {
    for (const localOrigin of APPROVED_LOCAL_ORIGINS) {
      allowed.add(localOrigin);
    }
    if (requestUrl) {
      try {
        const parsed = new URL(requestUrl);
        if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
          allowed.add(parsed.origin);
        }
      } catch {
        // Ignore malformed request URL
      }
    }
  }

  return allowed;
}

export function checkSameOrigin(
  request: Request,
  env: OriginEnv = process.env,
): { ok: true; origin: string } | { ok: false; reason: 'missing' | 'rejected' } {
  const originHeader = request.headers.get('origin');
  if (!originHeader || originHeader === 'null') {
    return { ok: false, reason: 'missing' };
  }
  const normalized = normalizeOriginEntry(originHeader);
  if (!normalized) {
    return { ok: false, reason: 'rejected' };
  }
  const allowed = resolveAllowedOrigins(env, request.url);
  if (!allowed.has(normalized)) {
    return { ok: false, reason: 'rejected' };
  }
  return { ok: true, origin: normalized };
}

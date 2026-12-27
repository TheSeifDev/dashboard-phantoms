export const ACCESS_COOKIE = 'phantoms_access';
export const REFRESH_COOKIE = 'phantoms_refresh';
export const ACCESS_TOKEN_MAX_AGE_SECONDS = 60 * 60;
// Browsers commonly cap persistent cookie lifetimes at 400 days. Supabase Auth
// remains authoritative for refresh-session expiry and revocation.
export const REFRESH_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
export const SESSION_REFRESH_LEEWAY_SECONDS = 75;

export function isSecureRequest(requestUrl: string, nodeEnv = process.env.NODE_ENV): boolean {
  if (nodeEnv === 'production') return true;
  try {
    return new URL(requestUrl).protocol === 'https:';
  } catch {
    return false;
  }
}

export function authCookieOptions(secure: boolean, maxAge: number) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: Math.max(0, Math.floor(maxAge)),
  };
}

export function accessCookieMaxAge(expiresIn: unknown, expiresAt?: number | null): number {
  const fromProvider = typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0
    ? expiresIn
    : null;
  const fromJwt = typeof expiresAt === 'number' && Number.isFinite(expiresAt)
    ? expiresAt - Math.floor(Date.now() / 1000)
    : null;
  const lifetime = fromProvider ?? fromJwt ?? ACCESS_TOKEN_MAX_AGE_SECONDS;
  return Math.max(1, Math.min(ACCESS_TOKEN_MAX_AGE_SECONDS, Math.floor(lifetime)));
}

/** Reads `exp` only to decide when to request a refresh; authorization always remains server-side. */
export function accessTokenExpiry(accessToken: string | null | undefined): number | null {
  if (!accessToken || accessToken.length > 16_384) return null;
  const segments = accessToken.split('.');
  if (segments.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8')) as {
      exp?: unknown;
    };
    return typeof claims.exp === 'number' && Number.isFinite(claims.exp) ? claims.exp : null;
  } catch {
    return null;
  }
}

export function shouldRefreshSession(
  accessToken: string | null | undefined,
  refreshToken: string | null | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!refreshToken) return false;
  if (!accessToken) return true;
  const expiresAt = accessTokenExpiry(accessToken);
  return expiresAt === null || expiresAt <= nowSeconds + SESSION_REFRESH_LEEWAY_SECONDS;
}

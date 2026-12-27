import 'server-only';
import { supabaseConfig } from './gateway';
import { accessCookieMaxAge, accessTokenExpiry } from './session-cookies';

export type RefreshedSession = {
  accessToken: string;
  refreshToken: string;
  accessMaxAge: number;
};

export type RefreshResult =
  | { kind: 'ok'; session: RefreshedSession }
  | { kind: 'invalid' }
  | { kind: 'unavailable' };

/** Refresh credentials are sent only from the server to Supabase Auth and are never logged or returned to client code. */
export async function rotateSupabaseSession(refreshToken: string): Promise<RefreshResult> {
  try {
    const { base, key } = supabaseConfig();
    const response = await fetch(`${base}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });

    if (response.status === 400 || response.status === 401 || response.status === 403) {
      return { kind: 'invalid' };
    }
    if (!response.ok) return { kind: 'unavailable' };

    const payload = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (
      !payload ||
      typeof payload.access_token !== 'string' ||
      !payload.access_token ||
      typeof payload.refresh_token !== 'string' ||
      !payload.refresh_token
    ) {
      return { kind: 'unavailable' };
    }
    const expiresAt = accessTokenExpiry(payload.access_token);
    const accessMaxAge = accessCookieMaxAge(payload.expires_in, expiresAt);
    if (accessMaxAge < 1) return { kind: 'unavailable' };

    return {
      kind: 'ok',
      session: {
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token,
        accessMaxAge,
      },
    };
  } catch {
    // Keep the current refresh credential on network/configuration failures so
    // transient outages do not turn into false logouts.
    return { kind: 'unavailable' };
  }
}

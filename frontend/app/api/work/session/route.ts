import { cookies } from 'next/headers';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  REFRESH_COOKIE_MAX_AGE_SECONDS,
  accessCookieMaxAge,
  authCookieOptions,
  isSecureRequest,
  shouldRefreshSession,
} from '../../../../src/next/server/session-cookies';
import { rotateSupabaseSession } from '../../../../src/next/server/session-refresh';
import {
  clientKey,
  enforceRateLimit,
  failure,
  GatewayError,
  requireSameOrigin,
  rpc,
  supabaseConfig,
} from '../../../../src/next/server/gateway';
import { shellWorkspaces, workspaceLandingHref } from '../../../../src/next/server/navigation';
import { shellData } from '../../../../src/next/server/shell';

function clearSessionCookies(jar: Awaited<ReturnType<typeof cookies>>, secure: boolean) {
  jar.set(ACCESS_COOKIE, '', authCookieOptions(secure, 0));
  jar.set(REFRESH_COOKIE, '', authCookieOptions(secure, 0));
}

export async function GET(request: Request) {
  try {
    const jar = await cookies();
    const data = await shellData();
    if (!data) {
      if (jar.get(ACCESS_COOKIE) || jar.get(REFRESH_COOKIE)) {
        clearSessionCookies(jar, isSecureRequest(request.url));
      }
      return Response.json(
        { authenticated: false, workspaces: [] },
        { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0, must-revalidate' } },
      );
    }
    return Response.json(
      { authenticated: true, ...data },
      { headers: { 'Cache-Control': 'no-store, max-age=0, must-revalidate' } },
    );
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    enforceRateLimit(clientKey(request, 'login'), 15, 60_000);
    const rawBody = await request.text();
    if (rawBody.length > 5000) throw new GatewayError(400);
    const { email, password } = JSON.parse(rawBody) as {
      email?: string;
      password?: string;
    };
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!normalizedEmail || normalizedEmail.length > 320 || !password || password.length > 1024) {
      throw new GatewayError(400, 'Please enter a valid email and password.');
    }
    const { base, key } = supabaseConfig();
    const response = await fetch(`${base}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: normalizedEmail, password }),
    });
    if (!response.ok) {
      throw new GatewayError(401, 'Invalid email or password.');
    }
    const session = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (
      !session ||
      typeof session.access_token !== 'string' ||
      !session.access_token ||
      typeof session.refresh_token !== 'string' ||
      !session.refresh_token
    ) {
      throw new GatewayError(502, 'A secure session could not be established. Please try again.');
    }

    const member = (await rpc('get_member_password_access', {}, session.access_token)) as {
      active?: boolean;
      must_change_password?: boolean;
    } | null;
    if (member?.must_change_password) {
      await fetch(`${base}/auth/v1/logout?scope=local`, {
        method: 'POST',
        cache: 'no-store',
        headers: { apikey: key, Authorization: `Bearer ${session.access_token}` },
      }).catch(() => undefined);
      throw new GatewayError(
        403,
        'You must complete password reset before signing in. Use the recovery flow.',
      );
    }
    const access = (await rpc('get_admin_access', {}, session.access_token)) as Parameters<
      typeof shellWorkspaces
    >[1];
    const workspaces = shellWorkspaces(member?.active === true, access ?? {});
    if (!workspaces.length) {
      await fetch(`${base}/auth/v1/logout?scope=local`, {
        method: 'POST',
        cache: 'no-store',
        headers: { apikey: key, Authorization: `Bearer ${session.access_token}` },
      }).catch(() => undefined);
      throw new GatewayError(
        403,
        'Your account is not active in any PHANTOMS workspace yet. Contact an administrator.',
      );
    }

    const secure = isSecureRequest(request.url);
    const jar = await cookies();
    jar.set(
      ACCESS_COOKIE,
      session.access_token,
      authCookieOptions(secure, accessCookieMaxAge(session.expires_in)),
    );
    jar.set(
      REFRESH_COOKIE,
      session.refresh_token,
      authCookieOptions(secure, REFRESH_COOKIE_MAX_AGE_SECONDS),
    );

    return Response.json(
      { ok: true, redirectTo: workspaceLandingHref(workspaces[0]), workspaces },
      { headers: { 'Cache-Control': 'no-store, max-age=0, must-revalidate' } },
    );
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

export async function DELETE(request: Request) {
  try {
    requireSameOrigin(request);
    const jar = await cookies();
    const accessToken = jar.get(ACCESS_COOKIE)?.value ?? null;
    const refreshToken = jar.get(REFRESH_COOKIE)?.value ?? null;
    const requestedScope = new URL(request.url).searchParams.get('scope');
    const scope = requestedScope === 'global' ? 'global' : 'local';
    let token = accessToken;
    let remoteRevoked = !accessToken && !refreshToken;

    // If the access cookie has expired, exchange the HttpOnly refresh cookie
    // only on this server so logout can still revoke the intended session.
    if (refreshToken && shouldRefreshSession(accessToken, refreshToken)) {
      const refreshed = await rotateSupabaseSession(refreshToken);
      if (refreshed.kind === 'ok') token = refreshed.session.accessToken;
      else if (refreshed.kind === 'invalid') remoteRevoked = true;
    }

    if (token) {
      try {
        const { base, key } = supabaseConfig();
        const response = await fetch(`${base}/auth/v1/logout?scope=${scope}`, {
          method: 'POST',
          cache: 'no-store',
          signal: AbortSignal.timeout(10_000),
          headers: { apikey: key, Authorization: `Bearer ${token}` },
        });
        remoteRevoked = response.ok;
      } catch {
        remoteRevoked = false;
      }
    }

    clearSessionCookies(jar, isSecureRequest(request.url));
    return Response.json(
      { ok: remoteRevoked, localCleared: true, remoteRevoked, scope },
      {
        status: remoteRevoked ? 200 : 502,
        headers: { 'Cache-Control': 'no-store, max-age=0, must-revalidate' },
      },
    );
  } catch (error) {
    return failure(error);
  }
}

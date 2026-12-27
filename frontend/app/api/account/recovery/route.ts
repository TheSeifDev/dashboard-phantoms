import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { validNewPassword } from '../../../../../packages/domain/src/password.ts';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  accessCookieMaxAge,
  authCookieOptions,
  isSecureRequest,
} from '../../../../src/next/server/session-cookies';
import {
  clientKey,
  enforceRateLimit,
  failure,
  GatewayError,
  requireSameOrigin,
  rpc,
  supabaseConfig,
} from '../../../../src/next/server/gateway';

function recoveryCookieOptions(requestUrl: string, maxAge: number) {
  return {
    ...authCookieOptions(isSecureRequest(requestUrl), maxAge),
    path: '/api/account/recovery',
  };
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    enforceRateLimit(clientKey(request, 'recovery'), 10, 60_000);
    const raw = await request.text();
    if (raw.length > 5000) throw new GatewayError(400);
    const input = JSON.parse(raw) as {
      action?: unknown;
      email?: unknown;
      code?: unknown;
      password?: unknown;
      confirmPassword?: unknown;
    };
    const { base, key } = supabaseConfig();
    const jar = await cookies();
    const edge = (body: object, token = key) =>
      fetch(`${base}/functions/v1/member-password-enrollment`, {
        method: 'POST',
        cache: 'no-store',
        headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });

    if (input.action === 'request') {
      if (
        typeof input.email !== 'string' ||
        input.email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())
      ) {
        throw new GatewayError(400, 'Please enter a valid email address.');
      }
      const verifier = randomBytes(32).toString('hex');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const result = await edge({
        action: 'request_recovery',
        email: input.email.trim().toLowerCase(),
        codeChallenge: challenge,
      });
      if (!result.ok) throw new GatewayError(result.status === 429 ? 429 : 503);
      jar.set('phantoms_recovery_verifier', verifier, recoveryCookieOptions(request.url, 1800));
      return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store, max-age=0, must-revalidate' } });
    }

    if (input.action === 'verify') {
      const verifier = jar.get('phantoms_recovery_verifier')?.value;
      jar.set('phantoms_recovery_verifier', '', recoveryCookieOptions(request.url, 0));
      if (!verifier || typeof input.code !== 'string' || !/^[A-Za-z0-9_-]{16,512}$/.test(input.code)) {
        throw new GatewayError(400, 'Recovery link is invalid or expired.');
      }
      const exchange = await fetch(`${base}/auth/v1/token?grant_type=pkce`, {
        method: 'POST',
        cache: 'no-store',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ auth_code: input.code, code_verifier: verifier }),
        signal: AbortSignal.timeout(20_000),
      });
      const session = (await exchange.json().catch(() => null)) as {
        access_token?: unknown;
        expires_in?: unknown;
      } | null;
      if (!exchange.ok || typeof session?.access_token !== 'string' || !session.access_token) {
        throw new GatewayError(400);
      }
      const allowed = await rpc('member_password_self_recovery_access', {}, session.access_token);
      if (allowed !== true) throw new GatewayError(403);
      jar.set(
        'phantoms_recovery_access',
        session.access_token,
        {
          ...recoveryCookieOptions(request.url, Math.min(600, accessCookieMaxAge(session.expires_in))),
          sameSite: 'strict',
        },
      );
      return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store, max-age=0, must-revalidate' } });
    }

    if (input.action === 'complete') {
      const token = jar.get('phantoms_recovery_access')?.value;
      if (!token || !validNewPassword(input.password, input.confirmPassword)) {
        throw new GatewayError(400);
      }
      const result = await edge(
        {
          action: 'complete_recovery',
          password: input.password,
          confirmPassword: input.confirmPassword,
        },
        token,
      );
      const data = (await result.json().catch(() => null)) as {
        ok?: boolean;
        membership?: string;
      } | null;
      if (!result.ok || data?.ok !== true || data.membership !== 'active') {
        throw new GatewayError(400);
      }

      let sessionsRevoked = false;
      try {
        const logout = await fetch(`${base}/auth/v1/logout?scope=global`, {
          method: 'POST',
          cache: 'no-store',
          headers: { apikey: key, Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(10_000),
        });
        sessionsRevoked = logout.ok || logout.status === 401;
      } catch {
        // The recovery completed; all browser credentials are cleared below.
      }

      jar.set('phantoms_recovery_access', '', recoveryCookieOptions(request.url, 0));
      jar.set('phantoms_recovery_verifier', '', recoveryCookieOptions(request.url, 0));
      const secure = isSecureRequest(request.url);
      jar.set(ACCESS_COOKIE, '', authCookieOptions(secure, 0));
      jar.set(REFRESH_COOKIE, '', authCookieOptions(secure, 0));
      return Response.json(
        { ok: true, sessionsRevoked },
        { headers: { 'Cache-Control': 'no-store, max-age=0, must-revalidate' } },
      );
    }

    throw new GatewayError(400);
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

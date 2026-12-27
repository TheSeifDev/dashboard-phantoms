import { cookies } from 'next/headers';
import { validNewPassword } from '../../../../../packages/domain/src/password.ts';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  authCookieOptions,
  isSecureRequest,
} from '../../../../src/next/server/session-cookies';
import {
  clientKey,
  enforceRateLimit,
  failure,
  GatewayError,
  requireSameOrigin,
  sessionToken,
  supabaseConfig,
} from '../../../../src/next/server/gateway';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    enforceRateLimit(clientKey(request, 'password-change'), 8, 60_000);
    const body = await request.text();
    if (body.length > 5000) throw new GatewayError(400);
    const input = JSON.parse(body) as {
      currentPassword?: unknown;
      newPassword?: unknown;
      confirmPassword?: unknown;
    };
    if (
      typeof input.currentPassword !== 'string' ||
      !input.currentPassword ||
      input.currentPassword.length > 1024 ||
      !validNewPassword(input.newPassword, input.confirmPassword) ||
      input.currentPassword === input.newPassword
    ) {
      throw new GatewayError(400, 'Check your current password and new password requirements.');
    }
    const token = await sessionToken();
    const { base, key } = supabaseConfig();
    const response = await fetch(`${base}/functions/v1/member-password-enrollment`, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
      headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'change_password',
        currentPassword: input.currentPassword,
        newPassword: input.newPassword,
        confirmPassword: input.confirmPassword,
      }),
    });
    const result = (await response.json().catch(() => null)) as { ok?: boolean } | null;
    if (!response.ok || result?.ok !== true) {
      throw new GatewayError(response.status === 429 ? 429 : 400);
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
      // The password change succeeded; local credentials are still cleared below.
    }

    const secure = isSecureRequest(request.url);
    const jar = await cookies();
    jar.set(ACCESS_COOKIE, '', authCookieOptions(secure, 0));
    jar.set(REFRESH_COOKIE, '', authCookieOptions(secure, 0));
    return Response.json(
      { ok: true, sessionsRevoked },
      { headers: { 'Cache-Control': 'no-store, max-age=0, must-revalidate' } },
    );
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

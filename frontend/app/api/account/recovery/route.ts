import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { validNewPassword } from '../../../../../packages/domain/src/password.ts';
import {
  clientKey,
  enforceRateLimit,
  failure,
  GatewayError,
  requireSameOrigin,
  rpc,
  supabaseConfig,
} from '../../../../src/next/server/gateway';

const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/api/account/recovery',
  maxAge: 1800,
});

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
      jar.set('phantoms_recovery_verifier', verifier, cookieOptions());
      return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (input.action === 'verify') {
      const verifier = jar.get('phantoms_recovery_verifier')?.value;
      jar.delete({ name: 'phantoms_recovery_verifier', path: '/api/account/recovery' });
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
        access_token?: string;
        expires_in?: number;
      } | null;
      if (!exchange.ok || !session?.access_token) throw new GatewayError(400);
      const allowed = await rpc('member_password_self_recovery_access', {}, session.access_token);
      if (allowed !== true) throw new GatewayError(403);
      jar.set('phantoms_recovery_access', session.access_token, {
        ...cookieOptions(),
        sameSite: 'strict',
        maxAge: Math.min(600, session.expires_in ?? 600),
      });
      return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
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
      jar.delete({ name: 'phantoms_recovery_access', path: '/api/account/recovery' });
      await fetch(`${base}/auth/v1/logout?scope=local`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      }).catch(() => undefined);
      return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
    }

    throw new GatewayError(400);
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

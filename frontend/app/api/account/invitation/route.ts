import { validNewPassword } from '../../../../../packages/domain/src/password.ts';
import { validateMemberProfile } from '../../../../src/features/members/profile-fields';
import {
  clientKey,
  enforceRateLimit,
  failure,
  GatewayError,
  requireSameOrigin,
  supabaseConfig,
} from '../../../../src/next/server/gateway';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    enforceRateLimit(clientKey(request, 'invitation'), 10, 60_000);
    const raw = await request.text();
    if (raw.length > 12_000) throw new GatewayError(400);
    const input = JSON.parse(raw) as {
      email?: unknown;
      token?: unknown;
      password?: unknown;
      confirmPassword?: unknown;
      profile?: unknown;
    };
    if (
      typeof input.email !== 'string' ||
      input.email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()) ||
      typeof input.token !== 'string' ||
      !/^phpw_[0-9a-f]{64}$/.test(input.token) ||
      !validNewPassword(input.password, input.confirmPassword)
    ) {
      throw new GatewayError(400, 'Check your email, invitation token, and password requirements.');
    }
    const profile =
      input.profile === undefined ? undefined : validateMemberProfile(input.profile);
    if (profile && !profile.ok) throw new GatewayError(400, 'Please complete all required profile fields.');

    const { base, key } = supabaseConfig();
    const result = await fetch(`${base}/functions/v1/member-password-enrollment`, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'enroll',
        email: input.email.trim().toLowerCase(),
        token: input.token,
        password: input.password,
        confirmPassword: input.confirmPassword,
        ...(profile?.ok ? { profile: profile.profile } : {}),
      }),
    });
    const data = (await result.json().catch(() => null)) as {
      ok?: boolean;
      membership?: string;
    } | null;
    if (!result.ok || data?.ok !== true || !['active', 'pending_review'].includes(data.membership ?? '')) {
      return Response.json(
        { error: 'The invitation could not be completed. Check your details or contact an administrator.' },
        {
          status: result.status === 429 ? 429 : result.status >= 500 ? 503 : 400,
          headers: { 'Cache-Control': 'no-store' },
        },
      );
    }
    return Response.json({ membership: data.membership }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

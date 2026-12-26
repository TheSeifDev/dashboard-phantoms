import { cookies } from 'next/headers';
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

export async function GET() {
  try {
    const data = await shellData();
    if (!data) {
      return Response.json(
        { authenticated: false, workspaces: [] },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return Response.json(
      { authenticated: true, ...data },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    enforceRateLimit(clientKey(request, 'login'), 15, 60_000);
    const { email, password } = (await request.json()) as {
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
    const session = (await response.json()) as { access_token: string; expires_in: number };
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

    (await cookies()).set('phantoms_access', session.access_token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production' || new URL(request.url).protocol === 'https:',
      path: '/',
      maxAge: Math.max(60, Math.min(session.expires_in ?? 3600, 3600)),
    });

    return Response.json(
      { ok: true, redirectTo: workspaceLandingHref(workspaces[0]), workspaces },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

export async function DELETE(request: Request) {
  try {
    requireSameOrigin(request);
    const jar = await cookies();
    const token = jar.get('phantoms_access')?.value;
    if (token) {
      const { base, key } = supabaseConfig();
      await fetch(`${base}/auth/v1/logout?scope=local`, {
        method: 'POST',
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
        headers: { apikey: key, Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
    }
    jar.delete('phantoms_access');
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(error);
  }
}

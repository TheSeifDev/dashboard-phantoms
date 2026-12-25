import { cookies } from 'next/headers';
import { failure, GatewayError, requireSameOrigin, rpc } from '../../../../lib/task-gateway';
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { email, password } = await request.json() as { email?: string; password?: string };
    if (!email || !password || !process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) throw new GatewayError(400);
    const response = await fetch(`${process.env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/token?grant_type=password`, {
      method: 'POST', cache: 'no-store', headers: { apikey: process.env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) throw new GatewayError(401);
    const session = await response.json() as { access_token: string; expires_in: number };
    await rpc('get_member_password_access', {}, session.access_token);
    (await cookies()).set('phantoms_access', session.access_token, { httpOnly: true, sameSite: 'strict',
      secure: new URL(request.url).protocol === 'https:', path: '/', maxAge: Math.max(1, Math.min(session.expires_in, 3600)) });
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}
export async function DELETE(request: Request) {
  try {
    requireSameOrigin(request);
    (await cookies()).delete('phantoms_access');
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}

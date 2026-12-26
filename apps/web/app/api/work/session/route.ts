import { cookies } from 'next/headers';
import { failure, GatewayError, requireSameOrigin, rpc } from '../../../../lib/task-gateway';
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { email, password } = await request.json() as { email?: string; password?: string };
    if (!email || email.length > 320 || !password || password.length > 1024 || !process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) throw new GatewayError(400);
    const response = await fetch(`${process.env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/token?grant_type=password`, {
      method: 'POST', cache: 'no-store', headers: { apikey: process.env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) throw new GatewayError(401);
    const session = await response.json() as { access_token: string; expires_in: number };
    const access = await rpc('get_member_password_access', {}, session.access_token) as {must_change_password?:boolean} | null;
    if (access?.must_change_password) {
      await fetch(`${process.env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/logout?scope=local`, {
        method:'POST', cache:'no-store', headers:{apikey:process.env.SUPABASE_ANON_KEY,Authorization:`Bearer ${session.access_token}`},
      });
      throw new GatewayError(403);
    }
    (await cookies()).set('phantoms_access', session.access_token, { httpOnly: true, sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production' || new URL(request.url).protocol === 'https:',
      path: '/', maxAge: Math.max(1, Math.min(session.expires_in, 3600)) });
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}
export async function DELETE(request: Request) {
  try {
    requireSameOrigin(request);
    const jar = await cookies();
    const token = jar.get('phantoms_access')?.value;
    if (token) {
      const base = process.env.SUPABASE_URL;
      const key = process.env.SUPABASE_ANON_KEY;
      if (!base || !key) throw new GatewayError(503);
      const response = await fetch(`${base.replace(/\/$/, '')}/auth/v1/logout?scope=local`, {
        method: 'POST', cache: 'no-store', headers: { apikey: key, Authorization: `Bearer ${token}` },
      });
      if (!response.ok && response.status !== 401) throw new GatewayError(503);
    }
    jar.delete('phantoms_access');
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}

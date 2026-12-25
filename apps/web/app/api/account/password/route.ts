import { cookies } from 'next/headers';
import { validNewPassword } from '../../../../../../packages/domain/src/password';
import { failure, GatewayError, requireSameOrigin, sessionToken } from '../../../../lib/task-gateway';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await request.text();
    if (body.length > 5000) throw new GatewayError(400);
    const input = JSON.parse(body) as {currentPassword?:unknown;newPassword?:unknown;confirmPassword?:unknown};
    if (typeof input.currentPassword !== 'string' || !input.currentPassword || input.currentPassword.length > 1024
      || !validNewPassword(input.newPassword,input.confirmPassword) || input.currentPassword === input.newPassword) throw new GatewayError(400);
    const token = await sessionToken();
    const base = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_ANON_KEY;
    if (!base || !key) throw new GatewayError(503);
    const response = await fetch(`${base.replace(/\/$/, '')}/functions/v1/member-password-enrollment`, {
      method:'POST',cache:'no-store',headers:{apikey:key,Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
      body:JSON.stringify({action:'change_password',currentPassword:input.currentPassword,newPassword:input.newPassword,
        confirmPassword:input.confirmPassword}),signal:AbortSignal.timeout(20000),
    });
    const result = await response.json().catch(() => null) as {ok?:boolean} | null;
    if (!response.ok || result?.ok !== true) throw new GatewayError(response.status === 429 ? 429 : 400);
    await fetch(`${base.replace(/\/$/, '')}/auth/v1/logout?scope=local`, {
      method:'POST',headers:{apikey:key,Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5000),
    }).catch(() => undefined);
    (await cookies()).delete('phantoms_access');
    return Response.json({ok:true});
  } catch (error) { return failure(error instanceof SyntaxError ? new GatewayError(400) : error); }
}

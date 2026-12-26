import {
  failure,
  GatewayError,
  requireSameOrigin,
  rpc,
  sessionToken,
  supabaseConfig,
  uuid,
} from '../../../../src/next/server/gateway';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const token = await sessionToken();
    if ((await rpc('has_admin_permission', { p_permission: 'members' }, token)) !== true) {
      throw new GatewayError(403);
    }
    const raw = await request.text();
    if (raw.length > 1500) throw new GatewayError(400);
    const input = JSON.parse(raw) as {
      action?: unknown;
      email?: unknown;
      memberId?: unknown;
      purpose?: unknown;
      inviteId?: unknown;
    };
    let body: object;
    if (input.action === 'list') {
      body = { action: 'list' };
    } else if (
      input.action === 'revoke' &&
      typeof input.inviteId === 'string' &&
      uuid.test(input.inviteId)
    ) {
      body = { action: 'revoke', inviteId: input.inviteId };
    } else if (input.action === 'issue') {
      const purpose = input.purpose;
      const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
      if (
        (purpose !== 'join' && purpose !== 'enroll' && purpose !== 'reset') ||
        email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        (purpose !== 'join' &&
          (typeof input.memberId !== 'number' ||
            !Number.isSafeInteger(input.memberId) ||
            input.memberId <= 0))
      ) {
        throw new GatewayError(400);
      }
      body = {
        action: 'issue',
        purpose,
        email,
        memberId: purpose === 'join' ? null : input.memberId,
        expiresInHours: 72,
        note: '',
      };
    } else {
      throw new GatewayError(400);
    }

    const { base, key } = supabaseConfig();
    const response = await fetch(`${base}/functions/v1/member-password-enrollment`, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
      headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = (await response.json().catch(() => null)) as {
      invite?: { token?: string };
      invites?: unknown;
      ok?: boolean;
    } | null;
    if (!response.ok || !result) {
      throw new GatewayError(response.status === 429 ? 429 : response.status === 401 ? 403 : 400);
    }
    if (
      input.action === 'issue' &&
      typeof result.invite?.token === 'string' &&
      /^phpw_[0-9a-f]{64}$/.test(result.invite.token)
    ) {
      return Response.json(
        { token: result.invite.token, purpose: input.purpose },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }
    if (input.action === 'list' && Array.isArray(result.invites)) {
      return Response.json({ invites: result.invites }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (input.action === 'revoke' && result.ok === true) {
      return Response.json({ ok: true });
    }
    throw new GatewayError(503);
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

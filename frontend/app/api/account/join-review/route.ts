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
      memberId?: unknown;
      cursor?: { submittedAt?: unknown; memberId?: unknown; invitationId?: unknown };
    };
    let body: object;
    if (input.action === 'list') {
      const cursor = input.cursor;
      if (
        cursor &&
        (typeof cursor.submittedAt !== 'string' ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(
            cursor.submittedAt,
          ) ||
          !Number.isFinite(Date.parse(cursor.submittedAt)) ||
          typeof cursor.memberId !== 'number' ||
          !Number.isSafeInteger(cursor.memberId) ||
          cursor.memberId <= 0 ||
          typeof cursor.invitationId !== 'string' ||
          !uuid.test(cursor.invitationId))
      ) {
        throw new GatewayError(400);
      }
      body = { action: 'list_join_reviews', ...(cursor ? { cursor } : {}) };
    } else if (
      input.action === 'approve' &&
      typeof input.memberId === 'number' &&
      Number.isSafeInteger(input.memberId) &&
      input.memberId > 0
    ) {
      body = { action: 'approve_join', memberId: input.memberId };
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
      reviews?: unknown;
      ok?: boolean;
    } | null;
    if (!response.ok || !result) {
      throw new GatewayError(response.status === 429 ? 429 : response.status === 403 ? 403 : 503);
    }
    if (input.action === 'list' && Array.isArray(result.reviews)) {
      return Response.json({ reviews: result.reviews });
    }
    if (input.action === 'approve' && result.ok === true) {
      return Response.json({ ok: true });
    }
    throw new GatewayError(503);
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

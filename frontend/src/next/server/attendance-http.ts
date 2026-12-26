import 'server-only';
import { GatewayError, sessionToken } from './gateway';

const NO_STORE = { 'Cache-Control': 'no-store' };

export function attendanceJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function attendanceFailure(error: unknown, scope: string): Response {
  const known = error instanceof GatewayError;
  const status = known ? error.status : 500;
  const code = known ? (error.meta?.code ?? null) : null;
  const message =
    status === 400
      ? error instanceof GatewayError && error.userMessage
        ? error.userMessage
        : 'Invalid attendance request.'
      : status === 401
        ? 'Your session has expired. Please sign in again.'
        : status === 403
          ? 'Only authorized organizers can record attendance.'
          : status === 404
            ? 'Meeting or member not found.'
            : 'Attendance service is temporarily unavailable. Try again.';
  if (!known || status >= 500) {
    // Never log request bodies, cookies or tokens — only the route and status.
    console.error('[PHANTOMS Attendance]', { scope, status, code });
  }
  return Response.json({ ok: false, error: message }, { status, headers: NO_STORE });
}

export async function attendanceBody(request: Request): Promise<Record<string, unknown>> {
  const raw = (await request.json().catch(() => null)) as unknown;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new GatewayError(400, 'Invalid request body.');
  }
  return raw as Record<string, unknown>;
}

export { sessionToken };

import { clientKey, enforceRateLimit, requireSameOrigin } from '../../../../../src/next/server/gateway';
import {
  attendanceBody,
  attendanceFailure,
  attendanceJson,
  sessionToken,
} from '../../../../../src/next/server/attendance-http';
import { normalizeAcademicId, parseMeetingId, resolveAttendance } from '../../../../../src/next/server/attendance';

export const dynamic = 'force-dynamic';

/**
 * Resolve an academic ID against the signed-in organizer's scope. Read-only:
 * nothing is recorded here. The QR payload is only an academic ID — authorization
 * comes from the organizer's session and the `members` admin permission (enforced
 * inside the SECURITY DEFINER RPC).
 */
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    enforceRateLimit(clientKey(request, 'attendance-resolve'), 240, 60_000);
    const token = await sessionToken();
    const body = await attendanceBody(request);
    const meetingId = parseMeetingId(body.meetingId);
    const code = normalizeAcademicId(body.code);
    if (!code) return attendanceJson({ ok: false, status: 'invalid_code' }, 200);
    const result = await resolveAttendance(token, meetingId, code);
    return attendanceJson({ ok: true, result });
  } catch (error) {
    return attendanceFailure(error, 'attendance-resolve');
  }
}

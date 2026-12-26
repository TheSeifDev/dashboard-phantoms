import { clientKey, enforceRateLimit, requireSameOrigin } from '../../../../../src/next/server/gateway';
import {
  attendanceBody,
  attendanceFailure,
  attendanceJson,
  sessionToken,
} from '../../../../../src/next/server/attendance-http';
import {
  parseClientRef,
  parseMarkedAt,
  parseMeetingId,
  parseMemberId,
  parseMethod,
  parseStatus,
  recordAttendance,
} from '../../../../../src/next/server/attendance';

export const dynamic = 'force-dynamic';

/**
 * Record attendance after the organizer explicitly confirmed. Idempotent on
 * `clientRef` (offline queue retries reuse the same key). Duplicate attendance for
 * the same member + meeting is detected in the database.
 */
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    enforceRateLimit(clientKey(request, 'attendance-record'), 300, 60_000);
    const token = await sessionToken();
    const body = await attendanceBody(request);
    const result = await recordAttendance(token, {
      meetingId: parseMeetingId(body.meetingId),
      memberId: parseMemberId(body.memberId),
      status: parseStatus(body.status),
      method: parseMethod(body.method),
      clientRef: parseClientRef(body.clientRef),
      markedAt: parseMarkedAt(body.markedAt),
      code: typeof body.code === 'string' ? body.code : null,
    });
    return attendanceJson({ ok: true, result });
  } catch (error) {
    return attendanceFailure(error, 'attendance-record');
  }
}

import { requireSameOrigin } from '../../../../../src/next/server/gateway';
import {
  attendanceBody,
  attendanceFailure,
  attendanceJson,
  sessionToken,
} from '../../../../../src/next/server/attendance-http';
import { meetingRoster, parseMeetingId } from '../../../../../src/next/server/attendance';

export const dynamic = 'force-dynamic';

/** Roster snapshot used to resolve scans offline. Cached by the organizer device.
 * POST so the CSRF same-origin check applies (browsers send Origin on POST). */
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const token = await sessionToken();
    const meetingId = parseMeetingId((await attendanceBody(request)).meetingId);
    const roster = await meetingRoster(token, meetingId);
    return attendanceJson({ ok: true, roster });
  } catch (error) {
    return attendanceFailure(error, 'attendance-roster');
  }
}

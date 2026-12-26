import { NextResponse } from 'next/server';
import {
  GatewayError,
  getMemberPasswordAccess,
  requireSameOrigin,
  restSelect,
  sessionToken,
} from '../../../../src/next/server/gateway';
import {
  recordCheckedInMember,
  verifyMeetingQrToken,
} from '../../../../src/next/server/qr-attendance';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const token = await sessionToken();
    const access = await getMemberPasswordAccess(token);
    const email = access?.email?.trim().toLowerCase();
    if (!email) {
      return NextResponse.json({ error: 'Authenticated member session required.' }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as { qrToken?: string } | null;
    if (!body?.qrToken || typeof body.qrToken !== 'string') {
      return NextResponse.json({ error: 'QR attendance token is required.' }, { status: 400 });
    }

    const verified = verifyMeetingQrToken(body.qrToken);
    if (!verified.ok) {
      return NextResponse.json({ error: verified.error }, { status: verified.status });
    }

    // Derive member identity & academic ID strictly from server DB (never trust client-supplied IDs)
    const rows = await restSelect<{
      id: number;
      full_name: string | null;
      academic_number: string | null;
    }>(
      token,
      'members',
      `select=id,full_name,academic_number&email=eq.${encodeURIComponent(email)}&limit=1`,
    );
    const member = rows[0];
    if (!member) {
      return NextResponse.json(
        { error: 'No linked member record found for this account.' },
        { status: 403 },
      );
    }

    const academicId = member.academic_number?.trim() || `MEM-${member.id}`;
    const now = Date.now();
    const status: 'present' | 'late' = now > verified.payload.lateAfter ? 'late' : 'present';
    const checkedInAt = new Date(now).toISOString();

    const { duplicate } = recordCheckedInMember(
      verified.payload.meetingId,
      member.id,
      academicId,
      status,
      checkedInAt,
    );
    if (duplicate) {
      return NextResponse.json(
        { error: 'Attendance already recorded for this meeting.' },
        { status: 409 },
      );
    }

    return NextResponse.json({
      ok: true,
      meetingId: verified.payload.meetingId,
      meetingTitle: verified.payload.meetingTitle,
      memberName: member.full_name ?? email,
      academicId,
      status,
      checkedInAt,
      timezone: 'Africa/Cairo',
    });
  } catch (err) {
    if (err instanceof GatewayError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to record attendance.' }, { status: 500 });
  }
}

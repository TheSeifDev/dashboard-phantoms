import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  GatewayError,
  requireSameOrigin,
  rpc,
  sessionToken,
} from '../../../../src/next/server/gateway';
import { signMeetingQrToken } from '../../../../src/next/server/qr-attendance';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const token = await sessionToken();
    const admin = (await rpc('get_admin_access', {}, token).catch(() => null)) as {
      role?: string | null;
    } | null;
    if (!admin?.role) {
      return NextResponse.json(
        { error: 'Only authorized organizers can generate meeting QR codes.' },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as {
      meetingId?: string;
      meetingTitle?: string;
      windowMinutes?: number;
      lateGraceMinutes?: number;
    } | null;

    const meetingId = body?.meetingId?.trim();
    const meetingTitle = body?.meetingTitle?.trim() || 'PHANTOMS Meeting';
    if (!meetingId) {
      return NextResponse.json({ error: 'meetingId is required.' }, { status: 400 });
    }

    const windowMinutes = Math.min(180, Math.max(5, Number(body?.windowMinutes ?? 20) || 20));
    const lateGraceMinutes = Math.min(windowMinutes, Math.max(1, Number(body?.lateGraceMinutes ?? 10) || 10));
    const now = Date.now();
    const payload = {
      meetingId,
      meetingTitle: meetingTitle.slice(0, 120),
      issuedAt: now,
      expiresAt: now + windowMinutes * 60_000,
      lateAfter: now + lateGraceMinutes * 60_000,
      nonce: crypto.randomBytes(8).toString('hex'),
    };

    const qrToken = signMeetingQrToken(payload);
    return NextResponse.json({
      ok: true,
      qrToken,
      expiresAt: new Date(payload.expiresAt).toISOString(),
      lateAfter: new Date(payload.lateAfter).toISOString(),
    });
  } catch (err) {
    if (err instanceof GatewayError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to issue QR attendance token.' }, { status: 500 });
  }
}

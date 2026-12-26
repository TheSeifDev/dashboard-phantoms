import 'server-only';
import crypto from 'node:crypto';

export interface QrAttendancePayload {
  meetingId: string;
  meetingTitle: string;
  issuedAt: number;
  expiresAt: number;
  lateAfter: number;
  nonce: string;
}

const usedCheckins = new Map<string, { academicId: string; status: 'present' | 'late'; checkedInAt: string }>();

function signingSecret(): string {
  return (
    process.env.PHANTOMS_QR_SECRET ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    'phantoms-ephemeral-qr-secret'
  );
}

export function signMeetingQrToken(payload: QrAttendancePayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', signingSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyMeetingQrToken(token: string):
  | { ok: true; payload: QrAttendancePayload }
  | { ok: false; error: string; status: number } {
  const parts = token.trim().split('.');
  if (parts.length !== 2) {
    return { ok: false, error: 'Invalid QR attendance token format.', status: 400 };
  }
  const [encoded, sig] = parts;
  const expected = crypto
    .createHmac('sha256', signingSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, error: 'QR attendance signature verification failed.', status: 403 };
  }

  let parsed: QrAttendancePayload;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as QrAttendancePayload;
  } catch {
    return { ok: false, error: 'Malformed QR attendance payload.', status: 400 };
  }

  const now = Date.now();
  if (!parsed.meetingId || typeof parsed.expiresAt !== 'number') {
    return { ok: false, error: 'Incomplete QR attendance payload.', status: 400 };
  }
  if (now > parsed.expiresAt) {
    return { ok: false, error: 'This meeting QR code has expired.', status: 410 };
  }
  return { ok: true, payload: parsed };
}

export function recordCheckedInMember(
  meetingId: string,
  memberId: number,
  academicId: string,
  status: 'present' | 'late',
  checkedInAt: string,
): { duplicate: boolean } {
  const key = `${meetingId}:${memberId}`;
  if (usedCheckins.has(key)) {
    return { duplicate: true };
  }
  usedCheckins.set(key, { academicId, status, checkedInAt });
  if (usedCheckins.size > 10_000) {
    const first = usedCheckins.keys().next().value;
    if (first) usedCheckins.delete(first);
  }
  return { duplicate: false };
}

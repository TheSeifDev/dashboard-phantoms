import 'server-only';
import { GatewayError, rpc, uuid } from './gateway';

/**
 * Academic-ID attendance.
 *
 * The member QR payload is ONLY the member's normalized academic ID (static, never
 * expires). The academic ID is an identifier, not a credential: every resolve and
 * every record is authorized and validated server-side against the signed-in
 * organizer's `members` admin permission and the live meetings/members tables.
 */

export const ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'excused'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const ATTENDANCE_METHODS = ['scan', 'manual', 'offline_scan', 'offline_manual'] as const;
export type AttendanceMethod = (typeof ATTENDANCE_METHODS)[number];

export type AttendanceRecord = {
  status: AttendanceStatus;
  method: AttendanceMethod | null;
  source: 'online' | 'offline' | null;
  markedAt: string | null;
};

export type AttendanceMember = {
  memberId: number;
  fullName: string;
  academicNumber: string | null;
  normalizedAcademicId: string;
  github: string | null;
  teams: string[];
  expected: boolean | null;
  attendance: AttendanceRecord | null;
};

export type ResolveResult =
  | { status: 'ok' | 'cancelled'; meeting: { id: number; status: string }; member: AttendanceMember }
  | { status: 'invalid_code' }
  | { status: 'not_found'; code: string }
  | { status: 'meeting_not_found' };

export type RecordResult =
  | {
      status: 'recorded' | 'duplicate';
      recordedStatus: AttendanceStatus;
      memberId: number;
      verified: true;
      markedAt: string | null;
      source: 'online' | 'offline';
      member: { memberId: number; fullName: string; academicNumber: string | null };
    }
  | {
      status: 'conflict';
      reason: 'existing_record' | 'idempotency_conflict';
      attendance: AttendanceRecord;
      member: { memberId: number; fullName: string; academicNumber: string | null } | null;
    };

export type RosterResult = {
  meeting: {
    id: number;
    title: string;
    mode: string;
    startsAt: string | null;
    location: string | null;
    status: string;
  };
  members: AttendanceMember[];
  expected: number;
  present: number;
};

/** Same normalization the legacy Vite QR used: uppercase A-Z0-9 only. */
export function normalizeAcademicId(value: unknown): string {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mapRecord(raw: unknown): AttendanceRecord | null {
  const a = obj(raw);
  if (!a.status) return null;
  const status = str(a.status) as AttendanceStatus;
  return {
    status: ATTENDANCE_STATUSES.includes(status) ? status : 'present',
    method: (str(a.method) || null) as AttendanceMethod | null,
    source: a.source === 'offline' ? 'offline' : a.source === 'online' ? 'online' : null,
    markedAt: a.marked_at ? new Date(str(a.marked_at)).toISOString() : null,
  };
}

export function mapMember(raw: unknown): AttendanceMember {
  const m = obj(raw);
  const teams = Array.isArray(m.teams) ? m.teams.map((t) => str(t)).filter(Boolean) : [];
  return {
    memberId: Number(m.member_id),
    fullName: str(m.full_name) || `#${str(m.member_id)}`,
    academicNumber: m.academic_number ? str(m.academic_number) : null,
    normalizedAcademicId: str(m.normalized_academic_id) || normalizeAcademicId(m.academic_number),
    github: m.github ? str(m.github) : null,
    teams,
    expected: typeof m.expected === 'boolean' ? m.expected : null,
    attendance: mapRecord(m.attendance),
  };
}

export function parseMeetingId(raw: unknown): number {
  const value = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new GatewayError(400, 'Invalid meeting.');
  }
  return value;
}

export function parseMemberId(raw: unknown): number {
  const value = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new GatewayError(400, 'Invalid member.');
  }
  return value;
}

export function parseStatus(raw: unknown): AttendanceStatus {
  const value = str(raw).trim().toLowerCase() as AttendanceStatus;
  if (!ATTENDANCE_STATUSES.includes(value)) throw new GatewayError(400, 'Invalid attendance status.');
  return value;
}

export function parseMethod(raw: unknown): AttendanceMethod {
  const value = str(raw).trim().toLowerCase() as AttendanceMethod;
  if (!ATTENDANCE_METHODS.includes(value)) throw new GatewayError(400, 'Invalid attendance method.');
  return value;
}

export function parseClientRef(raw: unknown): string {
  const value = str(raw).trim();
  if (!uuid.test(value)) throw new GatewayError(400, 'Invalid idempotency key.');
  return value;
}

/** Accepts an ISO timestamp from the device clock; the RPC clamps future values. */
export function parseMarkedAt(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const date = new Date(str(raw));
  if (Number.isNaN(date.getTime())) throw new GatewayError(400, 'Invalid timestamp.');
  return date.toISOString();
}

export async function resolveAttendance(
  token: string,
  meetingId: number,
  code: string,
): Promise<ResolveResult> {
  const normalized = normalizeAcademicId(code).slice(0, 32);
  const raw = obj(await rpc('admin_resolve_attendance', { p_meeting_id: meetingId, p_code: normalized }, token));
  const status = str(raw.status);
  if (status === 'ok' || status === 'cancelled') {
    const meeting = obj(raw.meeting);
    return {
      status,
      meeting: { id: Number(meeting.id), status: str(meeting.status) },
      member: mapMember(raw.member),
    };
  }
  if (status === 'invalid_code') return { status: 'invalid_code' };
  if (status === 'not_found') return { status: 'not_found', code: str(raw.code) || normalized };
  return { status: 'meeting_not_found' };
}

export async function recordAttendance(
  token: string,
  input: {
    meetingId: number;
    memberId: number;
    status: AttendanceStatus;
    method: AttendanceMethod;
    clientRef: string;
    markedAt: string | null;
    code: string | null;
  },
): Promise<RecordResult> {
  const raw = obj(
    await rpc(
      'admin_record_attendance',
      {
        p_meeting_id: input.meetingId,
        p_member_id: input.memberId,
        p_status: input.status,
        p_method: input.method,
        p_client_ref: input.clientRef,
        p_marked_at: input.markedAt,
        p_code: input.code ? normalizeAcademicId(input.code) : null,
      },
      token,
    ),
  );
  const status = str(raw.status);
  if (status === 'conflict') {
    const member = obj(raw.member);
    return {
      status: 'conflict',
      reason: str(raw.reason) === 'idempotency_conflict' ? 'idempotency_conflict' : 'existing_record',
      attendance: mapRecord(raw.attendance) ?? { status: 'present', method: null, source: null, markedAt: null },
      member: member.member_id
        ? {
            memberId: Number(member.member_id),
            fullName: str(member.full_name),
            academicNumber: member.academic_number ? str(member.academic_number) : null,
          }
        : null,
    };
  }
  const member = obj(raw.member);
  const recorded = str(raw.recorded_status) as AttendanceStatus;
  return {
    status: status === 'duplicate' ? 'duplicate' : 'recorded',
    recordedStatus: ATTENDANCE_STATUSES.includes(recorded) ? recorded : input.status,
    memberId: Number(raw.member_id ?? input.memberId),
    verified: true,
    markedAt: raw.marked_at ? new Date(str(raw.marked_at)).toISOString() : input.markedAt,
    source: str(raw.source) === 'offline' ? 'offline' : 'online',
    member: {
      memberId: Number(member.member_id ?? input.memberId),
      fullName: str(member.full_name) || `#${input.memberId}`,
      academicNumber: member.academic_number ? str(member.academic_number) : null,
    },
  };
}

export async function meetingRoster(token: string, meetingId: number): Promise<RosterResult> {
  const raw = obj(await rpc('admin_meeting_roster', { p_meeting_id: meetingId }, token));
  const meeting = obj(raw.meeting);
  return {
    meeting: {
      id: Number(meeting.id),
      title: str(meeting.title),
      mode: str(meeting.mode),
      startsAt: meeting.starts_at ? new Date(str(meeting.starts_at)).toISOString() : null,
      location: meeting.location ? str(meeting.location) : null,
      status: str(meeting.status),
    },
    members: Array.isArray(raw.members) ? raw.members.map(mapMember) : [],
    expected: Number(raw.expected ?? 0),
    present: Number(raw.present ?? 0),
  };
}

export async function memberAttendanceCard(token: string): Promise<AttendanceMember> {
  return mapMember(await rpc('member_attendance_card', {}, token));
}

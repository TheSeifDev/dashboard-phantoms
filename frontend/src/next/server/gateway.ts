import 'server-only';
import { cookies } from 'next/headers';
import type { TaskDetailRecord } from '../../../../packages/api/src/task-commands.ts';
import { asInstant } from '../../../../packages/domain/src/date-time.ts';
import type { WorkspaceRef } from '../../../../packages/domain/src/workspaces.ts';

export class GatewayError extends Error {
  constructor(
    public status: number,
    public userMessage?: string,
  ) {
    super(userMessage ?? 'Request failed');
  }
}

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function supabaseConfig(): { base: string; key: string } {
  const base = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  if (!base || !key) throw new GatewayError(503, 'Database configuration is unavailable.');
  return { base, key };
}

export function workspaceFromPath(kind: string, teamId?: string): WorkspaceRef {
  if (kind === 'member' || kind === 'admin') return { kind };
  if (kind === 'team' && teamId && uuid.test(teamId)) return { kind, teamId };
  throw new GatewayError(404);
}

/** Sliding-window in-memory rate limiter for auth & recovery routes. */
const rateBuckets = new Map<string, number[]>();
export function enforceRateLimit(key: string, maxRequests: number, windowMs: number) {
  const now = Date.now();
  const cutoff = now - windowMs;
  const recent = (rateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= maxRequests) {
    rateBuckets.set(key, recent);
    throw new GatewayError(429, 'Too many attempts. Please wait a moment and try again.');
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  if (rateBuckets.size > 5000) {
    for (const [k, stamps] of rateBuckets) {
      if (!stamps.some((ts) => ts > cutoff)) rateBuckets.delete(k);
    }
  }
}

export function clientKey(request: Request, scope: string): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = request.headers.get('x-real-ip')?.trim();
  return `${scope}:${forwarded || realIp || 'local'}`;
}

export function requireSameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) throw new GatewayError(403, 'Missing request origin.');
  const allowed = new Set<string>();
  const configured = process.env.PHANTOMS_APP_ORIGIN;
  if (configured) {
    for (const entry of configured.split(',')) {
      const trimmed = entry.trim();
      if (trimmed) {
        try {
          allowed.add(new URL(trimmed).origin);
        } catch {
          // Ignore malformed entry
        }
      }
    }
  }
  if (process.env.VERCEL_URL) {
    allowed.add(`https://${process.env.VERCEL_URL.replace(/^https?:\/\//, '')}`);
  }
  if (process.env.VERCEL_BRANCH_URL) {
    allowed.add(`https://${process.env.VERCEL_BRANCH_URL.replace(/^https?:\/\//, '')}`);
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    allowed.add(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.replace(/^https?:\/\//, '')}`);
  }
  if (allowed.size === 0 || process.env.NODE_ENV !== 'production') {
    try {
      allowed.add(new URL(request.url).origin);
    } catch {
      // Ignore
    }
  }
  if (!allowed.has(origin)) {
    throw new GatewayError(403, 'Cross-origin request rejected.');
  }
}

export async function rawSessionToken(): Promise<string | null> {
  return (await cookies()).get('phantoms_access')?.value ?? null;
}

export async function sessionToken(): Promise<string> {
  const token = await rawSessionToken();
  if (!token) throw new GatewayError(401, 'Sign in required.');
  const access = (await rpc('get_member_password_access', {}, token)) as {
    must_change_password?: boolean;
  } | null;
  if (access?.must_change_password) {
    throw new GatewayError(403, 'Password update required before continuing.');
  }
  return token;
}

export async function rpc(name: string, args: object, token: string): Promise<unknown> {
  const { base, key } = supabaseConfig();
  const response = await fetch(`${base}/rest/v1/rpc/${name}`, {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
    headers: {
      apikey: key,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as {
      code?: string;
      message?: string;
    };
    const status = error.message?.includes('MEMBER_SESSION_REQUIRED')
      ? 401
      : error.code === '42501'
        ? 403
        : error.code === 'P0002'
          ? 404
          : ['40001', '23505'].includes(error.code ?? '')
            ? 409
            : response.status === 401
              ? 401
              : 400;
    throw new GatewayError(status);
  }
  return response.json();
}

export async function restSelect<T = Record<string, unknown>>(
  table: string,
  columns: string,
  token: string,
  params?: Record<string, string>,
): Promise<T[]> {
  const { base, key } = supabaseConfig();
  const query = new URLSearchParams({ select: columns, limit: '500', ...params });
  const response = await fetch(`${base}/rest/v1/${table}?${query}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
    headers: { apikey: key, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new GatewayError(response.status === 401 ? 401 : response.status === 403 ? 403 : 400);
  }
  const data = (await response.json()) as unknown;
  return Array.isArray(data) ? (data as T[]) : [];
}

interface DetailRow {
  task: {
    id: string;
    team_id: string | null;
    title: string;
    description: string;
    deadline: string | null;
    points: number;
    edit_version: number;
  };
  assignment: {
    id: string;
    task_id: string;
    member_id: number;
    state: TaskDetailRecord['assignment']['state'];
    version: number;
  };
  submissions: Array<{
    id: string;
    assignment_id: string;
    submitted_at: string;
    note: string;
    url: string | null;
  }>;
  reviews: Array<{
    id: string;
    submission_id: string;
    reviewer_id: string;
    decision: TaskDetailRecord['reviews'][number]['decision'];
    feedback: string;
    reviewed_at: string;
  }>;
  events: Array<{
    id: string;
    type: TaskDetailRecord['events'][number]['type'];
    task_id: string;
    assignment_id: string;
    member_id: number;
    occurred_at: string;
  }>;
}

export async function taskDetail(
  id: string,
  workspace: WorkspaceRef,
): Promise<TaskDetailRecord & { editVersion: number }> {
  if (!uuid.test(id)) throw new GatewayError(404);
  const row = (await rpc(
    'work_task_detail',
    { p_assignment: id, p_workspace: workspace.kind, p_team: workspace.teamId ?? null },
    await sessionToken(),
  )) as DetailRow;
  return {
    editVersion: row.task.edit_version,
    task: {
      id: row.task.id,
      teamId: row.task.team_id,
      title: row.task.title,
      description: row.task.description,
      deadline: row.task.deadline ? asInstant(new Date(row.task.deadline).toISOString()) : null,
      points: row.task.points,
    },
    assignment: {
      id: row.assignment.id,
      taskId: row.assignment.task_id,
      memberId: row.assignment.member_id,
      state: row.assignment.state,
      version: row.assignment.version,
    },
    submissions: row.submissions.map((s) => ({
      id: s.id,
      assignmentId: s.assignment_id,
      submittedAt: asInstant(new Date(s.submitted_at).toISOString()),
      note: s.note,
      url: s.url,
    })),
    reviews: row.reviews.map((r) => ({
      id: r.id,
      submissionId: r.submission_id,
      reviewerId: r.reviewer_id,
      decision: r.decision,
      feedback: r.feedback,
      reviewedAt: asInstant(new Date(r.reviewed_at).toISOString()),
    })),
    events: row.events.map((e) => ({
      id: e.id,
      type: e.type,
      taskId: e.task_id,
      assignmentId: e.assignment_id,
      memberId: e.member_id,
      at: asInstant(new Date(e.occurred_at).toISOString()),
    })),
    latestSubmissionId: row.submissions.at(-1)?.id ?? null,
  };
}

export function failure(error: unknown): Response {
  const status = error instanceof GatewayError ? error.status : 500;
  const message =
    error instanceof GatewayError && error.userMessage
      ? error.userMessage
      : status === 401
        ? 'Your session has expired. Please sign in again.'
        : status === 403
          ? 'You do not have permission to perform this action.'
          : status === 409
            ? 'This record was updated elsewhere. Refresh and try again.'
            : status === 429
              ? 'Too many requests. Please wait a moment and try again.'
              : 'Request could not be completed.';
  return Response.json(
    { error: message },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
}

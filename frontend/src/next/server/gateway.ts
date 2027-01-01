import 'server-only';
import crypto from 'node:crypto';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { asInstant } from '../../../../packages/domain/src/date-time.ts';
import type { WorkspaceRef } from '../../../../packages/domain/src/workspaces.ts';
import { checkSameOrigin } from './origin';
import { groupItems, normalizeAssignment } from '../tasks/canonical';
import type { CanonicalTaskDetail } from './tasks-types';
import { normalizeGithubHandle } from './github';

export class GatewayError extends Error {
  constructor(
    public status: number,
    public userMessage?: string,
    public meta?: { operation?: string; code?: string | null; correlationId?: string },
  ) {
    super(userMessage ?? 'Request failed');
  }
}

export function isAuthError(error: unknown): boolean {
  return error instanceof GatewayError && (error.status === 401 || error.status === 403);
}

export function logServerLoaderError(context: {
  route: string;
  loader: string;
  operation: string;
  error: unknown;
}) {
  const status = context.error instanceof GatewayError ? context.error.status : 500;
  const code = context.error instanceof GatewayError ? (context.error.meta?.code ?? null) : null;
  const correlationId =
    (context.error instanceof GatewayError && context.error.meta?.correlationId) ||
    crypto.randomUUID().slice(0, 12);
  console.error('[PHANTOMS ServerLoader]', {
    route: context.route,
    loader: context.loader,
    operation: context.operation,
    status,
    code,
    correlationId,
  });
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
  const result = checkSameOrigin(request, process.env);
  if (!result.ok) {
    throw new GatewayError(
      403,
      result.reason === 'missing' ? 'Missing request origin.' : 'Cross-origin request rejected.',
    );
  }
}

export async function rawSessionToken(): Promise<string | null> {
  return (await cookies()).get('phantoms_access')?.value ?? null;
}

export const getMemberPasswordAccess = cache(async (token: string) => {
  return (await rpc('get_member_password_access', {}, token)) as {
    active?: boolean;
    email?: string;
    member_id?: number;
    must_change_password?: boolean;
  } | null;
});

export const sessionToken = cache(async (): Promise<string> => {
  const token = await rawSessionToken();
  if (!token) throw new GatewayError(401, 'Sign in required.');
  const access = await getMemberPasswordAccess(token);
  if (access?.must_change_password) {
    throw new GatewayError(403, 'Password update required before continuing.');
  }
  return token;
});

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
    const message = error.message ?? '';
    const status = message.includes('MEMBER_SESSION_REQUIRED')
      ? 401
      : error.code === '42501' || /(ADMIN|MEMBER)_SCOPE_REQUIRED/.test(message)
        ? 403
        : error.code === 'P0002'
          ? 404
          : ['40001', '23505'].includes(error.code ?? '')
            ? 409
            : response.status === 401
              ? 401
              : 400;
    const correlationId = crypto.randomUUID().slice(0, 12);
    console.error('[PHANTOMS Gateway]', {
      kind: 'rpc',
      operation: `rpc:${name}`,
      status,
      code: error.code ?? null,
      correlationId,
    });
    throw new GatewayError(status, undefined, {
      operation: `rpc:${name}`,
      code: error.code ?? null,
      correlationId,
    });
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
    const status = response.status === 401 ? 401 : response.status === 403 ? 403 : 400;
    const correlationId = crypto.randomUUID().slice(0, 12);
    const error = (await response.json().catch(() => ({}))) as { code?: string };
    console.error('[PHANTOMS Gateway]', {
      kind: 'rest',
      operation: `rest:${table}`,
      status,
      code: error.code ?? null,
      correlationId,
    });
    throw new GatewayError(status, undefined, {
      operation: `rest:${table}`,
      code: error.code ?? null,
      correlationId,
    });
  }
  const data = (await response.json()) as unknown;
  return Array.isArray(data) ? (data as T[]) : [];
}

type JsonRecord = Record<string, unknown>;
type DetailAssignmentRow = {
  id: string;
  task_id: string;
  member_id: number | null;
  memberName?: string;
  latestSubmissionId?: string | null;
  latest_submission_id?: string | null;
  state: string;
  version: number;
};
type DetailRow = {
  task: JsonRecord;
  assignment?: DetailAssignmentRow | null;
  assignments?: DetailAssignmentRow[];
  creator?: JsonRecord | null;
  teamName?: string | null;
  scope?: JsonRecord;
  collaborators?: unknown[];
  reviewers?: unknown[];
  submissions?: unknown[];
  reviews?: unknown[];
  events?: unknown[];
  edits?: unknown[];
  audit?: unknown[];
  scoreEvents?: unknown[];
  scoreImpact?: number;
};

function detailRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}
function detailRows(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object' && !Array.isArray(item)) : [];
}
function detailText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
function detailNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function detailInstant(value: unknown): string {
  const date = new Date(typeof value === 'string' || typeof value === 'number' ? value : Number.NaN);
  return Number.isFinite(date.getTime()) ? asInstant(date.toISOString()) : asInstant(new Date(0).toISOString());
}

function detailMemberNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
  return null;
}

async function detailGithubAvatars(token: string): Promise<Map<number, string>> {
  try {
    const year = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric' }).format(new Date()));
    const insight = await rpc('get_member_team_insights', { p_year: year }, token);
    if (!insight || typeof insight !== 'object' || Array.isArray(insight)) return new Map();
    const roster = (insight as { roster?: unknown }).roster;
    if (!Array.isArray(roster)) return new Map();
    const result = new Map<number, string>();
    for (const entry of roster) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const row = entry as Record<string, unknown>;
      const memberId = detailMemberNumber(row.member_id);
      const handle = normalizeGithubHandle(row.github_handle);
      if (memberId !== null && handle) result.set(memberId, `https://github.com/${encodeURIComponent(handle)}.png?size=80`);
    }
    return result;
  } catch {
    return new Map();
  }
}

function enrichDetailPeople(value: unknown, avatars: Map<number, string>): unknown[] {
  if (!Array.isArray(value)) return [];
  return value.map((person) => {
    if (!person || typeof person !== 'object' || Array.isArray(person)) return person;
    const row = person as JsonRecord;
    const memberId = detailMemberNumber(row.memberId ?? row.member_id ?? row.id);
    const avatar = memberId !== null ? avatars.get(memberId) : undefined;
    return avatar && !row.avatarUrl && !row.avatar_url ? { ...row, avatarUrl: avatar } : row;
  });
}

export async function taskDetail(
  id: string,
  workspace: WorkspaceRef,
): Promise<CanonicalTaskDetail> {
  let decodedId = id;
  try {
    decodedId = decodeURIComponent(id);
  } catch {
    throw new GatewayError(404);
  }
  const token = await sessionToken();
  if (!uuid.test(decodedId)) {
    if (!/^legacy:[0-9]+:[0-9]+$/.test(decodedId)) throw new GatewayError(404);
    const rows = detailRows(await rpc(
      'work_canonical_task_assignments_v2',
      { p_workspace: workspace.kind, p_team: workspace.teamId ?? null },
      token,
    ));
    const now = new Date();
    const assignments = rows.map((row) => normalizeAssignment(row, now));
    const sourceAssignment = assignments.find((assignment) => assignment.assignmentId === decodedId && assignment.source === 'legacy');
    const taskGroup = sourceAssignment && groupItems(assignments).find((group) => group.source === 'legacy' && group.taskId === sourceAssignment.taskId);
    if (!sourceAssignment || !taskGroup) throw new GatewayError(404);
    const legacySubmissions = taskGroup.assignments
      .filter((item) => Boolean(item.submissionUrl || item.note))
      .map((item) => ({
        id: `${item.assignmentId}:submission`,
        assignmentId: item.assignmentId,
        submittedAt: detailInstant(item.updatedAt ?? item.createdAt),
        note: item.note ?? '',
        url: item.submissionUrl,
      }));
    const legacyEvents: CanonicalTaskDetail['events'] = [];
    if (taskGroup.createdAt) {
      legacyEvents.push({
        id: `${taskGroup.taskId}:created`,
        type: 'task_assigned',
        taskId: taskGroup.taskId,
        assignmentId: sourceAssignment.assignmentId,
        memberId: sourceAssignment.memberId,
        memberName: sourceAssignment.memberName,
        actorId: null,
        actorName: null,
        actorRole: null,
        previousStatus: null,
        nextStatus: 'assigned',
        deadlineState: sourceAssignment.overdue ? 'overdue' : sourceAssignment.deadline ? 'on_time' : 'no_deadline',
        at: detailInstant(taskGroup.createdAt),
        detail: 'Historical task record preserved from legacy tasks table.',
      });
    }
    if (sourceAssignment.updatedAt && sourceAssignment.state !== 'assigned') {
      const typeByState: Record<string, string> = {
        in_progress: 'task_started',
        submitted: 'task_submitted',
        under_review: 'task_review_started',
        changes_requested: 'task_revision_requested',
        approved: 'task_approved',
        rejected: 'task_rejected',
      };
      legacyEvents.push({
        id: `${sourceAssignment.assignmentId}:status`,
        type: typeByState[sourceAssignment.state] ?? 'task_event',
        taskId: taskGroup.taskId,
        assignmentId: sourceAssignment.assignmentId,
        memberId: sourceAssignment.memberId,
        memberName: sourceAssignment.memberName,
        actorId: null,
        actorName: sourceAssignment.memberName,
        actorRole: 'member',
        previousStatus: 'assigned',
        nextStatus: sourceAssignment.state,
        deadlineState: sourceAssignment.overdue ? 'overdue' : sourceAssignment.deadline ? 'on_time' : 'no_deadline',
        at: detailInstant(sourceAssignment.updatedAt),
        detail: sourceAssignment.note ?? `Historical tracking status: ${sourceAssignment.rawState}`,
      });
    }
    return {
      task: { ...taskGroup, editVersion: 0 },
      assignment: {
        id: sourceAssignment.assignmentId,
        taskId: sourceAssignment.taskId,
        memberId: sourceAssignment.memberId,
        state: sourceAssignment.state,
        version: sourceAssignment.version ?? 0,
      },
      permissions: {
        viewerMemberId: workspace.kind === 'member' ? sourceAssignment.memberId : null,
        isAssignee: workspace.kind === 'member' && sourceAssignment.memberId !== null,
        isCollaborator: false,
        isReviewer: false,
        isManager: workspace.kind !== 'member',
      },
      submissions: legacySubmissions,
      reviews: [],
      events: legacyEvents,
      edits: [],
      scoreEvents: [],
      latestSubmissionId: legacySubmissions.find((s) => s.assignmentId === sourceAssignment.assignmentId)?.id ?? null,
    };
  }
  const row = (await rpc(
    'work_task_detail_v2',
    { p_assignment: decodedId, p_workspace: workspace.kind, p_team: workspace.teamId ?? null },
    token,
  )) as DetailRow;
  const githubAvatars = await detailGithubAvatars(token);
  const taskRow = detailRecord(row.task);
  const sourceAssignment = row.assignment ?? null;
  const permissions = detailRecord(row.scope);
  const collaboratorOnlyView = workspace.kind === 'member'
    && permissions.isCollaborator === true
    && permissions.isAssignee !== true
    && sourceAssignment === null;
  const creator = detailRecord(row.creator ?? taskRow.creator);
  const visibleAssignmentRows = collaboratorOnlyView
    ? []
    : Array.isArray(row.assignments) && row.assignments.length > 0
      ? detailRows(row.assignments)
      : sourceAssignment ? [sourceAssignment as unknown as JsonRecord] : [];
  const now = new Date();
  const assignmentRows = visibleAssignmentRows.map((assignment) => normalizeAssignment({
    source: 'work',
    assignmentId: assignment.id,
    taskId: taskRow.id,
    title: taskRow.title,
    description: taskRow.description,
    teamId: taskRow.team_id,
    teamName: row.teamName,
    state: assignment.state,
    deadline: taskRow.deadline,
    points: taskRow.points,
    bonus: taskRow.bonus,
    minus: taskRow.minus,
    memberId: assignment.member_id,
    memberName: assignment.memberName,
    memberAvatarUrl: assignment.memberAvatarUrl
      ?? assignment.member_avatar_url
      ?? (detailMemberNumber(assignment.member_id) !== null ? githubAvatars.get(detailMemberNumber(assignment.member_id) as number) : null),
    createdAt: taskRow.created_at,
    updatedAt: taskRow.updated_at,
    taskUpdatedAt: taskRow.updated_at,
    priority: taskRow.priority,
    category: taskRow.category,
    scope: taskRow.scope,
    reference: taskRow.reference,
    creator,
    collaborators: enrichDetailPeople(row.collaborators, githubAvatars),
    reviewers: enrichDetailPeople(row.reviewers, githubAvatars),
  }, now));
  const safeCollaboratorRow = normalizeAssignment({
    source: 'work', assignmentId: decodedId, taskId: taskRow.id, title: taskRow.title,
    description: taskRow.description, teamId: taskRow.team_id, teamName: row.teamName,
    state: 'unknown', deadline: taskRow.deadline, points: taskRow.points, bonus: taskRow.bonus,
    minus: taskRow.minus, scoreImpact: 0, memberId: null, memberName: null,
    createdAt: taskRow.created_at, updatedAt: taskRow.updated_at, taskUpdatedAt: taskRow.updated_at, priority: taskRow.priority,
    category: taskRow.category, scope: taskRow.scope, reference: taskRow.reference,
    creator, collaborators: enrichDetailPeople(row.collaborators, githubAvatars), reviewers: enrichDetailPeople(row.reviewers, githubAvatars),
  }, now);
  const taskGroupSeed = groupItems(collaboratorOnlyView ? [safeCollaboratorRow] : assignmentRows)[0];
  const taskGroup = taskGroupSeed && collaboratorOnlyView
    ? { ...taskGroupSeed, assignments: [], assignedMembers: [], progress: 0, scoreImpact: 0, actionable: false }
    : taskGroupSeed;
  if (!taskGroup) throw new GatewayError(502, 'Task detail is malformed.');
  const canonicalSourceAssignment = assignmentRows.find((assignment) => assignment.assignmentId === sourceAssignment?.id);
  const reviewerRows = detailRows(row.reviewers);
  const reviewerNameById = new Map(reviewerRows.map((reviewer) => [
    String(reviewer.id ?? ''), detailText(reviewer.name),
  ]));
  const submissions = detailRows(row.submissions);
  const latestSourceSubmission = (collaboratorOnlyView ? [] : submissions)
    .filter((submission) => String(submission.assignment_id ?? submission.assignmentId ?? '') === (sourceAssignment?.id ?? ''))
    .sort((a, b) => (detailNumber(a.version) ?? 0) - (detailNumber(b.version) ?? 0))
    .at(-1);
  const events = (collaboratorOnlyView ? [] : detailRows(row.events)).map((event) => {
    const meta = detailRecord(event.metadata);
    return {
      id: String(event.id ?? ''),
      type: String(event.type ?? 'task_event'),
      taskId: String(event.task_id ?? taskRow.id),
      assignmentId: detailText(event.assignment_id),
      memberId: detailNumber(event.member_id),
      memberName: detailText(event.memberName ?? event.member_name),
      actorId: detailText(event.actor_id),
      actorName: detailText(event.actorName ?? event.actor_name),
      actorRole: detailText(event.actorRole ?? meta.actorRole),
      previousStatus: detailText(meta.previousStatus),
      nextStatus: detailText(meta.nextStatus),
      bonus: detailNumber(meta.bonus) ?? 0,
      minus: detailNumber(meta.minus) ?? 0,
      deadlineState: detailText(meta.deadlineState),
      occurredAtCairo: detailText(meta.occurredAtCairo),
      at: detailInstant(event.occurred_at),
      detail: detailText(event.detail) ?? detailText(meta.note),
    };
  });
  const audit = (collaboratorOnlyView ? [] : detailRows(row.audit)).map((event) => {
    const details = detailRecord(event.details);
    return {
      id: String(event.id ?? ''),
      type: String(event.action ?? 'task_audit'),
      taskId: String(event.task_id ?? taskRow.id),
      assignmentId: detailText(event.assignment_id),
      memberId: detailNumber(event.memberId ?? event.member_id),
      memberName: detailText(event.memberName ?? event.member_name),
      actorId: detailText(event.actor_id),
      actorName: detailText(event.actorName ?? event.actor_name),
      actorRole: detailText(event.actorRole ?? details.actorRole),
      previousStatus: detailText(details.previousStatus),
      nextStatus: detailText(details.nextStatus),
      bonus: detailNumber(details.bonus) ?? 0,
      minus: detailNumber(details.minus) ?? 0,
      at: detailInstant(event.occurred_at),
      detail: detailText(event.detail) ?? detailText(details.note) ?? detailText(details.feedback) ?? detailText(details.reason),
    };
  });
  const rawScoreEvents = collaboratorOnlyView ? [] : detailRows(row.scoreEvents);
  return {
    task: {
      ...taskGroup,
      id: String(taskRow.id),
      title: String(taskRow.title ?? 'Task'),
      description: detailText(taskRow.description),
      teamId: detailText(taskRow.team_id),
      createdAt: detailText(taskRow.created_at),
      updatedAt: detailText(taskRow.updated_at),
      createdById: detailText(creator.id ?? taskRow.created_by),
      createdByName: detailText(creator.name),
      deadline: taskRow.deadline ? detailInstant(taskRow.deadline) : null,
      points: detailNumber(taskRow.points) ?? 0,
      bonus: detailNumber(taskRow.bonus) ?? 0,
      minus: detailNumber(taskRow.minus) ?? 0,
      priority: taskRow.priority === 'low' || taskRow.priority === 'high' || taskRow.priority === 'urgent' ? taskRow.priority : 'normal',
      category: detailText(taskRow.category),
      assignmentScope: taskRow.scope === 'global' || taskRow.scope === 'team' || taskRow.scope === 'members' ? taskRow.scope : 'global',
      reference: taskGroup.reference,
      scoreImpact: collaboratorOnlyView ? 0 : detailNumber(row.scoreImpact) ?? taskGroup.scoreImpact,
      editVersion: detailNumber(taskRow.edit_version) ?? 0,
    },
    assignment: {
      id: sourceAssignment?.id ?? decodedId,
      taskId: sourceAssignment?.task_id ?? String(taskRow.id ?? ''),
      memberId: sourceAssignment?.member_id ?? null,
      state: canonicalSourceAssignment?.state ?? 'unknown',
      version: sourceAssignment?.version ?? 0,
    },
    permissions: {
      viewerMemberId: detailNumber(permissions.viewerMemberId),
      isAssignee: permissions.isAssignee === true,
      isCollaborator: permissions.isCollaborator === true,
      isReviewer: permissions.isReviewer === true,
      isManager: permissions.isManager === true,
    },
    submissions: (collaboratorOnlyView ? [] : submissions).map((submission) => ({
      id: String(submission.id ?? ''),
      assignmentId: String(submission.assignment_id ?? ''),
      submittedAt: detailInstant(submission.submitted_at),
      note: detailText(submission.note) ?? '',
      url: detailText(submission.url),
    })),
    reviews: (collaboratorOnlyView ? [] : detailRows(row.reviews)).map((review) => ({
      id: String(review.id ?? ''),
      submissionId: String(review.submission_id ?? ''),
      reviewerId: String(review.reviewer_id ?? ''),
      reviewerName: detailText(review.reviewerName) ?? reviewerNameById.get(String(review.reviewer_id ?? '')) ?? null,
      reviewerRole: detailText(review.reviewerRole),
      decision:
        review.decision === 'approved' || review.decision === 'rejected' || review.decision === 'changes_requested'
          ? review.decision
          : 'revision_requested',
      feedback: detailText(review.feedback) ?? '',
      reviewedAt: detailInstant(review.reviewed_at),
    })),
    events: [...events, ...audit].sort((a, b) => a.at.localeCompare(b.at)),
    edits: (collaboratorOnlyView ? [] : detailRows(row.edits)).map((edit) => ({
      id: String(edit.id ?? ''),
      version: detailNumber(edit.version) ?? 0,
      actorId: String(edit.actor_id ?? ''),
      actorName: detailText(edit.actorName ?? edit.actor_name),
      previousValues: detailRecord(edit.previous_values),
      newValues: detailRecord(edit.new_values),
      editedAt: detailInstant(edit.edited_at),
    })),
    scoreEvents: rawScoreEvents.map((event) => ({
      id: String(event.id ?? ''),
      assignmentId: detailText(event.assignmentId ?? event.assignment_id),
      memberId: detailNumber(event.memberId ?? event.member_id) ?? 0,
      points: detailNumber(event.points) ?? 0,
      kind: String(event.type ?? event.event_type ?? 'adjustment'),
      reason: detailText(event.reason),
      actorName: detailText(event.actorName ?? event.actor_name),
      actorRole: detailText(event.actorRole ?? event.actor_role),
      memberName: detailText(event.memberName ?? event.member_name),
      occurredAt: detailInstant(event.occurredAt ?? event.occurred_at),
    })),
    latestSubmissionId: detailText(sourceAssignment?.latestSubmissionId ?? sourceAssignment?.latest_submission_id) ?? detailText(latestSourceSubmission?.id),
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

/** Pure canonical task normalization and grouping shared by server loaders and tests. */
import type {
  CanonicalTaskAssignment,
  CanonicalTaskCounts,
  CanonicalTaskGroup,
  TaskAssignmentScope,
  TaskPerson,
  TaskPriority,
  TaskReference,
  TaskState,
} from '../server/tasks-types';

const TASK_STATES = new Set<TaskState>([
  'assigned', 'started', 'in_progress', 'submitted', 'under_review', 'reviewed',
  'revision_requested', 'changes_requested', 'approved', 'rejected', 'cancelled', 'unknown',
]);
const IN_PROGRESS_STATES = new Set<TaskState>(['started', 'in_progress']);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** UTC instant of 00:00 Africa/Cairo on the next calendar date minus 1ms. */
export function cairoEndOfDay(dateOnly: string): string {
  const [y, m, d] = dateOnly.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(next);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  const floored = Math.floor(next.getTime() / 1000) * 1000;
  return new Date(next.getTime() - (asUtc - floored) - 1).toISOString();
}

export function resolveDeadline(instant: string | null, rawDate: string | null): string | null {
  if (rawDate && DATE_ONLY.test(rawDate)) return cairoEndOfDay(rawDate);
  if (!instant) return null;
  const ms = Date.parse(instant);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function normalizeTaskState(raw: string): TaskState {
  if (raw === 'started') return 'in_progress';
  if (raw === 'submitted') return 'submitted';
  if (raw === 'reviewed' || raw === 'under_review') return 'under_review';
  if (raw === 'revision_requested' || raw === 'changes_requested') return 'changes_requested';
  // Historical legacy rejections are terminal; they are not requests for revision.
  if (raw === 'rejected') return 'rejected';
  return TASK_STATES.has(raw as TaskState) ? (raw as TaskState) : 'unknown';
}

export function isOverdue(deadline: string | null, state: TaskState, now: Date): boolean {
  if (!deadline || state === 'approved' || state === 'rejected' || state === 'cancelled') return false;
  return Date.parse(deadline) < now.getTime();
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}
function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
function object(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch { return null; }
  }
  return null;
}
function safeAvatar(value: unknown): string | null {
  const raw = str(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && ['github.com', 'avatars.githubusercontent.com'].includes(url.hostname)
      ? url.toString()
      : null;
  } catch { return null; }
}
function people(value: unknown): TaskPerson[] {
  let input: unknown = value;
  if (typeof value === 'string') {
    try { input = JSON.parse(value) as unknown; } catch { return []; }
  }
  if (!Array.isArray(input)) return [];
  const result = new Map<string, TaskPerson>();
  for (const item of input) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const memberId = toNumber(row.memberId ?? row.member_id ?? row.id);
    const userId = str(row.userId ?? row.user_id);
    const id = str(row.id) ?? (memberId !== null ? String(memberId) : userId);
    const name = str(row.name ?? row.full_name ?? row.fullName) ?? 'PHANTOMS member';
    if (!id) continue;
    result.set(id, {
      id,
      memberId,
      userId,
      name,
      avatarUrl: safeAvatar(row.avatarUrl ?? row.avatar_url),
      role: str(row.role),
    });
  }
  return [...result.values()];
}
function reference(value: unknown): TaskReference | null {
  const row = object(value);
  if (!row) return null;
  const type = str(row.type ?? row.kind);
  const text = str(row.value ?? row.url ?? row.text);
  if (!text || !['url', 'document', 'file', 'text', 'github', 'figma'].includes(type ?? '')) return null;
  return { type: type as TaskReference['type'], value: text, label: str(row.label) };
}
function priority(value: unknown): TaskPriority {
  return value === 'low' || value === 'high' || value === 'urgent' ? value : 'normal';
}
function assignmentScope(value: unknown, teamId: string | null): TaskAssignmentScope {
  if (value === 'global' || value === 'team' || value === 'members') return value;
  return teamId ? 'team' : 'global';
}

export function normalizeAssignment(row: Record<string, unknown>, now: Date): CanonicalTaskAssignment {
  const rawState = str(row.legacyStatus) ?? str(row.state) ?? 'assigned';
  const state = normalizeTaskState(rawState);
  const deadline = resolveDeadline(str(row.deadline), str(row.deadlineDate));
  const source = row.source === 'work' ? 'work' : 'legacy';
  const assignmentId = String(row.assignmentId ?? '');
  const teamId = str(row.teamId);
  const creator = object(row.creator ?? row.createdBy);
  return {
    key: `${source}:${assignmentId}`,
    source,
    assignmentId,
    taskId: String(row.taskId ?? assignmentId),
    title: str(row.title) ?? 'Task',
    description: str(row.description),
    teamId,
    teamName: str(row.teamName),
    state,
    rawState,
    deadline,
    overdue: isOverdue(deadline, state, now),
    points: toNumber(row.points) ?? 0,
    bonus: toNumber(row.bonus) ?? 0,
    minus: toNumber(row.minus) ?? 0,
    scoreImpact: toNumber(row.scoreImpact ?? row.score_impact) ?? 0,
    memberId: toNumber(row.memberId),
    memberName: str(row.memberName),
    memberAvatarUrl: safeAvatar(row.memberAvatarUrl ?? row.memberAvatar ?? row.member_avatar_url),
    memberRole: str(row.memberRole ?? row.member_role),
    createdAt: str(row.createdAt),
    updatedAt: str(row.updatedAt),
    taskUpdatedAt: str(row.taskUpdatedAt ?? row.task_updated_at),
    submissionUrl: str(row.submissionUrl),
    latestSubmissionId: str(row.latestSubmissionId ?? row.latest_submission_id),
    note: str(row.note),
    version: toNumber(row.version),
    priority: priority(row.priority),
    category: str(row.category),
    assignmentScope: assignmentScope(row.assignmentScope ?? row.assignment_scope ?? row.scope, teamId),
    reference: reference(row.reference),
    createdById: str(row.createdById ?? row.created_by_id ?? creator?.id),
    createdByName: str(row.createdByName ?? row.created_by_name ?? creator?.name),
    collaborators: people(row.collaborators),
    reviewers: people(row.reviewers),
    actionable: source === 'work',
  };
}

function personFromAssignment(item: CanonicalTaskAssignment): TaskPerson | null {
  if (item.memberId === null && !item.memberName) return null;
  return {
    id: item.memberId === null ? item.assignmentId : String(item.memberId),
    memberId: item.memberId,
    userId: null,
    name: item.memberName ?? `Member #${item.memberId ?? item.assignmentId.slice(0, 6)}`,
    avatarUrl: item.memberAvatarUrl,
    role: item.memberRole ?? 'Assigned to',
  };
}
function dedupePeople(list: Array<TaskPerson | null>): TaskPerson[] {
  const map = new Map<string, TaskPerson>();
  for (const person of list) if (person) map.set(person.id, person);
  return [...map.values()];
}
function stateProgress(state: TaskState): number {
  if (state === 'approved') return 100;
  if (state === 'under_review' || state === 'reviewed') return 85;
  if (state === 'submitted') return 75;
  if (state === 'in_progress' || state === 'started') return 50;
  if (state === 'changes_requested' || state === 'revision_requested') return 55;
  return 0;
}
/**
 * Group precedence: outstanding review/work/change/assignment states win so
 * one finished assignment cannot hide another member's open action. Otherwise
 * rejected wins over approved (a partial rejection is not a successful task),
 * unknown wins over approved, and approved is shown only when all assignments
 * are approved. This fixed order makes the result independent of row order.
 */
const AGGREGATE_STATE_PRECEDENCE: TaskState[] = [
  'under_review', 'submitted', 'reviewed',
  'in_progress', 'started',
  'changes_requested', 'revision_requested',
  'assigned', 'rejected', 'unknown', 'approved',
];

function aggregateState(assignments: CanonicalTaskAssignment[]): TaskState {
  const active = assignments.filter((item) => item.state !== 'cancelled');
  if (active.length === 0) return 'cancelled';
  const states = new Set(active.map((item) => item.state));
  const highestPrecedence = AGGREGATE_STATE_PRECEDENCE.find((state) => states.has(state));
  return highestPrecedence ? normalizeTaskState(highestPrecedence) : 'unknown';
}

export function summarize(items: CanonicalTaskAssignment[]): CanonicalTaskCounts {
  const counts: CanonicalTaskCounts = {
    total: items.length, assigned: 0, inProgress: 0, underReview: 0,
    approved: 0, revisionRequested: 0, rejected: 0, cancelled: 0, unknown: 0, overdue: 0,
  };
  for (const item of items) {
    if (item.state === 'assigned') counts.assigned += 1;
    if (item.state === 'approved') counts.approved += 1;
    if (item.state === 'under_review' || item.state === 'submitted') counts.underReview += 1;
    if (item.state === 'rejected') counts.rejected += 1;
    if (item.state === 'cancelled') counts.cancelled += 1;
    if (item.state === 'unknown') counts.unknown += 1;
    if (item.state === 'changes_requested') counts.revisionRequested += 1;
    if (IN_PROGRESS_STATES.has(item.state)) counts.inProgress += 1;
    if (item.overdue) counts.overdue += 1;
  }
  return counts;
}

export function groupItems(items: CanonicalTaskAssignment[]): CanonicalTaskGroup[] {
  const groups = new Map<string, CanonicalTaskGroup>();
  for (const item of items) {
    const key = `${item.source}:${item.taskId}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        id: item.taskId,
        taskId: item.taskId,
        source: item.source,
        title: item.title,
        description: item.description,
        teamId: item.teamId,
        teamName: item.teamName,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        taskUpdatedAt: item.taskUpdatedAt,
        createdById: item.createdById,
        createdByName: item.createdByName,
        state: item.state,
        deadline: item.deadline,
        overdue: item.overdue,
        points: item.points,
        bonus: item.bonus,
        minus: item.minus,
        scoreImpact: 0,
        priority: item.priority,
        category: item.category,
        assignmentScope: item.assignmentScope,
        reference: item.reference,
        progress: 0,
        assignments: [],
        assignedMembers: [],
        collaborators: item.collaborators,
        reviewers: item.reviewers,
        actionable: item.actionable,
      };
      groups.set(key, group);
    }
    group.assignments.push(item);
    group.scoreImpact += item.scoreImpact;
    if (!group.deadline && item.deadline) group.deadline = item.deadline;
    if (!group.updatedAt || (item.updatedAt && item.updatedAt > group.updatedAt)) group.updatedAt = item.updatedAt;
    if (!group.taskUpdatedAt || (item.taskUpdatedAt && item.taskUpdatedAt > group.taskUpdatedAt)) group.taskUpdatedAt = item.taskUpdatedAt;
  }
  for (const group of groups.values()) {
    group.assignedMembers = dedupePeople(group.assignments
      .filter((item) => item.state !== 'cancelled')
      .map(personFromAssignment));
    group.state = aggregateState(group.assignments);
    group.overdue = group.assignments.some((item) => item.overdue);
    const active = group.assignments.filter((item) => item.state !== 'cancelled');
    group.progress = active.length
      ? Math.round(active.reduce((sum, item) => sum + stateProgress(item.state), 0) / active.length)
      : 0;
  }
  return [...groups.values()].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    if (tb !== ta) return tb - ta;
    return a.taskId.localeCompare(b.taskId);
  });
}

export function sortItems(items: CanonicalTaskAssignment[]): CanonicalTaskAssignment[] {
  return [...items].sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    const da = a.deadline ? Date.parse(a.deadline) : Number.POSITIVE_INFINITY;
    const db = b.deadline ? Date.parse(b.deadline) : Number.POSITIVE_INFINITY;
    if (da !== db) return da - db;
    return a.key.localeCompare(b.key);
  });
}

/** Flat RPC assignment rows become one canonical task model plus its assignment edges. */
export function buildCanonical(
  rows: Array<Record<string, unknown>>,
  now: Date,
): { items: CanonicalTaskAssignment[]; groups: CanonicalTaskGroup[]; counts: CanonicalTaskCounts } {
  const items = sortItems(rows.map((row) => normalizeAssignment(row, now)));
  return { items, groups: groupItems(items), counts: summarize(items) };
}

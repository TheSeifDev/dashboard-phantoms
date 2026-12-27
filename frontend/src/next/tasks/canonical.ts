/**
 * Pure (no I/O) canonical task logic, shared by the server loader
 * (`src/next/server/tasks.ts`) and unit tests. Kept free of `server-only` so it
 * can be imported by node tests.
 */
import type { CanonicalTaskAssignment, CanonicalTaskCounts, CanonicalTaskGroup, TaskState } from '../server/tasks-types';

const WORK_STATES = new Set(['assigned', 'started', 'in_progress', 'submitted', 'reviewed', 'revision_requested', 'approved']);
const OPEN_STATES = new Set(['assigned', 'started', 'in_progress', 'revision_requested']);

/** Raw legacy tracking statuses → canonical state (same CASE as the RPC). */
const LEGACY_STATE_MAP: Record<string, TaskState> = {
  approved: 'approved',
  under_review: 'submitted',
  in_progress: 'in_progress',
  started: 'started',
  revision_requested: 'revision_requested',
  rejected: 'revision_requested',
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * UTC instant of 00:00 Africa/Cairo on the given calendar date, minus 1 ms
 * (= end of that Cairo day). Deterministic: depends only on the date string
 * and the IANA zone database, never on the server's local timezone.
 */
export function cairoEndOfDay(dateOnly: string): string {
  const [y, m, d] = dateOnly.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const offsetMs = cairoOffsetMs(next);
  return new Date(next.getTime() - offsetMs - 1).toISOString();
}

function cairoOffsetMs(instant: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  const floored = Math.floor(instant.getTime() / 1000) * 1000;
  return asUtc - floored;
}

export function resolveDeadline(instant: string | null, rawDate: string | null): string | null {
  if (rawDate && DATE_ONLY.test(rawDate)) return cairoEndOfDay(rawDate);
  if (!instant) return null;
  const ms = Date.parse(instant);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function isOverdue(deadline: string | null, state: TaskState, now: Date): boolean {
  if (!deadline || state === 'approved') return false;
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

export function normalizeAssignment(row: Record<string, unknown>, now: Date): CanonicalTaskAssignment {
  const rawState = str(row.legacyStatus) ?? str(row.state) ?? 'assigned';
  const state = (
    WORK_STATES.has(rawState) ? rawState : (LEGACY_STATE_MAP[rawState] ?? 'assigned')
  ) as TaskState;
  const deadline = resolveDeadline(str(row.deadline), str(row.deadlineDate));
  const source = row.source === 'work' ? 'work' : 'legacy';
  const assignmentId = String(row.assignmentId ?? '');
  return {
    key: `${source}:${assignmentId}`,
    source,
    assignmentId,
    taskId: String(row.taskId ?? assignmentId),
    title: str(row.title) ?? 'Task',
    description: str(row.description),
    teamId: str(row.teamId),
    teamName: str(row.teamName),
    state,
    rawState,
    deadline,
    overdue: isOverdue(deadline, state, now),
    points: toNumber(row.points) ?? 0,
    memberId: toNumber(row.memberId),
    memberName: str(row.memberName),
    createdAt: str(row.createdAt),
    submissionUrl: str(row.submissionUrl),
    note: str(row.note),
    updatedAt: str(row.updatedAt),
    actionable: source === 'work',
  };
}

export function summarize(items: CanonicalTaskAssignment[]): CanonicalTaskCounts {
  const counts: CanonicalTaskCounts = {
    total: items.length,
    assigned: 0,
    inProgress: 0,
    underReview: 0,
    approved: 0,
    revisionRequested: 0,
    overdue: 0,
  };
  for (const item of items) {
    if (item.state === 'assigned') counts.assigned += 1;
    else if (item.state === 'approved') counts.approved += 1;
    else if (item.state === 'submitted' || item.state === 'reviewed') counts.underReview += 1;
    else if (item.state === 'revision_requested') {
      counts.revisionRequested += 1;
      counts.inProgress += 1;
    } else if (OPEN_STATES.has(item.state)) counts.inProgress += 1;
    if (item.overdue) counts.overdue += 1;
  }
  return counts;
}

export function groupItems(items: CanonicalTaskAssignment[]): CanonicalTaskGroup[] {
  const groups = new Map<string, CanonicalTaskGroup>();
  for (const item of items) {
    let group = groups.get(item.taskId);
    if (!group) {
      group = {
        taskId: item.taskId,
        title: item.title,
        description: item.description,
        teamId: item.teamId,
        teamName: item.teamName,
        createdAt: item.createdAt,
        deadline: item.deadline,
        source: item.source,
        assignments: [],
      };
      groups.set(item.taskId, group);
    }
    group.assignments.push(item);
    if (!group.deadline && item.deadline) group.deadline = item.deadline;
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

/** Rows from `work_canonical_task_assignments` → sorted items + groups + counts. */
export function buildCanonical(
  rows: Array<Record<string, unknown>>,
  now: Date,
): { items: CanonicalTaskAssignment[]; groups: CanonicalTaskGroup[]; counts: CanonicalTaskCounts } {
  const items = sortItems(rows.map((row) => normalizeAssignment(row, now)));
  return { items, groups: groupItems(items), counts: summarize(items) };
}

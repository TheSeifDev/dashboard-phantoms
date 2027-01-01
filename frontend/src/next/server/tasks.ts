import 'server-only';

import { redirect } from 'next/navigation';
import { GatewayError, isAuthError, logServerLoaderError, rpc, sessionToken } from './gateway';
import { workspaceBase, type ShellWorkspace } from './navigation';
import { buildCanonical } from '../tasks/canonical';
import { normalizeGithubHandle } from './github';
import type { CanonicalTaskAssignment, DashboardTaskStats, CanonicalTaskCounts, CanonicalTaskGroup, TaskFilter, TaskScope } from './tasks-types';
import { parseTaskFilter } from './tasks-types';

export { TASK_FILTERS, parseTaskFilter } from './tasks-types';
export { buildCanonical, cairoEndOfDay, isOverdue, resolveDeadline, summarize } from '../tasks/canonical';
export type { CanonicalTaskAssignment, CanonicalTaskCounts, DashboardTaskStats, CanonicalTaskGroup, TaskFilter, TaskScope, TaskState } from './tasks-types';

/**
 * Canonical PHANTOMS task service.
 *
 * Every task surface — Main Dashboard task widgets, /admin/tasks,
 * /member/tasks, /team/[teamId]/tasks, the counters, the overdue widget and
 * the under-review widget — is built from this single loader. It calls the
 * `work_canonical_task_assignments_v2` RPC, which is the only place task scope is
 * decided (it mirrors `work_task_list` authorization and projects BOTH the work
 * task slice and the legacy `tasks` table into one shape). No client-side
 * fallback data, and a failed load is an error — never an empty list.
 */

export type CanonicalTasks = {
  items: CanonicalTaskAssignment[];
  groups: CanonicalTaskGroup[];
  counts: CanonicalTaskCounts;
  scope: TaskScope;
  loadedAt: string;
};

type GithubRosterEntry = { member_id?: unknown; github_handle?: unknown };

function memberNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
  return null;
}

function githubAvatar(handle: unknown): string | null {
  const normalized = normalizeGithubHandle(handle);
  return normalized ? `https://github.com/${encodeURIComponent(normalized)}.png?size=80` : null;
}

async function githubAvatarMap(token: string): Promise<Map<number, string>> {
  try {
    const cairoYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric' }).format(new Date()));
    const insight = await rpc('get_member_team_insights', { p_year: cairoYear }, token);
    if (!insight || typeof insight !== 'object' || Array.isArray(insight)) return new Map();
    const roster = (insight as { roster?: unknown }).roster;
    if (!Array.isArray(roster)) return new Map();
    const result = new Map<number, string>();
    for (const entry of roster as GithubRosterEntry[]) {
      const memberId = memberNumber(entry.member_id);
      const avatar = githubAvatar(entry.github_handle);
      if (memberId !== null && avatar) result.set(memberId, avatar);
    }
    return result;
  } catch {
    // Avatar enrichment must never make an otherwise authorized task page fail.
    return new Map();
  }
}

function enrichTaskAvatars(raw: unknown[], avatars: Map<number, string>): unknown[] {
  const personList = (value: unknown): unknown => {
    if (!Array.isArray(value)) return value;
    return value.map((person) => {
      if (!person || typeof person !== 'object' || Array.isArray(person)) return person;
      const row = person as Record<string, unknown>;
      const memberId = memberNumber(row.memberId ?? row.member_id ?? row.id);
      const avatar = memberId !== null ? avatars.get(memberId) : undefined;
      return avatar && !row.avatarUrl && !row.avatar_url ? { ...row, avatarUrl: avatar } : row;
    });
  };
  return raw.map((value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const row = value as Record<string, unknown>;
    const memberId = memberNumber(row.memberId ?? row.member_id);
    const avatar = memberId !== null ? avatars.get(memberId) : undefined;
    return {
      ...row,
      ...(avatar && !row.memberAvatarUrl && !row.member_avatar_url ? { memberAvatarUrl: avatar } : {}),
      collaborators: personList(row.collaborators),
      reviewers: personList(row.reviewers),
    };
  });
}

export async function loadCanonicalTasks(
  workspace: ShellWorkspace,
  options: { now?: Date; route?: string } = {},
): Promise<CanonicalTasks> {
  const now = options.now ?? new Date();
  const token = await sessionToken();
  let raw: unknown;
  try {
    raw = await rpc(
      'work_canonical_task_assignments_v2',
      { p_workspace: workspace.kind, p_team: workspace.kind === 'team' ? (workspace.teamId ?? null) : null },
      token,
    );
  } catch (error) {
    logServerLoaderError({
      route: options.route ?? `${workspaceBase(workspace)}/tasks`,
      loader: 'loadCanonicalTasks',
      operation: 'rpc:work_canonical_task_assignments_v2',
      error,
    });
    if (isAuthError(error)) throw error;
    const status = error instanceof GatewayError ? error.status : 502;
    throw new GatewayError(status >= 500 ? status : 502, 'Task data could not be loaded', { code: 'TASKS_LOAD_FAILED' });
  }
  if (!Array.isArray(raw)) {
    logServerLoaderError({
      route: options.route ?? `${workspaceBase(workspace)}/tasks`,
      loader: 'loadCanonicalTasks',
      operation: 'rpc:work_canonical_task_assignments_v2',
      error: new Error(`Malformed task response (${typeof raw})`),
    });
    throw new GatewayError(502, 'Task data could not be loaded', { code: 'TASKS_LOAD_FAILED' });
  }
  const avatars = await githubAvatarMap(token);
  const enriched = enrichTaskAvatars(raw, avatars);
  const { items, groups, counts } = buildCanonical(enriched as Array<Record<string, unknown>>, now);
  const firstTeam = items.find((item) => item.teamName)?.teamName ?? null;
  return {
    items,
    groups,
    counts,
    scope: {
      kind: workspace.kind,
      teamId: workspace.kind === 'team' ? (workspace.teamId ?? null) : null,
      teamName: workspace.kind === 'team' ? firstTeam : null,
      memberId: null,
      roleLabel: workspace.roleLabel,
      label: workspace.label,
      basePath: workspaceBase(workspace),
    },
    loadedAt: now.toISOString(),
  };
}

export const EMPTY_TASK_COUNTS: CanonicalTaskCounts = {
  total: 0,
  assigned: 0,
  inProgress: 0,
  underReview: 0,
  approved: 0,
  revisionRequested: 0,
  rejected: 0,
  cancelled: 0,
  unknown: 0,
  overdue: 0,
};

/**
 * Shared server-side entry point for every Tasks page. Returns either the
 * canonical dataset or an explicit load error (rendered as an error state with
 * retry). It never turns a failure into an empty workspace. A 401 redirects to
 * /login; 403 (scope) errors are shown as errors, not as "no tasks".
 */
export async function loadTasksPage(
  workspace: ShellWorkspace,
  route: string,
  searchParams: Promise<{ filter?: string | string[] }>,
): Promise<{ data: CanonicalTasks | null; loadError: string | null; filter: TaskFilter }> {
  const raw = (await searchParams).filter;
  const filter = parseTaskFilter(Array.isArray(raw) ? raw[0] : raw);
  try {
    return { data: await loadCanonicalTasks(workspace, { route }), loadError: null, filter };
  } catch (error) {
    if (error instanceof GatewayError && error.status === 401) redirect('/login');
    return {
      data: null,
      loadError: error instanceof GatewayError && error.status === 403
        ? 'You do not have access to this task workspace.'
        : 'Task data could not be loaded',
      filter,
    };
  }
}

export function dashboardTaskStats(data: CanonicalTasks): DashboardTaskStats {
  const urgentCount = data.items.filter((item) => item.priority === 'urgent' && !['approved', 'rejected', 'cancelled'].includes(item.state)).length;
  const late = data.items
    .filter((item) => item.overdue)
    .sort((a, b) => Date.parse(a.deadline ?? '') - Date.parse(b.deadline ?? ''))
    .map((item) => ({
      memberId: item.memberId ?? 0,
      memberName: item.memberName,
      taskTitle: item.title,
      taskId: item.taskId,
    }));
  return { ...data.counts, urgentCount, lateAssignments: late };
}

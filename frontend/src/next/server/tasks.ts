import 'server-only';

import { redirect } from 'next/navigation';
import { GatewayError, isAuthError, logServerLoaderError, rpc, sessionToken } from './gateway';
import { workspaceBase, type ShellWorkspace } from './navigation';
import { buildCanonical } from '../tasks/canonical';
import type { CanonicalTaskAssignment, DashboardTaskStats, CanonicalTaskCounts, CanonicalTaskGroup, TaskFilter, TaskScope } from './tasks-types';
import { parseTaskFilter, parseTaskMemberFilter } from './tasks-types';

export { TASK_FILTERS, parseTaskFilter, parseTaskMemberFilter } from './tasks-types';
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
  const { items, groups, counts } = buildCanonical(raw as Array<Record<string, unknown>>, now);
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
  searchParams: Promise<{ filter?: string | string[]; member?: string | string[] }>,
): Promise<{ data: CanonicalTasks | null; loadError: string | null; filter: TaskFilter; memberId: number | null }> {
  const params = await searchParams;
  const raw = params.filter;
  const filter = parseTaskFilter(Array.isArray(raw) ? raw[0] : raw);
  // Member portal is strictly self-scoped; never allow cross-member filtering via query string.
  const memberId = workspace.kind === 'member' ? null : parseTaskMemberFilter(params.member);
  try {
    return { data: await loadCanonicalTasks(workspace, { route }), loadError: null, filter, memberId };
  } catch (error) {
    if (error instanceof GatewayError && error.status === 401) redirect('/login');
    return {
      data: null,
      loadError: error instanceof GatewayError && error.status === 403
        ? 'You do not have access to this task workspace.'
        : 'Task data could not be loaded',
      filter,
      memberId,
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

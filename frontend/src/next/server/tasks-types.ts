/**
 * Shared (client-safe) types for the canonical PHANTOMS task dataset.
 * No runtime code — the single loader lives in `tasks.ts` (server-only).
 */

export type TaskState =
  | 'assigned'
  | 'started'
  | 'in_progress'
  | 'submitted'
  | 'reviewed'
  | 'revision_requested'
  | 'approved'
  | 'unknown';

export type CanonicalTaskAssignment = {
  key: string;
  source: 'work' | 'legacy';
  assignmentId: string;
  taskId: string;
  title: string;
  description: string | null;
  teamId: string | null;
  teamName: string | null;
  state: TaskState;
  rawState: string;
  /** Deadline instant (UTC ISO) or null. Date-only legacy deadlines resolve to end of the Cairo day. */
  deadline: string | null;
  overdue: boolean;
  points: number;
  memberId: number | null;
  memberName: string | null;
  createdAt: string | null;
  submissionUrl: string | null;
  note: string | null;
  updatedAt: string | null;
  /** Only work-slice assignments support detail/approve/revision actions. */
  actionable: boolean;
};

export type CanonicalTaskGroup = {
  taskId: string;
  title: string;
  description: string | null;
  teamId: string | null;
  teamName: string | null;
  createdAt: string | null;
  deadline: string | null;
  source: 'work' | 'legacy';
  assignments: CanonicalTaskAssignment[];
};

export type CanonicalTaskCounts = {
  total: number;
  assigned: number;
  inProgress: number;
  underReview: number;
  approved: number;
  revisionRequested: number;
  overdue: number;
};

export type TaskScope = {
  kind: 'admin' | 'team' | 'member';
  teamId: string | null;
  teamName: string | null;
  memberId: number | null;
  roleLabel: string;
  label: string;
  basePath: string;
};

export const TASK_FILTERS = ['all', 'overdue', 'review', 'approved', 'progress', 'assigned'] as const;
export type TaskFilter = (typeof TASK_FILTERS)[number];

/** Task statistics for the Main Dashboard widgets — derived from the same canonical dataset. */
export type DashboardTaskStats = CanonicalTaskCounts & {
  lateAssignments: Array<{ memberId: number; memberName: string | null; taskTitle: string; taskId: string }>;
};

export function parseTaskFilter(value: unknown): TaskFilter {
  return typeof value === 'string' && (TASK_FILTERS as readonly string[]).includes(value) ? (value as TaskFilter) : 'all';
}

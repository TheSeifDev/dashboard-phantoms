/** Shared client-safe canonical task model. Server loaders are the only data source. */

export type TaskState =
  | 'assigned'
  | 'started'
  | 'in_progress'
  | 'submitted'
  | 'under_review'
  | 'reviewed'
  | 'revision_requested'
  | 'changes_requested'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'unknown';

export type TaskAssignmentScope = 'global' | 'team' | 'members';
export type TaskEditScope = TaskAssignmentScope;
export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';
export type TaskReferenceType = 'url' | 'document' | 'file' | 'text' | 'github' | 'figma';

export type TaskReference = {
  type: TaskReferenceType;
  value: string;
  label: string | null;
};

export type TaskPerson = {
  id: string;
  memberId: number | null;
  userId: string | null;
  name: string;
  avatarUrl: string | null;
  role: string | null;
};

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
  /** Deadline instant (UTC ISO) or null. Date-only legacy deadlines resolve to end of Cairo day. */
  deadline: string | null;
  overdue: boolean;
  points: number;
  bonus: number;
  minus: number;
  scoreImpact: number;
  memberId: number | null;
  memberName: string | null;
  memberAvatarUrl: string | null;
  memberRole: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  taskUpdatedAt: string | null;
  submissionUrl: string | null;
  latestSubmissionId: string | null;
  note: string | null;
  version: number | null;
  priority: TaskPriority;
  category: string | null;
  assignmentScope: TaskAssignmentScope;
  reference: TaskReference | null;
  createdById: string | null;
  createdByName: string | null;
  collaborators: TaskPerson[];
  reviewers: TaskPerson[];
  /** Only work-slice assignments support detail and workflow actions. */
  actionable: boolean;
};

/** One shared task with its assignment records and contextual people projections. */
export type CanonicalTaskGroup = {
  id: string;
  taskId: string;
  source: 'work' | 'legacy';
  title: string;
  description: string | null;
  teamId: string | null;
  teamName: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  taskUpdatedAt: string | null;
  createdById: string | null;
  createdByName: string | null;
  state: TaskState;
  deadline: string | null;
  overdue: boolean;
  points: number;
  bonus: number;
  minus: number;
  scoreImpact: number;
  priority: TaskPriority;
  category: string | null;
  assignmentScope: TaskAssignmentScope;
  reference: TaskReference | null;
  progress: number;
  assignments: CanonicalTaskAssignment[];
  assignedMembers: TaskPerson[];
  collaborators: TaskPerson[];
  reviewers: TaskPerson[];
  actionable: boolean;
};

export type TaskSubmission = {
  id: string;
  assignmentId: string;
  submittedAt: string;
  note: string;
  url: string | null;
};

export type TaskReview = {
  id: string;
  submissionId: string;
  reviewerId: string;
  reviewerName: string | null;
  reviewerRole: string | null;
  decision: 'approved' | 'revision_requested' | 'changes_requested' | 'rejected';
  feedback: string;
  reviewedAt: string;
};

export type TaskTimelineEvent = {
  id: string;
  type: string;
  taskId: string;
  assignmentId: string | null;
  memberId: number | null;
  memberName: string | null;
  actorId: string | null;
  actorName: string | null;
  actorRole?: string | null;
  previousStatus?: string | null;
  nextStatus?: string | null;
  bonus?: number;
  minus?: number;
  deadlineState?: string | null;
  occurredAtCairo?: string | null;
  at: string;
  detail: string | null;
};

export type TaskEditEvent = {
  id: string;
  version: number;
  actorId: string;
  actorName: string | null;
  previousValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  editedAt: string;
};

export type TaskScoreEvent = {
  id: string;
  assignmentId: string | null;
  memberId: number;
  memberName: string | null;
  points: number;
  kind: string;
  reason: string | null;
  actorName: string | null;
  actorRole?: string | null;
  occurredAt: string;
};

export type CanonicalTaskDetail = {
  task: CanonicalTaskGroup & { editVersion: number };
  assignment: {
    id: string;
    taskId: string;
    memberId: number | null;
    state: TaskState;
    version: number;
  };
  permissions: {
    viewerMemberId: number | null;
    isAssignee: boolean;
    isCollaborator: boolean;
    isReviewer: boolean;
    isManager: boolean;
  };
  submissions: TaskSubmission[];
  reviews: TaskReview[];
  events: TaskTimelineEvent[];
  edits: TaskEditEvent[];
  scoreEvents: TaskScoreEvent[];
  latestSubmissionId: string | null;
};

export type CanonicalTaskCounts = {
  total: number;
  assigned: number;
  inProgress: number;
  underReview: number;
  approved: number;
  revisionRequested: number;
  rejected: number;
  cancelled: number;
  unknown: number;
  overdue: number;
};

/** Workspace authorization scope; distinct from a task's assignmentScope. */
export type TaskScope = {
  kind: 'admin' | 'team' | 'member';
  teamId: string | null;
  teamName: string | null;
  memberId: number | null;
  roleLabel: string;
  label: string;
  basePath: string;
};

export const TASK_FILTERS = ['all', 'overdue', 'urgent', 'review', 'approved', 'progress', 'revision', 'assigned', 'rejected', 'cancelled', 'unknown'] as const;
export type TaskFilter = (typeof TASK_FILTERS)[number];

/** Task statistics for the Main Dashboard widgets — derived from the same canonical dataset. */
export type DashboardTaskStats = CanonicalTaskCounts & {
  urgentCount: number;
  lateAssignments: Array<{ memberId: number; memberName: string | null; taskTitle: string; taskId: string }>;
};

export function parseTaskFilter(value: unknown): TaskFilter {
  return typeof value === 'string' && (TASK_FILTERS as readonly string[]).includes(value) ? (value as TaskFilter) : 'all';
}

export function parseTaskMemberFilter(value: unknown): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && /^[1-9][0-9]*$/.test(raw.trim())) {
    const parsed = Number(raw.trim());
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

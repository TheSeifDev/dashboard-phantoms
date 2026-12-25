import { asInstant } from './date-time.ts';
import type { Instant } from './date-time.ts';

export type AssignmentState = 'assigned' | 'in_progress' | 'submitted' | 'revision_requested' | 'approved';
export interface WorkTask {
  id: string;
  teamId: string | null;
  title: string;
  description: string;
  deadline: Instant | null;
  points: number;
}
export interface WorkAssignment {
  id: string;
  taskId: string;
  memberId: number;
  state: AssignmentState;
  version: number;
}
export interface WorkSubmission {
  id: string;
  assignmentId: string;
  submittedAt: Instant;
  note: string;
  url: string | null;
}
export interface WorkReview {
  id: string;
  submissionId: string;
  reviewerId: string;
  decision: 'approved' | 'revision_requested';
  feedback: string;
  reviewedAt: Instant;
}
export interface TaskEvent {
  id: string;
  type: 'task_assigned' | 'task_started' | 'task_submitted' | 'task_approved' | 'task_revision_requested';
  taskId: string;
  assignmentId: string;
  memberId: number;
  at: Instant;
}
export interface TaskChange {
  assignment: WorkAssignment;
  submission?: WorkSubmission;
  review?: WorkReview;
  event: TaskEvent;
  performance?: { memberId: number; points: number; sourceId: string; reason: string };
}

export interface TaskCreation {
  task: WorkTask;
  assignments: WorkAssignment[];
  events: TaskEvent[];
}

/** Build an explicit assignment set. Membership must be checked by the repository
 * in the same transaction as creation. */
export function createTaskAssignments(
  task: WorkTask, memberIds: readonly number[], at: Instant, newId: () => string,
): TaskCreation {
  asInstant(at);
  if (!task.title.trim() || task.title.trim().length > 200 || task.description.length > 10000
    || !Number.isInteger(task.points) || task.points < 0 || task.points > 50
    || !memberIds.length || memberIds.length > 500
    || memberIds.some((id) => !Number.isSafeInteger(id) || id <= 0)
    || new Set(memberIds).size !== memberIds.length) throw new Error('INVALID_TASK');
  if (task.deadline !== null) asInstant(task.deadline);
  const assignments: WorkAssignment[] = memberIds.map((memberId) => ({
    id: newId(), taskId: task.id, memberId, state: 'assigned', version: 0,
  }));
  return {
    task: { ...task, title: task.title.trim() }, assignments,
    events: assignments.map((assignment) => ({
      id: newId(), type: 'task_assigned', taskId: task.id,
      assignmentId: assignment.id, memberId: assignment.memberId, at,
    })),
  };
}
export type TaskAction =
  | { type: 'start' }
  | { type: 'submit'; submissionId: string; note: string; url: string | null }
  | { type: 'review'; reviewId: string; submissionId: string; reviewerId: string; decision: WorkReview['decision']; feedback: string };

/** Pure transition. The caller supplies server time and the latest persisted submission. */
export function transitionTask(
  task: WorkTask, assignment: WorkAssignment, action: TaskAction,
  context: { at: Instant; eventId: string; latestSubmissionId: string | null },
): TaskChange {
  asInstant(context.at);
  if (assignment.taskId !== task.id) throw new Error('TASK_SCOPE_MISMATCH');
  const next = { ...assignment, version: assignment.version + 1 };
  const event = (type: TaskEvent['type']): TaskEvent => ({
    id: context.eventId, type, taskId: task.id, assignmentId: assignment.id, memberId: assignment.memberId, at: context.at,
  });
  if (action.type === 'start' && assignment.state === 'assigned') {
    return { assignment: { ...next, state: 'in_progress' }, event: event('task_started') };
  }
  if (action.type === 'submit' && ['assigned', 'in_progress', 'revision_requested'].includes(assignment.state)) {
    if (action.note.length > 2000 || (action.url?.length ?? 0) > 2048) throw new Error('INVALID_SUBMISSION');
    if (!action.note.trim() && !action.url) throw new Error('SUBMISSION_REQUIRED');
    if (action.url) {
      const url = new URL(action.url);
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error('INVALID_SUBMISSION_URL');
    }
    return {
      assignment: { ...next, state: 'submitted' },
      submission: { id: action.submissionId, assignmentId: assignment.id, submittedAt: context.at, note: action.note, url: action.url },
      event: event('task_submitted'),
    };
  }
  if (action.type === 'review' && assignment.state === 'submitted' && context.latestSubmissionId === action.submissionId) {
    if (!['approved', 'revision_requested'].includes(action.decision) || action.feedback.length > 1000) throw new Error('INVALID_REVIEW');
    if (action.decision === 'revision_requested' && !action.feedback.trim()) throw new Error('FEEDBACK_REQUIRED');
    const change: TaskChange = {
      assignment: { ...next, state: action.decision },
      review: { id: action.reviewId, submissionId: action.submissionId, reviewerId: action.reviewerId, decision: action.decision, feedback: action.feedback, reviewedAt: context.at },
      event: event(action.decision === 'approved' ? 'task_approved' : 'task_revision_requested'),
    };
    if (action.decision === 'approved') change.performance = {
      memberId: assignment.memberId, points: task.points, sourceId: action.submissionId, reason: task.title,
    };
    return change;
  }
  throw new Error('INVALID_TASK_TRANSITION');
}

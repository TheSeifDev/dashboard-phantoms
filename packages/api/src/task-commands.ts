import { asInstant } from '../../domain/src/date-time.ts';
import { createTaskAssignments, transitionTask } from '../../domain/src/task-workflow.ts';
import type { TaskAction, TaskChange, TaskCreation, TaskEvent, WorkAssignment, WorkReview, WorkSubmission, WorkTask } from '../../domain/src/task-workflow.ts';
import type { WorkspaceRef } from '../../domain/src/workspaces.ts';
import { authorizeCommand } from './authorization.ts';
import type { TrustedIdentityResolver } from './authorization.ts';
import { DomainError } from './errors.ts';

export interface TaskRecord {
  task: WorkTask;
  assignment: WorkAssignment;
  latestSubmissionId: string | null;
}

export interface TaskDetailRecord extends TaskRecord {
  /** Ordered oldest to newest, with immutable submission and review history. */
  submissions: readonly WorkSubmission[];
  reviews: readonly WorkReview[];
  events: readonly TaskEvent[];
}

export interface TaskDetailRepository {
  loadDetail(assignmentId: string): Promise<TaskDetailRecord | null>;
}

export async function readTaskDetail(
  resolver: TrustedIdentityResolver, repository: TaskDetailRepository,
  request: { accessToken: string; workspace: WorkspaceRef; assignmentId: string },
): Promise<TaskDetailRecord> {
  const record = await repository.loadDetail(request.assignmentId);
  if (!record) throw new DomainError({ code: 'NOT_FOUND', message: 'Assignment not found.' });
  await authorizeCommand(resolver, {
    sessionId: request.accessToken, workspace: request.workspace, permission: 'tasks',
    resourceTeamId: record.task.teamId ?? undefined, resourceMemberId: record.assignment.memberId,
  });
  return record;
}

/** Implementations must atomically compare the version and persist the assignment,
 * history, performance event and notification outbox entry. Event IDs must be unique. */
export interface TaskRepository {
  loadAssignment(id: string): Promise<TaskRecord | null>;
  commit(change: TaskChange, expectedVersion: number): Promise<boolean>;
}

/** Creation must verify active members and team membership and persist the task,
 * assignments and event outbox in one transaction. */
export interface TaskCreationRepository {
  create(creation: TaskCreation): Promise<boolean>;
}

export async function executeCreateTask(
  resolver: TrustedIdentityResolver, repository: TaskCreationRepository,
  command: { accessToken: string; workspace: WorkspaceRef; task: WorkTask; memberIds: readonly number[] },
  clock: () => string, newId: () => string,
): Promise<TaskCreation> {
  if (command.workspace.kind === 'member' || (command.workspace.kind === 'team'
    && (!command.workspace.teamId || command.task.teamId !== command.workspace.teamId))) {
    throw new DomainError({ code: 'FORBIDDEN', message: 'Workspace cannot create this task.' });
  }
  await authorizeCommand(resolver, {
    sessionId: command.accessToken, workspace: command.workspace, permission: 'tasks',
    resourceTeamId: command.task.teamId ?? undefined,
  });
  let creation: TaskCreation;
  try {
    creation = createTaskAssignments(command.task, command.memberIds, asInstant(clock()), newId);
  } catch {
    throw new DomainError({ code: 'VALIDATION_FAILED', message: 'Task or assignment targets are invalid.' });
  }
  if (!(await repository.create(creation))) throw new DomainError({ code: 'CONFLICT', message: 'Task or assignment targets changed.' });
  return creation;
}

export type TaskCommandAction = Extract<TaskAction, { type: 'start' }>
  | Omit<Extract<TaskAction, { type: 'submit' }>, 'submissionId'>
  | Omit<Extract<TaskAction, { type: 'review' }>, 'reviewerId' | 'reviewId'>;

export interface TaskCommand {
  accessToken: string;
  workspace: WorkspaceRef;
  assignmentId: string;
  expectedVersion: number;
  action: TaskCommandAction;
}

export async function executeTaskCommand(
  resolver: TrustedIdentityResolver, repository: TaskRepository, command: TaskCommand,
  clock: () => string, newId: () => string,
): Promise<TaskChange> {
  const record = await repository.loadAssignment(command.assignmentId);
  if (!record) throw new DomainError({ code: 'NOT_FOUND', message: 'Assignment not found.' });
  const { task, assignment } = record;
  const reviewing = command.action.type === 'review';
  if ((reviewing && command.workspace.kind === 'member') || (!reviewing && command.workspace.kind !== 'member')) {
    throw new DomainError({ code: 'FORBIDDEN', message: 'Workspace cannot perform this action.' });
  }
  if (command.workspace.kind === 'team' && task.teamId !== command.workspace.teamId) {
    throw new DomainError({ code: 'FORBIDDEN', message: 'Task belongs to another team.' });
  }
  const principal = await authorizeCommand(resolver, {
    sessionId: command.accessToken, workspace: command.workspace, permission: 'tasks',
    resourceTeamId: task.teamId ?? undefined, resourceMemberId: assignment.memberId,
  });
  if (assignment.version !== command.expectedVersion) throw new DomainError({ code: 'CONFLICT', message: 'Assignment changed. Refresh and try again.' });
  const action: TaskAction = command.action.type === 'review'
    ? { ...command.action, reviewerId: principal.userId, reviewId: newId() }
    : command.action.type === 'submit' ? { ...command.action, submissionId: newId() } : command.action;
  let change: TaskChange;
  try {
    change = transitionTask(task, assignment, action, { at: asInstant(clock()), eventId: newId(), latestSubmissionId: record.latestSubmissionId });
  } catch {
    throw new DomainError({ code: 'VALIDATION_FAILED', message: 'Task action or submission is invalid.' });
  }
  if (!(await repository.commit(change, assignment.version))) throw new DomainError({ code: 'CONFLICT', message: 'Assignment changed. Refresh and try again.' });
  return change;
}

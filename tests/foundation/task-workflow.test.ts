import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asInstant, transitionTask } from '../../packages/domain/src/index.ts';
import type { WorkAssignment, WorkTask } from '../../packages/domain/src/index.ts';
import { DomainError, executeCreateTask, executeTaskCommand } from '../../packages/api/src/index.ts';
import type { TaskRepository } from '../../packages/api/src/index.ts';

const at = asInstant('2026-12-25T10:00:00Z');
const task: WorkTask = { id: 't1', teamId: 'red', title: 'Review design', description: '', deadline: null, points: 3 };
const assignment: WorkAssignment = { id: 'a1', taskId: 't1', memberId: 1, state: 'assigned', version: 0 };
const context = { at, eventId: 'e1', latestSubmissionId: null };

test('submission and review preserve history and approval generates performance credit', () => {
  const started = transitionTask(task, assignment, { type: 'start' }, context);
  const submitted = transitionTask(task, started.assignment, { type: 'submit', submissionId: 's1', note: 'Done', url: 'https://example.org/work' }, context);
  const revision = transitionTask(task, submitted.assignment, { type: 'review', reviewId: 'r1', submissionId: 's1', reviewerId: 'head', decision: 'revision_requested', feedback: 'Add detail' }, { ...context, latestSubmissionId: 's1' });
  const resubmitted = transitionTask(task, revision.assignment, { type: 'submit', submissionId: 's2', note: 'Updated', url: null }, context);
  const approved = transitionTask(task, resubmitted.assignment, { type: 'review', reviewId: 'r2', submissionId: 's2', reviewerId: 'head', decision: 'approved', feedback: '' }, { ...context, latestSubmissionId: 's2' });
  assert.equal(submitted.submission?.id, 's1');
  assert.equal(revision.review?.submissionId, 's1');
  assert.equal(resubmitted.submission?.id, 's2');
  assert.equal(approved.assignment.state, 'approved');
  assert.equal(approved.performance?.points, 3);
  assert.equal(approved.performance?.sourceId, 's2');
  assert.equal(approved.event.type, 'task_approved');
  assert.throws(() => transitionTask(task, approved.assignment, { type: 'submit', submissionId: 's3', note: 'x', url: null }, context));
});

test('review requires latest submission and revision feedback', () => {
  const submitted: WorkAssignment = { ...assignment, state: 'submitted' };
  const action = { type: 'review' as const, reviewId: 'r', submissionId: 'old', reviewerId: 'u', decision: 'revision_requested' as const, feedback: '' };
  assert.throws(() => transitionTask(task, submitted, action, { ...context, latestSubmissionId: 'new' }));
  assert.throws(() => transitionTask(task, submitted, action, { ...context, latestSubmissionId: 'old' }));
  assert.throws(() => transitionTask(task, assignment, { type: 'submit', submissionId: 's', note: '', url: 'javascript:alert(1)' }, context));
});

test('commands enforce member ownership, team scope and version conflicts', async () => {
  let commits = 0;
  const repository: TaskRepository = {
    loadAssignment: async () => ({ task, assignment, latestSubmissionId: null }),
    commit: async () => { commits++; return false; },
  };
  const resolver = { resolve: async () => ({ userId: 'u', memberId: 1, globalRole: null, globalPermissions: [], teamSeats: [{ teamId: 'blue', role: 'head' as const, active: true, permissions: ['tasks' as const] }] }) };
  const base = { accessToken: 'verified-token', assignmentId: 'a1', expectedVersion: 0 };
  const run = (command: Parameters<typeof executeTaskCommand>[2]) => executeTaskCommand(resolver, repository, command, () => at, () => 'event');
  await assert.rejects(run({ ...base, workspace: { kind: 'team', teamId: 'blue' }, action: { type: 'review', submissionId: 's', decision: 'approved', feedback: '' } }), (e: unknown) => e instanceof DomainError && e.code === 'FORBIDDEN');
  await assert.rejects(run({ ...base, workspace: { kind: 'member' }, action: { type: 'start' } }), (e: unknown) => e instanceof DomainError && e.code === 'CONFLICT');
  assert.equal(commits, 1);
});

test('creation requires a matching authorized workspace and emits one event per assignment', async () => {
  let id = 0;
  const resolver = { resolve: async () => ({ userId: 'head', memberId: 1, globalRole: null, globalPermissions: [], teamSeats: [{ teamId: 'red', role: 'head' as const, active: true, permissions: ['tasks' as const] }] }) };
  const repository = { create: async () => true };
  const command = { accessToken: 'token', workspace: { kind: 'team' as const, teamId: 'red' }, task, memberIds: [1, 2] };
  const create = (value: Parameters<typeof executeCreateTask>[2]) => executeCreateTask(resolver, repository, value, () => at, () => String(++id));
  const result = await create(command);
  assert.deepEqual(result.assignments.map((item) => item.memberId), [1, 2]);
  assert.deepEqual(result.events.map((item) => item.type), ['task_assigned', 'task_assigned']);
  await assert.rejects(create({ ...command, memberIds: [1, 1] }));
  await assert.rejects(create({ ...command, workspace: { kind: 'team', teamId: 'blue' } }));
  await assert.rejects(create({ ...command, workspace: { kind: 'member' } }));
});

test('command lifecycle retains history, credits approval once and rejects stale writes', async () => {
  let current = { ...assignment };
  let latestSubmissionId: string | null = null;
  const changes: Awaited<ReturnType<typeof executeTaskCommand>>[] = [];
  const repository: TaskRepository = {
    loadAssignment: async () => ({ task, assignment: { ...current }, latestSubmissionId }),
    commit: async (change, expectedVersion) => {
      if (current.version !== expectedVersion) return false;
      current = { ...change.assignment };
      latestSubmissionId = change.submission?.id ?? latestSubmissionId;
      changes.push(change);
      return true;
    },
  };
  const member = { userId: 'member', memberId: 1, globalRole: null, globalPermissions: [], teamSeats: [] };
  const head = { userId: 'head', memberId: 2, globalRole: null, globalPermissions: [], teamSeats: [{ teamId: 'red', role: 'head' as const, active: true, permissions: ['tasks' as const] }] };
  const resolver = { resolve: async (token: string) => token === 'member' ? member : token === 'head' ? head : null };
  let id = 0;
  const run = (command: Parameters<typeof executeTaskCommand>[2]) => executeTaskCommand(resolver, repository, command, () => at, () => `id-${++id}`);
  const base = { accessToken: 'member', workspace: { kind: 'member' as const }, assignmentId: 'a1' };
  await run({ ...base, expectedVersion: 0, action: { type: 'start' } });
  await assert.rejects(run({ ...base, expectedVersion: 0, action: { type: 'start' } }));
  const submitted = await run({ ...base, expectedVersion: 1, action: { type: 'submit', note: 'Ready', url: null } });
  assert.ok(submitted.submission);
  const review = { accessToken: 'head', workspace: { kind: 'team' as const, teamId: 'red' }, assignmentId: 'a1', expectedVersion: 2,
    action: { type: 'review' as const, submissionId: submitted.submission.id, decision: 'approved' as const, feedback: '' } };
  await assert.rejects(run({ ...review, accessToken: 'revoked' }));
  await run(review);
  await assert.rejects(run(review));
  assert.equal(current.state, 'approved');
  assert.equal(changes.length, 3);
  assert.equal(changes.filter((change) => change.performance).length, 1);
  assert.deepEqual(changes.map((change) => change.event.type), ['task_started', 'task_submitted', 'task_approved']);
  assert.equal(changes[2]?.review?.reviewerId, 'head');
});

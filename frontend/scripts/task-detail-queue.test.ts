import assert from 'node:assert/strict';
import test from 'node:test';
import { taskDetailQueue } from '../src/next/tasks/task-detail-queue.ts';
import type { CanonicalTaskAssignment, TaskSubmission } from '../src/next/server/tasks-types.ts';

function assignment(id: string, state: CanonicalTaskAssignment['state']): CanonicalTaskAssignment {
  return { assignmentId: id, state } as CanonicalTaskAssignment;
}

test('submitters, non-submitters, and historical decisions stay distinct', () => {
  const assignments = [
    assignment('pending', 'assigned'),
    assignment('submitted', 'submitted'),
    assignment('review', 'under_review'),
    assignment('revision', 'changes_requested'),
    assignment('approved', 'approved'),
    assignment('cancelled', 'cancelled'),
  ];
  const submissions: TaskSubmission[] = [{ id: 'submission-1', assignmentId: 'submitted', submittedAt: '2026-12-28T10:00:00Z', note: '', url: null }];
  const queue = taskDetailQueue(assignments, submissions);
  assert.equal(queue.submittedCount, 4);
  assert.equal(queue.waitingCount, 1);
  assert.deepEqual(queue.pending.map((item) => item.assignment.assignmentId), ['submitted', 'review']);
  assert.equal(queue.pending[0]?.latestSubmission?.id, 'submission-1');
});

test('latest submission is matched to its own member and never another assignment', () => {
  const queue = taskDetailQueue(
    [assignment('member-a', 'submitted'), assignment('member-b', 'assigned')],
    [
      { id: 'a-old', assignmentId: 'member-a', submittedAt: '2026-12-27T10:00:00Z', note: '', url: null },
      { id: 'a-new', assignmentId: 'member-a', submittedAt: '2026-12-28T10:00:00Z', note: '', url: null },
    ],
  );
  assert.equal(queue.people[0]?.latestSubmission?.id, 'a-new');
  assert.equal(queue.people[1]?.latestSubmission, null);
  assert.equal(queue.people[1]?.hasSubmitted, false);
});

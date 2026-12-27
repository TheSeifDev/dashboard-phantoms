import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonical,
  cairoEndOfDay,
  isOverdue,
  normalizeAssignment,
  resolveDeadline,
  summarize,
} from '../src/next/tasks/canonical';
import { withCanonicalTaskStats } from '../src/features/dashboard/metrics';
import { parseTaskFilter } from '../src/next/server/tasks-types';

test('Cairo deadline: date-only means end of the Cairo day (EET +2 / EEST +3)', () => {
  assert.equal(cairoEndOfDay('2026-12-27'), '2026-12-27T21:59:59.999Z');
  assert.equal(cairoEndOfDay('2026-07-01'), '2026-07-01T20:59:59.999Z');
  // Deterministic regardless of the host timezone.
  const previous = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  assert.equal(cairoEndOfDay('2026-12-27'), '2026-12-27T21:59:59.999Z');
  if (previous === undefined) delete process.env.TZ;
  else process.env.TZ = previous;
});

test('Cairo boundary: a date-only deadline is not overdue during that Cairo day', () => {
  const deadline = resolveDeadline('2026-12-27T00:00:00+00:00', '2026-12-27');
  assert.equal(deadline, '2026-12-27T21:59:59.999Z');
  assert.equal(isOverdue(deadline, 'assigned', new Date('2026-12-27T00:00:00Z')), false);
  assert.equal(isOverdue(deadline, 'submitted', new Date('2026-12-27T21:59:59.999Z')), false);
  assert.equal(isOverdue(deadline, 'assigned', new Date('2026-12-27T22:00:00Z')), true);
  // Approved work is never overdue; no deadline is never overdue.
  assert.equal(isOverdue(deadline, 'approved', new Date('2027-01-01T00:00:00Z')), false);
  assert.equal(isOverdue(null, 'assigned', new Date('2027-01-01T00:00:00Z')), false);
  // Timestamp deadlines (work slice) keep their exact instant.
  assert.equal(resolveDeadline('2026-12-15T17:00:00.000Z', null), '2026-12-15T17:00:00.000Z');
});

test('legacy tracking statuses map onto the canonical states', () => {
  const now = new Date('2026-12-27T00:00:00Z');
  const row = (legacyStatus: string) => normalizeAssignment({
    source: 'legacy',
    assignmentId: `legacy:1:7`,
    taskId: 'legacy:1',
    title: 'T',
    legacyStatus,
    deadlineDate: '2026-12-20',
    deadline: '2026-12-20T00:00:00+00:00',
    points: '5',
    memberId: '7',
  }, now);
  assert.equal(row('approved').state, 'approved');
  assert.equal(row('under_review').state, 'submitted');
  assert.equal(row('rejected').state, 'revision_requested');
  assert.equal(row('in_progress').state, 'in_progress');
  assert.equal(row('weird').state, 'assigned');
  assert.equal(row('weird').overdue, true, 'date-only 2026-12-20 is past by 2026-12-27');
  assert.equal(row('approved').overdue, false);
  assert.equal(row('approved').actionable, false, 'legacy rows are read-only');
  assert.equal(row('approved').points, 5);
  assert.equal(row('approved').memberId, 7);
  const work = normalizeAssignment({ source: 'work', assignmentId: 'a', taskId: 't', state: 'submitted' }, now);
  assert.equal(work.state, 'submitted');
  assert.equal(work.actionable, true);
});

test('summary and Dashboard stats are derived from the same canonical rows', () => {
  const now = new Date('2026-12-27T00:00:00Z');
  const rows = [
    { source: 'legacy', assignmentId: 'legacy:1:1', taskId: 'legacy:1', title: 'A', legacyStatus: 'approved', deadlineDate: '2026-12-20', memberId: 1 },
    { source: 'legacy', assignmentId: 'legacy:1:2', taskId: 'legacy:1', title: 'A', legacyStatus: 'under_review', deadlineDate: '2026-12-20', memberId: 2 },
    { source: 'legacy', assignmentId: 'legacy:2:2', taskId: 'legacy:2', title: 'B', legacyStatus: 'assigned', deadlineDate: '2027-01-01', memberId: 2 },
    { source: 'work', assignmentId: 'w1', taskId: 't1', title: 'C', state: 'assigned', deadline: '2026-12-15T17:00:00Z', memberId: 3 },
  ];
  const { counts, items, groups } = buildCanonical(rows, now);
  assert.deepEqual(counts, { total: 4, assigned: 2, inProgress: 0, underReview: 1, approved: 1, revisionRequested: 0, overdue: 2 });
  assert.deepEqual(summarize(items), counts);
  assert.equal(groups.length, 3);
  assert.equal(items[0].overdue, true, 'overdue rows sort first');

  const members = [
    { id: 2, full_name: 'Two' },
  ] as never[];
  const base = { approvedTasks: 99, underReview: 99, inProgress: 99, overdue: 99, notStarted: 99, lateMembers: [] } as never;
  const stats = withCanonicalTaskStats(base, members, {
    ...counts,
    lateAssignments: items
      .filter((i) => i.overdue)
      .map((i) => ({ memberId: i.memberId as number, memberName: i.memberId === 3 ? 'Three Fallback' : i.memberName, taskTitle: i.title, taskId: i.taskId })),
  });
  assert.equal(stats.approvedTasks, 1);
  assert.equal(stats.underReview, 1);
  assert.equal(stats.overdue, 2);
  assert.equal(stats.notStarted, 2);
  assert.equal(stats.lateMembers.length, stats.overdue, 'missing member rows must never drop overdue assignments');
  assert.deepEqual(stats.lateMembers.map((l) => l.member.full_name), ['Three Fallback', 'Two']);
});

test('filter parsing is strict', () => {
  assert.equal(parseTaskFilter('overdue'), 'overdue');
  assert.equal(parseTaskFilter('review'), 'review');
  assert.equal(parseTaskFilter('nope'), 'all');
  assert.equal(parseTaskFilter(undefined), 'all');
});

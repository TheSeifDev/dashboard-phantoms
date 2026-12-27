import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTeamActivity } from '../src/features/dashboard/teamActivity';

test('Dashboard combines ledger approvals, GitHub history, and current canonical submissions without inventing member approvals', () => {
  const activity = buildTeamActivity({
    year: 2026,
    contributions: {
      today: '2026-12-27',
      days: [{ date: '2026-12-27', count: 3 }],
    } as never,
    members: [{ id: 7, full_name: 'Amina' }] as never,
    taskGroups: [
      {
        taskId: 'work:submitted',
        title: 'Reviewable task',
        assignments: [{
          memberId: 7,
          state: 'under_review',
          updatedAt: '2026-12-27T09:00:00.000Z',
          submissionUrl: 'https://example.org/proof',
          note: 'Ready for review',
        }],
      },
      {
        taskId: 'work:approved',
        title: 'Previously approved task',
        assignments: [{
          memberId: 7,
          state: 'approved',
          updatedAt: '2026-12-26T09:00:00.000Z',
        }],
      },
    ] as never,
    githubLinks: [{ memberId: 7, handle: 'amina' }],
    githubCalendars: new Map([
      ['amina', { year: 2026, days: { '2026-12-27': 4 } } as never],
    ]),
  });

  const today = activity.byDate.get('2026-12-27');
  assert.equal(today?.approvals, 3, 'approval volume comes only from the authorized ledger aggregate');
  assert.equal(today?.github, 4, 'GitHub contribution history is preserved');
  assert.equal(today?.total, 7, 'the main calendar count remains ledger + GitHub');
  assert.equal(today?.deliveries.length, 1, 'current under-review canonical assignments appear as submissions');
  assert.equal(activity.totals.deliveries, 1, 'historical approved assignments are not re-labelled as current deliveries');
  assert.equal(activity.members[0]?.submitted, 1);
  assert.equal(activity.members[0]?.approved, undefined, 'member-level approvals are not inferred from an aggregate daily count');
  assert.equal(activity.members[0]?.github, 4);
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCanonical } from '../src/next/tasks/canonical';
import { countTaskFilters, filterTaskGroups, summarizeMemberTasks } from '../src/next/components/TasksWorkspaceView';

const NOW = new Date('2026-12-27T00:00:00.000Z');

function mixedGroup() {
  return buildCanonical([
    {
      source: 'work', assignmentId: 'approved-assignment', taskId: 'mixed-task',
      title: 'Mixed outcome', state: 'approved', memberId: 1, memberName: 'Amina',
    },
    {
      source: 'work', assignmentId: 'rejected-assignment', taskId: 'mixed-task',
      title: 'Mixed outcome', state: 'rejected', memberId: 2, memberName: 'Rami',
    },
  ], NOW).groups;
}

test('group views use aggregate state while List filters assignments by their individual state', () => {
  const groups = mixedGroup();
  assert.equal(groups[0].state, 'rejected');

  const approvedGroupView = filterTaskGroups(groups, 'approved', '');
  const rejectedGroupView = filterTaskGroups(groups, 'rejected', '');
  assert.deepEqual(approvedGroupView, [], 'mixed group must not appear under Approved');
  assert.equal(rejectedGroupView.length, 1, 'mixed group appears under its aggregate Rejected state');
  assert.deepEqual(rejectedGroupView[0].assignments.map((assignment) => assignment.state), ['approved', 'rejected']);

  const approvedList = filterTaskGroups(groups, 'approved', '', true);
  const rejectedList = filterTaskGroups(groups, 'rejected', '', true);
  assert.equal(approvedList.length, 1);
  assert.deepEqual(approvedList[0].assignments.map((assignment) => assignment.state), ['approved']);
  assert.equal(rejectedList.length, 1);
  assert.deepEqual(rejectedList[0].assignments.map((assignment) => assignment.state), ['rejected']);
});

test('filter tab counts count groups in Board/Folders and individual rows in List', () => {
  const groups = mixedGroup();
  const groupCounts = countTaskFilters(groups);
  const listCounts = countTaskFilters(groups, true);

  assert.equal(groupCounts.all, 1);
  assert.equal(groupCounts.approved, 0);
  assert.equal(groupCounts.rejected, 1);
  assert.equal(listCounts.all, 2);
  assert.equal(listCounts.approved, 1);
  assert.equal(listCounts.rejected, 1);
});

test('Needs Revision filter is exact and group views follow aggregate group state', () => {
  const groups = buildCanonical([
    {
      source: 'work', assignmentId: 'revision-a', taskId: 'revision-task',
      title: 'Revision task', state: 'revision_requested', memberId: 1, memberName: 'Amina',
    },
    {
      source: 'work', assignmentId: 'revision-b', taskId: 'revision-task',
      title: 'Revision task', state: 'changes_requested', memberId: 2, memberName: 'Rami',
    },
    {
      source: 'work', assignmentId: 'started-a', taskId: 'active-task',
      title: 'Active task', state: 'started', memberId: 3, memberName: 'Nour',
    },
    {
      source: 'work', assignmentId: 'revision-c', taskId: 'active-task',
      title: 'Active task', state: 'revision_requested', memberId: 4, memberName: 'Sami',
    },
  ], NOW).groups;

  const revisionGroups = filterTaskGroups(groups, 'revision', '');
  const progressGroups = filterTaskGroups(groups, 'progress', '');
  assert.deepEqual(revisionGroups.map((group) => group.taskId), ['revision-task']);
  assert.deepEqual(progressGroups.map((group) => group.taskId), ['active-task']);

  const revisionRows = filterTaskGroups(groups, 'revision', '', true);
  const progressRows = filterTaskGroups(groups, 'progress', '', true);
  assert.deepEqual(revisionRows.flatMap((group) => group.assignments.map((assignment) => assignment.assignmentId)).sort(), [
    'revision-a', 'revision-b', 'revision-c',
  ]);
  assert.deepEqual(progressRows.flatMap((group) => group.assignments.map((assignment) => assignment.assignmentId)), ['started-a']);
  assert.equal(countTaskFilters(groups).revision, 1, 'group tab count follows aggregate state');
  assert.equal(countTaskFilters(groups, true).revision, 3, 'List tab count follows individual revision states');
});

test('List member search only returns matching assignments after applying the state filter', () => {
  const groups = buildCanonical([
    {
      source: 'work', assignmentId: 'amina-assignment', taskId: 'mixed-search-task',
      title: 'Mixed outcome', state: 'assigned', memberId: 1, memberName: 'Amina',
    },
    {
      source: 'work', assignmentId: 'rami-assignment', taskId: 'mixed-search-task',
      title: 'Mixed outcome', state: 'approved', memberId: 2, memberName: 'Rami',
    },
  ], NOW).groups;

  const memberSearch = filterTaskGroups(groups, 'all', 'Rami', true);
  assert.deepEqual(memberSearch.flatMap((group) => group.assignments.map((assignment) => assignment.assignmentId)), ['rami-assignment']);
  const memberIdSearch = filterTaskGroups(groups, 'all', '2', true);
  assert.deepEqual(memberIdSearch.flatMap((group) => group.assignments.map((assignment) => assignment.assignmentId)), ['rami-assignment']);
  assert.deepEqual(filterTaskGroups(groups, 'assigned', 'Rami', true), [], 'a non-matching state row stays hidden');

  const titleSearch = filterTaskGroups(groups, 'all', 'Mixed outcome', true);
  assert.deepEqual(titleSearch.flatMap((group) => group.assignments.map((assignment) => assignment.assignmentId)), [
    'amina-assignment', 'rami-assignment',
  ], 'a group-field match keeps all rows permitted by the state filter');
  const assignedTitleSearch = filterTaskGroups(groups, 'assigned', 'Mixed outcome', true);
  assert.deepEqual(assignedTitleSearch.flatMap((group) => group.assignments.map((assignment) => assignment.assignmentId)), ['amina-assignment']);
});

test('overdue and search filters remain scoped to actual matching assignments and searchable groups', () => {
  const groups = buildCanonical([
    {
      source: 'work', assignmentId: 'late-assignment', taskId: 'searchable-task',
      title: 'Searchable task', state: 'assigned', deadline: '2026-12-20T00:00:00.000Z',
      memberId: 1, memberName: 'Amina',
    },
    {
      source: 'work', assignmentId: 'late-assignment-2', taskId: 'searchable-task',
      title: 'Searchable task', state: 'assigned', deadline: '2026-12-21T00:00:00.000Z',
      memberId: 3, memberName: 'Nour',
    },
    {
      source: 'work', assignmentId: 'approved-assignment', taskId: 'searchable-task',
      title: 'Searchable task', state: 'approved', memberId: 2, memberName: 'Rami',
    },
  ], NOW).groups;

  const overdueGroupView = filterTaskGroups(groups, 'overdue', '  SEARCHABLE  ');
  const overdueList = filterTaskGroups(groups, 'overdue', 'searchable', true);
  assert.equal(overdueGroupView.length, 1, 'overdue group remains visible by its aggregate overdue flag');
  assert.deepEqual(overdueList[0].assignments.map((assignment) => assignment.assignmentId), ['late-assignment', 'late-assignment-2']);
  assert.equal(countTaskFilters(groups).overdue, 1, 'Board/Folders KPI counts the overdue task group once');
  assert.equal(countTaskFilters(groups, true).overdue, 2, 'List KPI counts both overdue assignments');
  assert.deepEqual(filterTaskGroups(groups, 'overdue', 'not a match'), []);
  assert.deepEqual(filterTaskGroups(groups, 'overdue', 'not a match', true), []);
});

test('urgent, cancelled, and unknown filters include only their intended active or terminal states', () => {
  const groups = buildCanonical([
    { source: 'work', assignmentId: 'urgent-open', taskId: 'urgent-open-task', title: 'Urgent open', state: 'assigned', priority: 'urgent' },
    { source: 'work', assignmentId: 'urgent-done', taskId: 'urgent-done-task', title: 'Urgent done', state: 'approved', priority: 'urgent' },
    { source: 'work', assignmentId: 'cancelled', taskId: 'cancelled-task', title: 'Cancelled', state: 'cancelled' },
    { source: 'legacy', assignmentId: 'unknown', taskId: 'unknown-task', title: 'Unknown', legacyStatus: 'future_state' },
  ], NOW).groups;

  assert.deepEqual(filterTaskGroups(groups, 'urgent', '').map((group) => group.taskId), ['urgent-open-task']);
  assert.deepEqual(filterTaskGroups(groups, 'cancelled', '').map((group) => group.taskId), ['cancelled-task']);
  assert.deepEqual(filterTaskGroups(groups, 'unknown', '').map((group) => group.taskId), ['unknown-task']);
  assert.deepEqual(filterTaskGroups(groups, 'urgent', '', true).flatMap((group) => group.assignments.map((item) => item.assignmentId)), ['urgent-open']);
  assert.equal(countTaskFilters(groups).urgent, 1);
  assert.equal(countTaskFilters(groups, true).urgent, 1);
  assert.equal(countTaskFilters(groups).cancelled, 1);
  assert.equal(countTaskFilters(groups, true).unknown, 1);
});

test('member-focused filtering shows only tasks assigned to that member with exact per-member status and counts', () => {
  const canonical = buildCanonical([
    // Task 1: Amina approved, Rami rejected
    { source: 'work', assignmentId: 'a1', taskId: 't1', title: 'Shared Spec', state: 'approved', memberId: 1, memberName: 'Amina' },
    { source: 'work', assignmentId: 'a2', taskId: 't1', title: 'Shared Spec', state: 'rejected', memberId: 2, memberName: 'Rami' },
    // Task 2: Amina submitted + overdue, Rami not assigned
    { source: 'work', assignmentId: 'a3', taskId: 't2', title: 'API Contract', state: 'submitted', deadline: '2026-12-20T00:00:00.000Z', memberId: 1, memberName: 'Amina' },
    // Task 3: Amina under_review, Nour assigned
    { source: 'work', assignmentId: 'a4', taskId: 't3', title: 'UI Polish', state: 'under_review', memberId: 1, memberName: 'Amina' },
    { source: 'work', assignmentId: 'a5', taskId: 't3', title: 'UI Polish', state: 'assigned', memberId: 3, memberName: 'Nour' },
    // Task 4: Amina changes_requested
    { source: 'work', assignmentId: 'a6', taskId: 't4', title: 'Auth Guard', state: 'changes_requested', memberId: 1, memberName: 'Amina' },
    // Task 5: Only Rami (must NOT leak when filtering to Amina)
    { source: 'work', assignmentId: 'a7', taskId: 't5', title: 'Backend Only', state: 'in_progress', memberId: 2, memberName: 'Rami' },
    // Task 6: Amina rejected + cancelled assignment ignored
    { source: 'work', assignmentId: 'a8', taskId: 't6', title: 'Legacy Check', state: 'rejected', memberId: 1, memberName: 'Amina' },
    { source: 'work', assignmentId: 'a9', taskId: 't7', title: 'Cancelled Work', state: 'cancelled', memberId: 1, memberName: 'Amina' },
  ], NOW);

  const aminaAll = filterTaskGroups(canonical.groups, 'all', '', false, 1);
  assert.deepEqual(aminaAll.map((g) => g.taskId).sort(), ['t1', 't2', 't3', 't4', 't6']);
  assert.ok(!aminaAll.some((g) => g.taskId === 't5'), 'other team tasks must never leak into member-focused view');
  assert.ok(!aminaAll.some((g) => g.taskId === 't7'), 'cancelled assignments must not appear');
  // On shared task t1, aggregate state was rejected (because of Rami), but for Amina it must be approved!
  assert.equal(aminaAll.find((g) => g.taskId === 't1')?.state, 'approved');

  const aminaApproved = filterTaskGroups(canonical.groups, 'approved', '', false, 1);
  assert.deepEqual(aminaApproved.map((g) => g.taskId), ['t1']);

  const summary = summarizeMemberTasks(canonical.items, 1);
  assert.deepEqual(summary, {
    total: 5,
    notStarted: 0,
    inProgress: 0,
    submitted: 1,
    underReview: 1,
    approved: 1,
    changesRequested: 1,
    rejected: 1,
    overdue: 1,
  });

  const aminaTabCounts = countTaskFilters(canonical.groups, false, 1);
  assert.equal(aminaTabCounts.all, 5);
  assert.equal(aminaTabCounts.approved, 1);
  assert.equal(aminaTabCounts.review, 2);
  assert.equal(aminaTabCounts.revision, 1);
  assert.equal(aminaTabCounts.rejected, 1);
  assert.equal(aminaTabCounts.overdue, 1);
});

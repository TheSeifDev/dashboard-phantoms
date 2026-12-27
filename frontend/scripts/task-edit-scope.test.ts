import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { taskEditScopeForTask, taskEditScopeMatchesTeam } from '../src/next/tasks/task-edit-scope';

const TEAM_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_TEAM_ID = '33333333-3333-4333-8333-333333333333';
const taskEditRoute = readFileSync(new URL('../app/api/work/task-edit/route.ts', import.meta.url), 'utf8');

test('saving a members-scoped task keeps its scope and applies the selected team', () => {
  assert.deepEqual(taskEditScopeForTask('members', OTHER_TEAM_ID), {
    scope: 'members',
    teamId: OTHER_TEAM_ID,
  });
});

test('saving a members-scoped task can add or clear its team without changing scope', () => {
  assert.deepEqual(taskEditScopeForTask('members', TEAM_ID), {
    scope: 'members',
    teamId: TEAM_ID,
  });
  assert.deepEqual(taskEditScopeForTask('members', ''), {
    scope: 'members',
    teamId: null,
  });
});

test('non-members tasks retain team/global conversion based on the selected team', () => {
  assert.deepEqual(taskEditScopeForTask('team', ''), { scope: 'global', teamId: null });
  assert.deepEqual(taskEditScopeForTask('global', TEAM_ID), { scope: 'team', teamId: TEAM_ID });
  assert.deepEqual(taskEditScopeForTask('team', TEAM_ID), { scope: 'team', teamId: TEAM_ID });
});

test('scope/team validation accepts members with null or UUID team and rejects invalid combinations', () => {
  assert.equal(taskEditScopeMatchesTeam('members', TEAM_ID), true);
  assert.equal(taskEditScopeMatchesTeam('members', null), true);
  assert.equal(taskEditScopeMatchesTeam('members', undefined), false);
  assert.equal(taskEditScopeMatchesTeam('members', 'not-a-uuid'), false);
  assert.equal(taskEditScopeMatchesTeam('members', 42), false);
  assert.equal(taskEditScopeMatchesTeam('team', TEAM_ID), true);
  assert.equal(taskEditScopeMatchesTeam('team', null), false);
  assert.equal(taskEditScopeMatchesTeam('team', 'not-a-uuid'), false);
  assert.equal(taskEditScopeMatchesTeam('global', null), true);
  assert.equal(taskEditScopeMatchesTeam('global', TEAM_ID), false);
  assert.equal(taskEditScopeMatchesTeam('global', undefined), false);
  assert.equal(taskEditScopeMatchesTeam(undefined, null), false);
});

test('task-edit route applies the tested scope/team validation before RPC dispatch', () => {
  assert.match(taskEditRoute, /!taskEditScopeMatchesTeam\(input\.scope,\s*input\.teamId\)/);
  assert.match(taskEditRoute, /p_workspace:\s*workspace\.kind/);
  assert.match(taskEditRoute, /action:\s*'edit'/);
});

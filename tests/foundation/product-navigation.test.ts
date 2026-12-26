import test from 'node:test';
import assert from 'node:assert/strict';
import { shellWorkspaces, navigationItems, workspaceFromLocation } from '../../apps/web/lib/workspace-navigation.ts';

const a = '11111111-1111-1111-1111-111111111111';
const b = '22222222-2222-2222-2222-222222222222';
for (const role of ['head', 'monitor']) {
  test(`${role} retains member access and only the authorized team navigation`, () => {
    const workspaces = shellWorkspaces(true, { teams: [
      { team_id: a, name: 'Team A', role, permissions: { dashboard: true, tasks: true } },
      { team_id: b, name: 'Team B', role: 'member', permissions: { tasks: true } },
    ] });
    assert.deepEqual(workspaces.map(w => w.kind), ['member', 'team']);
    assert.equal(workspaceFromLocation(`/team/${b}/tasks`, workspaces), undefined);
    assert.ok(navigationItems(workspaces[1]).some(item => item.href === `/team/${a}/tasks`));
    assert.ok(!navigationItems(workspaces[1]).some(item => item.href.endsWith('/members')));
  });
}
test('owner and admin navigation follow their server projection', () => {
  const admin = shellWorkspaces(false, { role: 'admin', permissions: { tasks: true, members: false } })[0];
  assert.ok(navigationItems(admin).some(item => item.href === '/admin/tasks'));
  assert.ok(!navigationItems(admin).some(item => item.href === '/admin/members'));
  const owner = shellWorkspaces(false, { role: 'owner' })[0];
  assert.ok(navigationItems(owner).some(item => item.href === '/admin/access'));
  assert.deepEqual(shellWorkspaces(false, { role: 'member' }), []);
});

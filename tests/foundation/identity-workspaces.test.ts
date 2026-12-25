import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availableWorkspaces, defaultWorkspace, selectWorkspace, SessionOwner } from '../../packages/domain/src/index.ts';
import type { Principal } from '../../packages/domain/src/index.ts';
import { authorizeCommand, DomainError } from '../../packages/api/src/index.ts';

const member: Principal = { userId: 'u1', memberId: 1, globalRole: null, globalPermissions: [], teamSeats: [] };
const head: Principal = { ...member, teamSeats: [{ teamId: 'red', role: 'head', permissions: ['tasks'], active: true }] };
const monitor: Principal = { ...member, teamSeats: [{ teamId: 'red', role: 'monitor', permissions: ['dashboard'], active: true }] };
const admin: Principal = { ...member, globalRole: 'admin', globalPermissions: ['tasks'] };
const owner: Principal = { ...member, globalRole: 'owner', globalPermissions: [] };
const resolver = (principal: Principal | null) => ({ resolve: async () => principal });

test('all five roles expose the correct workspace choices', () => {
  assert.deepEqual(availableWorkspaces(member).map((w) => w.kind), ['member']);
  assert.deepEqual(availableWorkspaces(head).map((w) => w.kind), ['member', 'team']);
  assert.deepEqual(availableWorkspaces(monitor).map((w) => w.kind), ['member', 'team']);
  assert.deepEqual(availableWorkspaces(admin).map((w) => w.kind), ['member', 'admin']);
  assert.deepEqual(availableWorkspaces(owner).map((w) => w.kind), ['member', 'admin']);
  assert.equal(defaultWorkspace(head)?.kind, 'member');
});

test('switching requires an existing grant and preserves the member option for a head', () => {
  assert.equal(selectWorkspace(head, { kind: 'team', teamId: 'red' })?.role, 'head');
  assert.equal(selectWorkspace(head, { kind: 'member' })?.role, 'member');
  assert.equal(selectWorkspace(head, { kind: 'team', teamId: 'blue' }), null);
  assert.equal(selectWorkspace(member, { kind: 'admin' }), null);
});

test('trusted authorization rejects cross-team and cross-role requests', async () => {
  await authorizeCommand(resolver(head), { sessionId: 's', workspace: { kind: 'team', teamId: 'red' }, resourceTeamId: 'red', permission: 'tasks' });
  await assert.rejects(authorizeCommand(resolver(head), { sessionId: 's', workspace: { kind: 'team', teamId: 'red' }, resourceTeamId: 'blue', permission: 'tasks' }), DomainError);
  await assert.rejects(authorizeCommand(resolver(monitor), { sessionId: 's', workspace: { kind: 'team', teamId: 'red' }, resourceTeamId: 'red', permission: 'tasks' }), DomainError);
  await assert.rejects(authorizeCommand(resolver(member), { sessionId: 's', workspace: { kind: 'admin' }, permission: 'tasks' }), DomainError);
  await assert.rejects(authorizeCommand(resolver(admin), { sessionId: 's', workspace: { kind: 'admin' }, permission: 'identity_governance' }), DomainError);
  await authorizeCommand(resolver(owner), { sessionId: 's', workspace: { kind: 'admin' }, permission: 'identity_governance' });
  await assert.rejects(authorizeCommand(resolver(null), { sessionId: 's', workspace: { kind: 'member' }, resourceMemberId: 1, permission: 'tasks' }), (error: unknown) => error instanceof DomainError && error.code === 'UNAUTHENTICATED');
});

test('member scope is checked against verified identity', async () => {
  await authorizeCommand(resolver(head), { sessionId: 's', workspace: { kind: 'member' }, resourceMemberId: 1, permission: 'tasks' });
  await assert.rejects(authorizeCommand(resolver(head), { sessionId: 's', workspace: { kind: 'member' }, resourceMemberId: 2, permission: 'tasks' }), DomainError);
});

test('session owner handles expiry, stale updates, recovery, and workspace reset', () => {
  const session = new SessionOwner();
  assert.equal(session.accept({ userId: 'u1', sessionId: 's1', epoch: 2, expiresAt: 200 }, 100), 'active');
  assert.equal(session.setWorkspace(head, { kind: 'team', teamId: 'red' }, 100), true);
  assert.equal(session.setWorkspace(head, { kind: 'team', teamId: 'blue' }, 100), false);
  assert.equal(session.setWorkspace({ ...head, userId: 'u2' }, { kind: 'member' }, 100), false);
  assert.equal(session.snapshot(100)?.activeWorkspace?.teamId, 'red');
  assert.equal(session.accept({ userId: 'u1', sessionId: 's0', epoch: 1, expiresAt: 200 }, 100), 'stale');
  assert.equal(session.accept({ userId: 'u2', sessionId: 's2', epoch: 2, expiresAt: 200 }, 100), 'identity_mismatch');
  assert.equal(session.snapshot(200), null);
  assert.equal(session.recover({ userId: 'u1', sessionId: 's3', epoch: 3, expiresAt: 300 }, 210), 'active');
  assert.equal(session.snapshot(210)?.activeWorkspace, null);
  session.revoke();
  assert.equal(session.inspect(210), 'missing');
});

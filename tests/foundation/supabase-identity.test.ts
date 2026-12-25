import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorizeCommand, DomainError, SupabaseIdentityResolver } from '../../packages/api/src/index.ts';
import type { SupabaseIdentityGateway } from '../../packages/api/src/index.ts';
import { SessionOwner } from '../../packages/domain/src/index.ts';
import { projectLegacyAccess } from '../../frontend/src/foundation/access-projection.ts';
import { createSessionQuery } from '../../frontend/src/foundation/server/session-query.ts';

function token(sessionId = 'session-1'): string {
  const payload = btoa(JSON.stringify({ session_id: sessionId }));
  return `x.${payload}.y`;
}

function gateway(role: 'owner' | 'admin' | 'head' | 'monitor' | 'member', overrides: Partial<SupabaseIdentityGateway> = {}): SupabaseIdentityGateway {
  return {
    getUser: async () => ({ id: 'u1' }),
    isSessionLive: async () => true,
    getAdminAccess: async () => ({
      role: role === 'owner' || role === 'admin' ? role : null,
      is_owner: role === 'owner',
      permissions: role === 'admin' ? { tasks: true } : {},
      teams: role === 'head' || role === 'monitor' ? [{ team_id: 'red', role, permissions: role === 'head' ? { tasks: true } : { dashboard: true } }] : [],
    }),
    getMemberAccess: async () => ({ member_id: 1, active: true }),
    ...overrides,
  };
}

test('resolver authorizes Owner, Admin, Head, Monitor, and Member from current grants', async () => {
  const cases = [
    { role: 'owner', workspace: { kind: 'admin' as const }, permission: 'identity_governance' as const },
    { role: 'admin', workspace: { kind: 'admin' as const }, permission: 'tasks' as const },
    { role: 'head', workspace: { kind: 'team' as const, teamId: 'red' }, resourceTeamId: 'red', permission: 'tasks' as const },
    { role: 'monitor', workspace: { kind: 'team' as const, teamId: 'red' }, resourceTeamId: 'red', permission: 'dashboard' as const },
    { role: 'member', workspace: { kind: 'member' as const }, resourceMemberId: 1, permission: 'tasks' as const },
  ] as const;
  for (const item of cases) {
    const resolver = new SupabaseIdentityResolver(gateway(item.role));
    assert.equal((await authorizeCommand(resolver, { sessionId: token(), ...item })).userId, 'u1');
  }
});

test('cross-team, cross-member, and revoked permission are denied on every command', async () => {
  const head = new SupabaseIdentityResolver(gateway('head'));
  await assert.rejects(authorizeCommand(head, { sessionId: token(), workspace: { kind: 'team', teamId: 'red' }, resourceTeamId: 'blue', permission: 'tasks' }), DomainError);
  await assert.rejects(authorizeCommand(head, { sessionId: token(), workspace: { kind: 'member' }, resourceMemberId: 2, permission: 'tasks' }), DomainError);
  const revoked = new SupabaseIdentityResolver(gateway('admin', { getAdminAccess: async () => ({ role: 'admin', permissions: { tasks: false } }) }));
  await assert.rejects(authorizeCommand(revoked, { sessionId: token(), workspace: { kind: 'admin' }, permission: 'tasks' }), DomainError);
});

test('revoked Auth session and failed database checks fail closed', async () => {
  const stale = new SupabaseIdentityResolver(gateway('owner', { isSessionLive: async () => false }));
  await assert.rejects(authorizeCommand(stale, { sessionId: token(), workspace: { kind: 'admin' }, permission: 'tasks' }), (error: unknown) => error instanceof DomainError && error.code === 'UNAUTHENTICATED');
  const failed = new SupabaseIdentityResolver(gateway('owner', { getAdminAccess: async () => { throw new Error('database unavailable'); } }));
  assert.equal(await failed.resolve(token()), null);
});

test('frontend projection cannot authorize a command', async () => {
  const forged = projectLegacyAccess('u1', 1, { is_owner: true, role: 'owner', permissions: { tasks: true }, teams: [] } as never);
  assert.equal(forged.globalRole, 'owner');
  const server = new SupabaseIdentityResolver(gateway('member'));
  await assert.rejects(authorizeCommand(server, { sessionId: token(), workspace: { kind: 'admin' }, permission: 'tasks' }), DomainError);
});

test('workspace switch and recovery require the current verified identity', async () => {
  const resolver = new SupabaseIdentityResolver(gateway('head'));
  const principal = await resolver.resolve(token());
  assert.ok(principal);
  const owner = new SessionOwner();
  assert.equal(owner.accept({ userId: 'u1', sessionId: 'session-1', expiresAt: 200, epoch: 1 }, 100), 'active');
  assert.equal(owner.setWorkspace(principal, { kind: 'team', teamId: 'red' }, 100), true);
  assert.equal(owner.setWorkspace(principal, { kind: 'member' }, 100), true);
  assert.equal(owner.setWorkspace(principal, { kind: 'team', teamId: 'blue' }, 100), false);
  assert.equal(owner.recover({ userId: 'u1', sessionId: 'session-2', expiresAt: 300, epoch: 2 }, 210), 'active');
  assert.equal(owner.snapshot(210)?.activeWorkspace, null);
});

test('server session query binds id to user, expiry, and ban state', async () => {
  let captured = '';
  const sessions = createSessionQuery({ query: async (sql, parameters) => {
    captured = sql;
    assert.deepEqual(parameters, ['s1', 'u1']);
    return { rows: [{ live: true }] } as never;
  } });
  assert.equal(await sessions.isLive('s1', 'u1'), true);
  assert.match(captured, /auth\.sessions/);
  assert.match(captured, /s\.user_id = \$2::uuid/);
  assert.match(captured, /s\.not_after/);
  assert.match(captured, /u\.banned_until/);
});

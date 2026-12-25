import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  asInstant,
  asLocalDate,
  canAccessWorkspace,
  formatCairoDateTime,
  hasPermission,
  normalizeIdentityContext,
} from '../../packages/domain/src/index.ts';
import type { IdentityContext } from '../../packages/domain/src/index.ts';

const member: IdentityContext = {
  userId: 'user-1',
  memberId: 42,
  roles: ['member'],
  workspaces: [{ workspace: 'member', permissions: ['tasks'] }],
};

test('workspace contracts distinguish member and admin access', () => {
  assert.equal(canAccessWorkspace(member, 'member'), true);
  assert.equal(canAccessWorkspace(member, 'admin'), false);
  assert.equal(hasPermission(member, 'member', 'tasks'), true);
  assert.equal(hasPermission(member, 'admin', 'tasks'), false);
});

test('identity normalization removes duplicate roles and permissions', () => {
  const normalized = normalizeIdentityContext({
    ...member,
    roles: ['member', 'member'],
    workspaces: [{ workspace: 'member', permissions: ['tasks', 'tasks'] }],
  });
  assert.deepEqual(normalized.roles, ['member']);
  assert.deepEqual(normalized.workspaces[0]?.permissions, ['tasks']);
});

test('date-time policy rejects floating timestamps and preserves Cairo display policy', () => {
  assert.equal(asInstant('2026-12-25T10:00:00Z'), '2026-12-25T10:00:00Z');
  assert.equal(asLocalDate('2026-12-25'), '2026-12-25');
  assert.throws(() => asInstant('2026-12-25T10:00:00'));
  assert.match(formatCairoDateTime('2026-12-25T10:00:00Z', 'en-GB'), /25 Dec 2026/);
  assert.match(formatCairoDateTime('2026-12-25T10:00:00.123456+00:00', 'en-GB'), /25 Dec 2026/);
});


import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planProductMigration } from './product-migration-dry-run.mjs';
test('plans deterministic assignments without writes and rejects invented history', () => {
  const snapshot = { members: [{ id: 1 },{ id: 2 }], tasks: [{ id: 7, title: 'Fixture', assigned_to: [1,1,2],
    tracking: { 1: { status: 'pending' }, 2: { status: 'approved', updated_at: '2026-01-01T00:00:00Z' } } }] };
  const plan = planProductMigration(snapshot);
  assert.deepEqual(planProductMigration(snapshot), plan);
  assert.equal(plan.summary.writes, 0);
  assert.equal(plan.summary.rollbackKeysUnique, true);
  assert.deepEqual(plan.conflicts.map(c => c.reason), ['invalid_or_duplicate_member','review_history_required']);
  const prior = Object.fromEntries(plan.mappings.map(m => [m.sourceKey,m.fingerprint]));
  snapshot.tasks[0].title = 'Changed';
  assert.ok(planProductMigration(snapshot, prior).conflicts.some(c => c.reason === 'changed_source'));
});
test('ALL requires a historical membership snapshot', () => {
  const plan = planProductMigration({ members: [{ id: 1 }], tasks: [{ id: 1, title: 'Fixture', assigned_to: 'ALL' }] });
  assert.equal(plan.conflicts[0].reason, 'unknown_audience');
});

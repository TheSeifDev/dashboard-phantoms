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
test('preserves evidence without delivery and reconciles reversals once', () => {
  const snapshot = {members:[{id:1}],notes:[{id:4,text:'Evidence',target_member_id:1}],
    notifications:[{id:8,member_id:1,status:'sent'}],
    task_contribution_events:[
      {event_id:1,task_id:2,member_id:1,event_type:'approved'},
      {event_id:2,task_id:2,member_id:1,event_type:'reversed'},
      {event_id:3,task_id:3,member_id:1,event_type:'approved'}]};
  const plan = planProductMigration(snapshot);
  assert.deepEqual(plan.ranking,[{memberId:'1',approvedTasks:1}]);
  assert.equal(plan.mappings.find(m => m.target === 'legacy_notifications').payload.deliver,false);
  assert.equal(plan.mappings.find(m => m.target === 'legacy_notes').payload.text,'Evidence');
  assert.equal(plan.summary.deliveries,0);
  const reordered = {...snapshot,notes:[{target_member_id:1,text:'Evidence',id:4}]};
  assert.equal(planProductMigration(reordered).mappings.find(m => m.target === 'legacy_notes').fingerprint,
    plan.mappings.find(m => m.target === 'legacy_notes').fingerprint);
});

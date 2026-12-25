import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const id = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 && String(Number(value)) === String(value);
const explicitInstant = value => typeof value === 'string' && /T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(value) && !Number.isNaN(Date.parse(value));
const states = { pending: 'assigned', in_progress: 'in_progress', under_review: 'submitted', revision_requested: 'revision_requested', approved: 'approved' };

/** Pure planning only. No database, network, delivery, or mutation interface. */
export function planProductMigration(snapshot, prior = {}) {
  const mappings = [], conflicts = [], seen = new Set();
  const members = new Set((snapshot.members ?? []).map(m => String(m.id)).filter(id));
  const add = (table, key, source, target, payload) => {
    const sourceKey = `${table}:${key}`;
    const fingerprint = digest(source);
    if (seen.has(sourceKey)) { conflicts.push({ sourceKey, reason: 'duplicate_source' }); return; }
    seen.add(sourceKey);
    if (prior[sourceKey] && prior[sourceKey] !== fingerprint) { conflicts.push({ sourceKey, reason: 'changed_source' }); return; }
    mappings.push({ sourceKey, fingerprint, target, payload });
  };
  for (const task of snapshot.tasks ?? []) {
    if (!id(task.id) || typeof task.title !== 'string' || !task.title.trim()) {
      conflicts.push({ sourceKey: `tasks:${task.id}`, reason: 'invalid_task' }); continue;
    }
    add('tasks', task.id, task, 'work_tasks', { title: task.title, description: task.description ?? '' });
    const targets = task.assigned_to === 'ALL' ? task.historical_member_ids : task.assigned_to;
    if (!Array.isArray(targets)) { conflicts.push({ sourceKey: `tasks:${task.id}`, reason: 'unknown_audience' }); continue; }
    const unique = new Set();
    for (const raw of targets) {
      const member = String(raw);
      if (!id(raw) || !members.has(member) || unique.has(member)) {
        conflicts.push({ sourceKey: `tasks:${task.id}:${member}`, reason: 'invalid_or_duplicate_member' }); continue;
      }
      unique.add(member);
      const tracking = task.tracking?.[member] ?? { status: 'pending' };
      if (!Object.hasOwn(states, tracking.status)) {
        conflicts.push({ sourceKey: `tasks:${task.id}:${member}`, reason: 'unknown_state' }); continue;
      }
      if (tracking.status !== 'pending' && !explicitInstant(tracking.updated_at)) {
        conflicts.push({ sourceKey: `tasks:${task.id}:${member}`, reason: 'missing_timestamp' }); continue;
      }
      // Historical approvals lack a verified reviewer or submission in many rows.
      // Keep the evidence in the source and require review before constructing history.
      if (['under_review','revision_requested','approved'].includes(tracking.status)) {
        conflicts.push({ sourceKey: `tasks:${task.id}:${member}`, reason: 'review_history_required' }); continue;
      }
      add('assignments', `${task.id}:${member}`, tracking, 'work_assignments',
        { taskSourceId: task.id, memberId: Number(member), state: states[tracking.status] });
    }
  }
  for (const [table,target] of [['notes','legacy_notes'],['member_evaluations','legacy_evaluations'],
    ['task_contribution_events','legacy_contributions'],['notifications','legacy_notifications'],['meetings','legacy_meetings']]) {
    for (const row of snapshot[table] ?? []) {
      if (!id(row.id ?? row.event_id)) { conflicts.push({ sourceKey: table, reason: 'invalid_id' }); continue; }
      add(table, row.id ?? row.event_id, row, target, { sourceId: row.id ?? row.event_id });
    }
  }
  const rollback = mappings.map(m => m.sourceKey);
  return { mappings, conflicts, rollback, summary: { mapped: mappings.length, conflicts: conflicts.length,
    rollbackKeysUnique: new Set(rollback).size === rollback.length, writes: 0 } };
}
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) { console.error('Provide a local snapshot JSON path.'); process.exitCode = 1; }
  else {
    try {
      const result = planProductMigration(JSON.parse(readFileSync(file,'utf8')));
      console.log(JSON.stringify(result.summary));
      if (result.conflicts.length || !result.summary.rollbackKeysUnique) process.exitCode = 1;
    } catch { console.error('Could not validate local snapshot.'); process.exitCode = 1; }
  }
}

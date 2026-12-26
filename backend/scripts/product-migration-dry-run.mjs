import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])])) : value;
const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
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
    add('tasks', task.id, task, 'work_tasks', { title: task.title, description: task.description ?? '',
      legacyDeadline:task.deadline_date ?? null, legacyPoints:task.points ?? task.bonus ?? null });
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
  const fields = {
    notes:['text','target_member_id','target_name','author','author_role','created_at','date','team_id'],
    member_evaluations:['member_id','title','grade','points','feedback','kind','bonus_note_id','team_id','created_by','created_at'],
    member_strikes:['member_id','evaluation_id','reason','issued_by','created_at'],
    task_contribution_events:['task_id','member_id','event_type','occurred_at','actor_user_id','provenance'],
    member_infinite_bonus_events:['member_id','enabled','reason','actor_user_id','occurred_at'],
    notifications:['member_id','type','created_at','read_at','dedup_key','status'],
    meetings:['title','description','mode','starts_at','duration_minutes','location','online_url','audience','status'],
    meeting_attendance:['meeting_id','member_id','method','marked_at'],
  };
  for (const [table,target] of [['notes','legacy_notes'],['member_evaluations','legacy_evaluations'],
    ['member_strikes','legacy_strikes'],['task_contribution_events','legacy_contributions'],
    ['member_infinite_bonus_events','legacy_infinite_bonus'],['notifications','legacy_notifications'],
    ['meetings','legacy_meetings'],['meeting_attendance','legacy_attendance']]) {
    for (const row of snapshot[table] ?? []) {
      if (!id(row.id ?? row.event_id)) { conflicts.push({ sourceKey: table, reason: 'invalid_id' }); continue; }
      const preserved = Object.fromEntries(fields[table].filter(key => Object.hasOwn(row,key)).map(key => [key,row[key]]));
      add(table, row.id ?? row.event_id, row, target, { sourceId: row.id ?? row.event_id, ...preserved,
        ...(table === 'notifications' ? {deliver:false} : {}) });
    }
  }
  const scores = new Map();
  const latest = new Map();
  const events = [...(snapshot.task_contribution_events ?? [])].sort((a,b) => Number(a.event_id ?? a.id)-Number(b.event_id ?? b.id));
  for (const event of events) {
    const key = `${event.task_id}:${event.member_id}`;
    if (!id(event.task_id) || !id(event.member_id) || !members.has(String(event.member_id)) ||
      !['approved','reversed'].includes(event.event_type)) {
      conflicts.push({sourceKey:`task_contribution_events:${event.event_id ?? event.id}`,reason:'invalid_contribution'}); continue;
    }
    if (latest.get(key) === event.event_type) {
      conflicts.push({sourceKey:`task_contribution_events:${event.event_id ?? event.id}`,reason:'duplicate_contribution_state'}); continue;
    }
    if (event.event_type === 'reversed' && !latest.has(key)) {
      conflicts.push({sourceKey:`task_contribution_events:${event.event_id ?? event.id}`,reason:'unmatched_reversal'}); continue;
    }
    latest.set(key,event.event_type);
  }
  for (const [key,state] of latest) if (state === 'approved') {
    const member = key.split(':')[1]; scores.set(member,(scores.get(member) ?? 0)+1);
  }
  const ranking = [...members].map(memberId => ({memberId,approvedTasks:scores.get(memberId) ?? 0}));
  const rollback = mappings.map(m => m.sourceKey);
  const rollbackKeysUnique = new Set(rollback).size === rollback.length;
  return { mappings, conflicts, rollback, ranking, summary: { mapped: mappings.length, conflicts: conflicts.length,
    rollbackKeysUnique, writes: 0, deliveries:0 } };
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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const RESTRICTED_MEMBER_COLUMNS = new Set(['*', 'session_token', 'push_subscription']);

// Exact live column contracts from PHANTOMS Supabase (`wxwoaputugxwysuhcebv`)
const LIVE_TABLE_COLUMNS = {
  members: new Set([
    'id', 'created_at', 'email', 'full_name', 'completion_rank', 'team_notes', 'residence',
    'work_conditions', 'bio', 'phone', 'device', 'gender', 'meeting_attendance', 'work_status',
    'can_go_alexandria', 'bonus_infinite', 'custom_fields', 'academic_number', 'academic_group',
    'specialization', 'linkedin_url', 'portfolio_url', 'university_email',
  ]),
  tasks: new Set([
    'id', 'created_at', 'title', 'description', 'has_deadline', 'deadline_date',
    'assigned_to', 'tracking', 'bonus_points', 'team_id',
  ]),
  notes: new Set([
    'id', 'created_at', 'text', 'author', 'author_role', 'date',
    'target_member_id', 'target_name', 'source_task_id', 'source_member_id', 'team_id',
  ]),
  teams: new Set([
    'id', 'slug', 'name', 'is_active', 'created_at', 'created_by', 'updated_at',
  ]),
  team_memberships: new Set([
    'team_id', 'member_id', 'status', 'created_at', 'created_by',
    'approved_at', 'approved_by', 'updated_at',
  ]),
  announcements: new Set([
    'id', 'created_at', 'team_id', 'title', 'content', 'target_audience',
    'priority', 'send_push', 'send_whatsapp', 'whatsapp_sent_at',
    'whatsapp_sent_count', 'whatsapp_errors', 'expires_at', 'is_active',
    'created_by', 'read_receipts',
  ]),
};

const KNOWN_RPCS = new Set([
  'get_member_password_access',
  'get_admin_access',
  'has_admin_permission',
  'get_task_contributions',
  'work_task_list',
  'work_canonical_task_assignments',
  'work_canonical_task_assignments_v2',
  'work_task_detail_v2',
  'work_task_targets_v2',
  'work_performance_ranking_v2',
  'work_task_action_v2',
  'work_my_notifications',
  'product_member_snapshot',
  'admin_list_member_deletion_requests',
  'admin_list_meetings',
  'member_meetings',
  'admin_ledger_overview',
  'member_ledger',
  'owner_list_teams',
  'owner_list_team_members',
  'team_list_roster',
  'team_list_custom_fields',
  'team_list_ranking',
  'team_list_evaluations',
  'team_list_notes',
  'admin_resolve_attendance',
  'admin_record_attendance',
  'admin_meeting_roster',
  'member_attendance_card',
]);

/* ── Academic-ID attendance mock state (mirrors the SQL RPC semantics) ── */
const MOCK_MEETINGS = [
  { id: 501, title: 'Weekly Sync', mode: 'offline', starts_at: '2026-12-27T17:00:00.000Z', status: 'scheduled' },
  { id: 502, title: 'Contest Workshop', mode: 'online', starts_at: '2026-12-28T17:00:00.000Z', status: 'scheduled' },
];
const MOCK_ATT_MEMBERS = [
  { id: 4, full_name: 'Mona Member', academic_number: '20260004', teams: ['Web Core'] },
  { id: 11, full_name: 'Ahmed Hassan', academic_number: '20260011', teams: ['Web Core'] },
  { id: 12, full_name: 'Sara Ali', academic_number: '2026-0012', teams: ['Web Core', 'AI'] },
  { id: 13, full_name: 'Omar Khaled', academic_number: '20260013', teams: [] },
];
const attRows = new Map(); // `${meeting}:${member}` -> row
const attReceipts = new Map(); // clientRef -> { actor, request, response }
const attRecordCalls = []; // every record request, for retry assertions
const norm = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const attMemberJson = (member, meetingId) => {
  const row = meetingId ? attRows.get(`${meetingId}:${member.id}`) : null;
  return {
    member_id: member.id,
    full_name: member.full_name,
    academic_number: member.academic_number,
    normalized_academic_id: norm(member.academic_number),
    github: null,
    teams: member.teams,
    work_status: 'active',
    expected: true,
    attendance: row ? { status: row.status, method: row.method, source: row.source, marked_at: row.marked_at } : null,
  };
};
const canRecordAttendance = (roleCfg) => roleCfg?.access?.role === 'owner' || roleCfg?.access?.role === 'admin';
function rpcError(res, code, message) {
  res.writeHead(400, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ code, message }));
}
function handleAttendanceRpc(rpcName, body, roleCfg, res) {
  const ok = (payload) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  if (rpcName === 'member_attendance_card') {
    return ok(attMemberJson(MOCK_ATT_MEMBERS[0], null));
  }
  if (!canRecordAttendance(roleCfg)) return rpcError(res, 'P0001', 'ADMIN_SCOPE_REQUIRED: attendance is admin only');
  const meetingId = Number(body.p_meeting_id);
  const meeting = MOCK_MEETINGS.find((m) => m.id === meetingId);
  if (rpcName === 'admin_resolve_attendance') {
    if (!meeting) return ok({ status: 'meeting_not_found' });
    const code = norm(body.p_code);
    if (!/^[A-Z0-9]{2,32}$/.test(code)) return ok({ status: 'invalid_code' });
    const member = MOCK_ATT_MEMBERS.find((m) => norm(m.academic_number) === code);
    if (!member) return ok({ status: 'not_found', code });
    return ok({ status: 'ok', meeting: { id: meeting.id, status: meeting.status }, member: attMemberJson(member, meeting.id) });
  }
  if (rpcName === 'admin_meeting_roster') {
    if (!meeting) return rpcError(res, 'P0001', 'MEETING_NOT_FOUND');
    const members = MOCK_ATT_MEMBERS.map((m) => {
      const entry = attMemberJson(m, meeting.id);
      const row = entry.attendance;
      return { ...entry, present: Boolean(row && ['present', 'late'].includes(row.status)), status: row?.status ?? null };
    });
    const present = [...attRows.entries()]
      .filter(([key, row]) => key.startsWith(`${meeting.id}:`) && ['present', 'late'].includes(row.status))
      .length;
    return ok({ meeting: { ...meeting, location: null, online_url: null, duration_minutes: 60, audience: { type: 'all' } }, members, expected: members.length, present });
  }
  // admin_record_attendance
  const status = String(body.p_status || 'present');
  const method = String(body.p_method || 'manual');
  const memberId = Number(body.p_member_id);
  const clientRef = body.p_client_ref;
  attRecordCalls.push({ meeting: meetingId, member: memberId, status, method, clientRef });
  if (!meeting) return rpcError(res, 'P0001', 'MEETING_NOT_FOUND');
  const member = MOCK_ATT_MEMBERS.find((m) => m.id === memberId);
  if (!member) return rpcError(res, 'P0001', 'MEMBER_NOT_FOUND');
  if (body.p_code && norm(body.p_code) !== norm(member.academic_number)) return rpcError(res, 'P0001', 'CODE_MISMATCH');
  const markedAt = body.p_marked_at || new Date().toISOString();
  const request = { meeting: meetingId, member: memberId, status, method, marked_at: markedAt };
  if (clientRef && attReceipts.has(clientRef)) {
    const receipt = attReceipts.get(clientRef);
    if (JSON.stringify(receipt.request) === JSON.stringify(request)) return ok(receipt.response);
    return ok({ status: 'conflict', reason: 'idempotency_conflict', attendance: { status: receipt.response.recorded_status, marked_at: receipt.request.marked_at } });
  }
  const key = `${meetingId}:${memberId}`;
  const existing = attRows.get(key);
  let result = 'recorded';
  if (existing && existing.status === status) {
    result = 'duplicate';
  } else {
    attRows.set(key, { status, method, source: method.startsWith('offline') ? 'offline' : 'online', marked_at: markedAt });
  }
  const response = {
    status: result,
    recorded_status: status,
    member_id: memberId,
    verified: true,
    marked_at: markedAt,
    source: method.startsWith('offline') ? 'offline' : 'online',
    member: { member_id: member.id, full_name: member.full_name, academic_number: member.academic_number },
  };
  if (clientRef) attReceipts.set(clientRef, { actor: roleCfg?.email, request, response });
  return ok(response);
}

const TEAM_UUID = '11111111-2222-4333-8444-555555555555';

/* ── Canonical task projection mock (mirrors 20261227060000_work_canonical_tasks.sql) ── */
const CANON_MEMBERS = [
  { id: 1, full_name: 'Seif Admin', work_status: 'active' },
  { id: 2, full_name: 'Head Two', work_status: 'active' },
  { id: 3, full_name: 'Monitor Three', work_status: 'active' },
  { id: 4, full_name: 'Mona Member', work_status: 'active' },
  { id: 99, full_name: null, work_status: null },
];
const CANON_MEMBERSHIPS = [
  { team_id: TEAM_UUID, member_id: 1, status: 'active' },
  { team_id: TEAM_UUID, member_id: 2, status: 'active' },
  { team_id: TEAM_UUID, member_id: 3, status: 'active' },
];
const CANON_TEAMS = [{ id: TEAM_UUID, name: 'Web Core', is_active: true }];
const CANON_LEGACY_TASKS = [
  { id: 101, created_at: '2026-12-20T09:00:00.000Z', team_id: TEAM_UUID, title: 'Ship Next.js RSC #441 fix', description: 'Verify zero React #418/#441 errors', has_deadline: true, deadline_date: '2026-12-30', assigned_to: ['1'], tracking: { '1': { status: 'approved', updated_at: '2026-12-25T14:00:00.000Z' } }, bonus_points: 10 },
  { id: 102, created_at: '2026-12-21T09:00:00.000Z', team_id: null, title: 'Publish release notes', description: null, has_deadline: true, deadline_date: '2026-12-20', assigned_to: 'ALL', tracking: { '4': { status: 'revision_requested' } }, bonus_points: 5 },
  { id: 103, created_at: '2026-12-22T09:00:00.000Z', team_id: null, title: 'Write onboarding guide', description: null, has_deadline: true, deadline_date: '2027-01-05', assigned_to: ['99'], tracking: { '99': { status: 'under_review', submission_url: 'https://example.test/guide' } }, bonus_points: 5 },
];
const CANON_WORK = [
  { id: '22222222-2222-4222-8222-222222222222', taskId: '33333333-3333-4333-8333-333333333333', title: 'Design login page', description: 'Ship the approved sign-in flow and verify the task handoff.', team_id: TEAM_UUID, state: 'submitted', deadline: '2026-12-15T17:00:00.000Z', points: 20, bonus: 4, minus: 2, priority: 'high', category: 'design', scope: 'team', reference: { type: 'figma', value: 'https://www.figma.com/file/example/login', label: 'Login mockup' }, latestSubmissionId: '55555555-6666-4777-8888-999999999999', scoreImpact: 22, member_id: 1, created_at: '2026-12-22T10:00:00.000Z', updated_at: '2026-12-26T14:00:00.000Z', creator: { id: 'u-admin', name: 'Seif Admin' }, collaborators: [{ id: '2', member_id: 2, name: 'Head Two', role: 'Collaborator' }, { id: '3', member_id: 3, name: 'Monitor Three', role: 'Collaborator' }], reviewers: [{ id: 'u-admin', user_id: 'u-admin', name: 'Seif Admin', role: 'head' }, { id: 'u-head', user_id: 'u-head', name: 'Head Two', role: 'team head' }] },
];
const TASK_BASE = structuredClone(CANON_WORK[0]);
const taskE2e = {
  assignmentVersion: 2,
  editVersion: 1,
  submissions: [{ id: TASK_BASE.latestSubmissionId, assignment_id: TASK_BASE.id, submitted_at: '2026-12-26T14:00:00.000Z', note: 'The sign-in flow is implemented and checked against the approved mockup.', url: 'https://github.com/TheSeifDev/dashboard-phantoms/pull/105' }],
  reviews: [],
  events: [{ id: 'evt-created', type: 'task_created', task_id: TASK_BASE.taskId, assignment_id: TASK_BASE.id, actor_id: 'u-admin', actorName: 'Seif Admin', occurred_at: TASK_BASE.created_at, detail: 'Created with team assignee and review roles.' }],
  audit: [],
  edits: [],
  scoreEvents: [{ id: 'score-1', assignmentId: TASK_BASE.id, memberId: TASK_BASE.member_id, points: 22, type: 'approval', reason: 'Task approval', actorName: 'Seif Admin', occurredAt: '2026-12-26T14:00:00.000Z' }],
  actionCalls: [],
  receipts: new Map(),
  mutationCount: 0,
  failAfterCommitAction: null,
};
function resetTaskFixture({ restore = false, failAfterCommitAction = null } = {}) {
  Object.assign(CANON_WORK[0], structuredClone(TASK_BASE));
  taskE2e.assignmentVersion = 2;
  taskE2e.editVersion = 1;
  taskE2e.submissions = [{ id: TASK_BASE.latestSubmissionId, assignment_id: TASK_BASE.id, submitted_at: '2026-12-26T14:00:00.000Z', note: 'The sign-in flow is implemented and checked against the approved mockup.', url: 'https://github.com/TheSeifDev/dashboard-phantoms/pull/105' }];
  taskE2e.reviews = [];
  taskE2e.events = [{ id: 'evt-created', type: 'task_created', task_id: TASK_BASE.taskId, assignment_id: TASK_BASE.id, actor_id: 'u-admin', actorName: 'Seif Admin', occurred_at: TASK_BASE.created_at, detail: 'Created with team assignee and review roles.' }];
  taskE2e.audit = [];
  taskE2e.edits = [];
  taskE2e.scoreEvents = [{ id: 'score-1', assignmentId: TASK_BASE.id, memberId: TASK_BASE.member_id, points: 22, type: 'approval', reason: 'Task approval', actorName: 'Seif Admin', occurredAt: '2026-12-26T14:00:00.000Z' }];
  taskE2e.actionCalls = [];
  taskE2e.receipts = new Map();
  taskE2e.mutationCount = 0;
  taskE2e.failAfterCommitAction = null;
  if (restore) {
    CANON_MEMBERSHIPS.splice(0, CANON_MEMBERSHIPS.length, ...CANON_MEMBERSHIPS.filter((membership) => membership.member_id !== 4));
    return;
  }
  Object.assign(CANON_WORK[0], { state: 'assigned', member_id: 4, latestSubmissionId: null, scoreImpact: 0 });
  taskE2e.assignmentVersion = 0;
  taskE2e.submissions = [];
  taskE2e.scoreEvents = [];
  taskE2e.failAfterCommitAction = failAfterCommitAction;
  if (!canonInTeam(TEAM_UUID, 4)) CANON_MEMBERSHIPS.push({ team_id: TEAM_UUID, member_id: 4, status: 'active' });
}
const CANON_STATE_MAP = { approved: 'approved', under_review: 'submitted', in_progress: 'in_progress', started: 'started', revision_requested: 'revision_requested', rejected: 'rejected' };
let canonicalMode = 'ok'; // 'ok' | 'fail' | 'empty' | 'malformed'
const canonicalCalls = [];
const canonInTeam = (teamId, memberId) => CANON_MEMBERSHIPS.some((x) => x.team_id === teamId && x.member_id === memberId && x.status === 'active');
const canonTeamActive = (teamId) => CANON_TEAMS.some((t) => t.id === teamId && t.is_active);
const hasKey = (obj, key) => obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);

function canonicalRows(body, roleCfg, res) {
  const ok = (p) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(p)); };
  const ws = String(body.p_workspace ?? '');
  const team = body.p_team ?? null;
  canonicalCalls.push({ ws, team, role: roleCfg?.email ?? null, mode: canonicalMode });
  if (canonicalMode === 'fail') return rpcError(res, 'XX000', 'simulated canonical task outage');
  if (canonicalMode === 'malformed') return ok(null);
  if (!roleCfg) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ code: '28000', message: 'JWT expired' })); }
  const memberId = roleCfg.memberId;
  if (ws === 'member') {
    if (!memberId) return rpcError(res, '42501', 'WORK_FORBIDDEN');
  } else if (ws === 'admin' || ws === 'team') {
    const allowed = ws === 'admin'
      ? ['owner', 'admin'].includes(roleCfg.access?.role)
      : Boolean(team && roleCfg.access?.teams?.some((t) => t.team_id === team && t.is_active && ['head', 'monitor'].includes(t.role)));
    if (!allowed) return rpcError(res, '42501', 'WORK_FORBIDDEN: scope required');
  } else {
    return rpcError(res, '42501', 'WORK_FORBIDDEN');
  }
  if (canonicalMode === 'empty') return ok([]);
  const rows = [];
  for (const w of CANON_WORK) {
    const memberIsAssignee = w.member_id === memberId;
    const memberIsCollaborator = w.collaborators.some((person) => person.member_id === memberId);
    const teamOk = ws === 'member'
      ? (memberIsAssignee || memberIsCollaborator) && (w.team_id == null || (canonInTeam(w.team_id, memberId) && canonTeamActive(w.team_id)))
      : ws === 'team' ? w.team_id === team : true;
    if (!teamOk) continue;
    const m = CANON_MEMBERS.find((x) => x.id === w.member_id);
    const tm = CANON_TEAMS.find((t) => t.id === w.team_id);
    rows.push({
      source: 'work', assignmentId: w.id, taskId: w.taskId, title: w.title,
      description: w.description ?? null, teamId: w.team_id, teamName: tm?.name ?? null,
      state: ws === 'member' && !memberIsAssignee ? 'assigned' : w.state,
      deadline: w.deadline, deadlineDate: null, points: w.points, bonus: w.bonus ?? 0,
      minus: w.minus ?? 0, scoreImpact: ws === 'member' && !memberIsAssignee ? 0 : w.scoreImpact ?? 0,
      priority: w.priority ?? 'normal', category: w.category ?? null,
      scope: w.scope ?? (w.team_id ? 'team' : 'global'), reference: w.reference ?? null,
      creator: w.creator ?? null, createdById: w.creator?.id ?? null, createdByName: w.creator?.name ?? null,
      collaborators: w.collaborators ?? [], reviewers: w.reviewers ?? [],
      memberId: ws === 'member' && !memberIsAssignee ? null : w.member_id,
      memberName: ws === 'member' && !memberIsAssignee ? null : m?.full_name ?? null,
      memberAvatarUrl: m?.id === 1 ? 'https://github.com/TheSeifDev.png?size=80' : null,
      createdAt: w.created_at, submissionUrl: null,
      latestSubmissionId: ws === 'member' && !memberIsAssignee ? null : w.latestSubmissionId ?? null,
      note: null, updatedAt: ws === 'member' && !memberIsAssignee ? null : w.updated_at ?? null, version: 2,
    });
  }
  for (const l of CANON_LEGACY_TASKS) {
    const visible = ws === 'member'
      ? (l.assigned_to === 'ALL' || (Array.isArray(l.assigned_to) && l.assigned_to.includes(String(memberId))) || hasKey(l.tracking, String(memberId)))
        && (l.team_id == null || canonInTeam(l.team_id, memberId))
      : ws === 'team' ? l.team_id === team : true;
    if (!visible) continue;
    const tm = CANON_TEAMS.find((t) => t.id === l.team_id);
    for (const m of CANON_MEMBERS) {
      const target = ws === 'member'
        ? m.id === memberId
        : l.assigned_to === 'ALL'
          ? (l.team_id != null ? canonInTeam(l.team_id, m.id) : m.work_status === 'active')
          : (Array.isArray(l.assigned_to) && l.assigned_to.includes(String(m.id))) || hasKey(l.tracking, String(m.id));
      if (!target) continue;
      const entry = (l.tracking ?? {})[String(m.id)] ?? {};
      const legacyStatus = entry.status ?? 'assigned';
      rows.push({
        source: 'legacy',
        assignmentId: `legacy:${l.id}:${m.id}`,
        taskId: `legacy:${l.id}`,
        title: l.title,
        description: l.description,
        teamId: l.team_id,
        teamName: tm?.name ?? null,
        state: CANON_STATE_MAP[legacyStatus] ?? 'assigned',
        legacyStatus,
        deadline: l.has_deadline && l.deadline_date ? `${l.deadline_date}T00:00:00.000Z` : null,
        deadlineDate: l.has_deadline ? l.deadline_date : null,
        points: l.bonus_points ?? 0,
        memberId: m.id,
        memberName: m.full_name,
        memberAvatarUrl: m.id === 1 ? 'https://github.com/TheSeifDev.png?size=80' : null,
        createdAt: l.created_at,
        submissionUrl: entry.submission_url ?? null,
        note: entry.note ?? null,
        updatedAt: entry.updated_at ?? null,
        version: null,
      });
    }
  }
  return ok(rows);
}

const ROLE_TOKENS = {
  admin: {
    token: 'test_admin_jwt',
    email: 'admin@phantoms.test',
    memberId: 1,
    access: {
      role: 'owner',
      permissions: { owner: true, tasks: true, members: true, ranking: true, ai_assistant: true, notes: true },
      teams: [{ team_id: TEAM_UUID, name: 'Web Core', slug: 'web-core', role: 'head', is_active: true }],
    },
  },
  staffAdmin: {
    token: 'test_staff_admin_jwt',
    email: 'staff.admin@phantoms.test',
    memberId: 5,
    access: {
      role: 'admin',
      permissions: { dashboard: true, tasks: true, members: true, ranking: true, notes: true },
      teams: [{ team_id: TEAM_UUID, name: 'Web Core', slug: 'web-core', role: 'head', is_active: true }],
    },
  },
  head: {
    token: 'test_head_jwt',
    email: 'head@phantoms.test',
    memberId: 2,
    access: {
      role: 'team_head',
      permissions: { tasks: true, members: true, ranking: true },
      teams: [
        {
          team_id: TEAM_UUID,
          name: 'Web Core',
          slug: 'web-core',
          role: 'head',
          is_active: true,
          permissions: { dashboard: true, tasks: true, members: true, ranking: true, notes: true },
        },
      ],
    },
  },
  monitor: {
    token: 'test_monitor_jwt',
    email: 'monitor@phantoms.test',
    memberId: 3,
    access: {
      role: 'monitor',
      permissions: { tasks: true, members: true },
      teams: [
        {
          team_id: TEAM_UUID,
          name: 'Web Core',
          slug: 'web-core',
          role: 'monitor',
          is_active: true,
          permissions: { dashboard: true, tasks: true, members: true },
        },
      ],
    },
  },
  member: {
    token: 'test_member_jwt',
    email: 'member@phantoms.test',
    memberId: 4,
    access: {
      role: null,
      permissions: {},
      teams: [],
    },
  },
};

function resolveRole(authHeader) {
  for (const cfg of Object.values(ROLE_TOKENS)) {
    if (authHeader === `Bearer ${cfg.token}`) return cfg;
  }
  return null;
}

function validateSelect(table, selectParam, res) {
  const cols = (selectParam || '').split(',').map((c) => c.trim()).filter(Boolean);
  if (table === 'members' && cols.some((c) => RESTRICTED_MEMBER_COLUMNS.has(c))) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: '42501', message: 'permission denied for table members' }));
    return false;
  }
  const allowed = LIVE_TABLE_COLUMNS[table];
  if (allowed) {
    const unknown = cols.filter((c) => !allowed.has(c));
    if (unknown.length > 0) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: '42703', message: `column ${table}.${unknown[0]} does not exist` }));
      return false;
    }
  }
  return true;
}

function createMockSupabase(schemaViolations) {
  return http.createServer(async (req, res) => {
    req.rawBody = await new Promise((resolve) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', () => resolve(''));
    });
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const roleCfg = resolveRole(req.headers.authorization || '');

    if (url.pathname.startsWith('/github/users/') && req.method === 'GET') {
      const handle = decodeURIComponent(url.pathname.split('/').pop() || '');
      const known = handle.toLowerCase() === 'theseifdev';
      res.writeHead(known ? 200 : 404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(known
        ? { login: 'TheSeifDev', avatar_url: 'https://avatars.githubusercontent.com/u/123456?v=4' }
        : { message: 'Not Found' }));
    }

    if (url.pathname === '/__mock/canonical' && req.method === 'POST') {
      try { canonicalMode = JSON.parse(req.rawBody || '{}').mode ?? 'ok'; } catch { canonicalMode = 'ok'; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ mode: canonicalMode }));
    }

    if (url.pathname === '/__mock/task-reset' && req.method === 'POST') {
      let input = {};
      try { input = JSON.parse(req.rawBody || '{}'); } catch {}
      resetTaskFixture(input);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true }));
    }

    if (url.pathname === '/__mock/task-state' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ task: CANON_WORK[0], assignmentVersion: taskE2e.assignmentVersion, editVersion: taskE2e.editVersion, submissions: taskE2e.submissions, reviews: taskE2e.reviews, events: taskE2e.events, edits: taskE2e.edits, scoreEvents: taskE2e.scoreEvents, actionCalls: taskE2e.actionCalls, mutationCount: taskE2e.mutationCount }));
    }

    if (url.pathname === '/__mock/state' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        attendance: [...attRows.entries()].map(([key, row]) => ({ key, ...row })),
        receipts: attReceipts.size,
        recordCalls: attRecordCalls,
        canonicalMode,
        canonicalCalls,
      }));
    }

    if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
      res.writeHead(roleCfg ? 200 : 401, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify(roleCfg ? { id: `u-${roleCfg.memberId}`, email: roleCfg.email } : { message: 'Unauthorized' }),
      );
    }

    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const rpcName = url.pathname.replace('/rest/v1/rpc/', '');
      if (!KNOWN_RPCS.has(rpcName)) {
        schemaViolations.push(`Unknown RPC called: ${rpcName}`);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ code: 'PGRST202', message: `Could not find the function public.${rpcName}` }));
      }
      if (['admin_resolve_attendance', 'admin_record_attendance', 'admin_meeting_roster', 'member_attendance_card'].includes(rpcName)) {
        let body = {};
        try { body = JSON.parse(req.rawBody || '{}'); } catch { body = {}; }
        return handleAttendanceRpc(rpcName, body, roleCfg, res);
      }
      if (rpcName === 'work_canonical_task_assignments' || rpcName === 'work_canonical_task_assignments_v2') {
        let body = {};
        try { body = JSON.parse(req.rawBody || '{}'); } catch { body = {}; }
        return canonicalRows(body, roleCfg, res);
      }
      if (['work_task_detail_v2', 'work_task_targets_v2', 'work_performance_ranking_v2', 'work_task_action_v2'].includes(rpcName)) {
        let body = {};
        try { body = JSON.parse(req.rawBody || '{}'); } catch { body = {}; }
        const send = (value, status = 200) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(value));
        };
        const workspace = String(body.p_workspace ?? '');
        const team = body.p_team ?? null;
        const isAdmin = ['owner', 'admin'].includes(roleCfg?.access?.role);
        const isTeamManager = Boolean(team && roleCfg?.access?.teams?.some((entry) => entry.team_id === team && entry.is_active && ['head', 'monitor'].includes(entry.role)));
        if (!roleCfg) return send({ code: '28000', message: 'JWT expired' }, 401);
        if (rpcName === 'work_task_targets_v2') {
          if (!isAdmin && !isTeamManager) return rpcError(res, '42501', 'WORK_FORBIDDEN: scope required');
          const members = CANON_MEMBERS.filter((member) => member.work_status === 'active' && (!team || canonInTeam(team, member.id)))
            .map((member) => ({ id: member.id, name: member.full_name }));
          return send({ members, teams: isAdmin ? CANON_TEAMS.map((entry) => ({ id: entry.id, name: entry.name })) : [], reviewers: [
            { id: 'u-admin', name: 'Seif Admin', role: 'owner' },
            { id: 'u-head', name: 'Head Two', role: 'head' },
          ] });
        }
        if (rpcName === 'work_performance_ranking_v2') {
          if (workspace === 'member' && roleCfg.memberId !== 4) return rpcError(res, '42501', 'WORK_FORBIDDEN');
          if (workspace === 'team' && !isTeamManager) return rpcError(res, '42501', 'WORK_FORBIDDEN: scope required');
          if (workspace === 'admin' && !isAdmin) return rpcError(res, '42501', 'WORK_FORBIDDEN: scope required');
          const ranking = [
            { memberId: 1, name: 'Seif Admin', score: 22, rank: 1 },
            { memberId: 2, name: 'Head Two', score: 14, rank: 2 },
            { memberId: 3, name: 'Monitor Three', score: 8, rank: 3 },
          ].filter((entry) => (!team || canonInTeam(team, entry.memberId)) && (workspace !== 'member' || entry.memberId === roleCfg.memberId));
          return send({ source: 'work_performance_events_v2', workspace, scope: team ? 'team' : 'global', teamId: team, totalRanked: ranking.length, ranking });
        }
        if (rpcName === 'work_task_action_v2') {
          const payload = body.p_payload ?? {};
          const action = String(payload.action ?? '');
          const taskAssignment = CANON_WORK.find((entry) => entry.id === payload.assignmentId || entry.taskId === payload.taskId);
          if (!taskAssignment) return rpcError(res, 'P0002', 'WORK_NOT_FOUND');
          const isAssignee = roleCfg.memberId === taskAssignment.member_id;
          const isReviewer = taskAssignment.reviewers.some((reviewer) => reviewer.user_id === `u-${roleCfg.memberId}` || reviewer.id === `u-${roleCfg.memberId}`);
          if (['start', 'submit'].includes(action) && (workspace !== 'member' || !isAssignee)) return rpcError(res, '42501', 'WORK_FORBIDDEN');
          if (action === 'review' && !isAdmin && !isTeamManager && !isReviewer) return rpcError(res, '42501', 'WORK_FORBIDDEN');
          if (action === 'edit' && !isAdmin && !isTeamManager) return rpcError(res, '42501', 'WORK_FORBIDDEN');
          const requestId = String(body.p_request_id ?? '');
          const signature = JSON.stringify({ workspace, team, payload });
          taskE2e.actionCalls.push({ requestId, action, actor: roleCfg.email, signature });
          const saved = taskE2e.receipts.get(requestId);
          if (saved) {
            if (saved.signature !== signature) return rpcError(res, '22023', 'WORK_IDEMPOTENCY_CONFLICT');
            return send(saved.response);
          }
          const expectedVersion = Number(payload.expectedVersion ?? -1);
          if (action === 'start' || action === 'submit' || action === 'review') {
            if (expectedVersion !== taskE2e.assignmentVersion) return rpcError(res, 'P0001', 'WORK_VERSION_CONFLICT');
          }
          const now = '2026-12-28T00:00:00.000Z';
          let response;
          if (action === 'start') {
            if (taskAssignment.state !== 'assigned') return rpcError(res, 'P0001', 'WORK_INVALID_STATE');
            taskAssignment.state = 'in_progress';
            taskE2e.assignmentVersion += 1;
            taskE2e.events.push({ id: `evt-${taskE2e.events.length + 1}`, type: 'task_started', task_id: taskAssignment.taskId, assignment_id: taskAssignment.id, member_id: taskAssignment.member_id, memberName: 'Mona Member', actor_id: `u-${roleCfg.memberId}`, actorName: 'Mona Member', occurred_at: now, detail: 'Work started.' });
          } else if (action === 'submit') {
            if (!['assigned', 'in_progress', 'revision_requested'].includes(taskAssignment.state)) return rpcError(res, 'P0001', 'WORK_INVALID_STATE');
            const submissionId = '55555555-6666-4777-8888-000000000601';
            taskAssignment.state = 'under_review';
            taskAssignment.latestSubmissionId = submissionId;
            taskE2e.assignmentVersion += 1;
            taskE2e.submissions.push({ id: submissionId, assignment_id: taskAssignment.id, submitted_at: now, note: String(payload.note ?? ''), url: payload.url ?? null });
            taskE2e.events.push({ id: `evt-${taskE2e.events.length + 1}`, type: 'task_submitted', task_id: taskAssignment.taskId, assignment_id: taskAssignment.id, member_id: taskAssignment.member_id, memberName: 'Mona Member', actor_id: `u-${roleCfg.memberId}`, actorName: 'Mona Member', occurred_at: now, detail: 'Work submitted for review.' });
          } else if (action === 'review' || action === 'reject') {
            const decision = action === 'reject' ? 'rejected' : String(payload.decision ?? 'approved');
            taskAssignment.state = decision;
            taskE2e.assignmentVersion += 1;
            taskE2e.reviews.push({ id: `review-${taskE2e.reviews.length + 1}`, submission_id: String(payload.submissionId ?? taskAssignment.latestSubmissionId), reviewer_id: `u-${roleCfg.memberId}`, decision, feedback: String(payload.feedback ?? ''), reviewed_at: now });
            taskE2e.events.push({ id: `evt-${taskE2e.events.length + 1}`, type: decision === 'approved' ? 'task_approved' : decision === 'rejected' ? 'rejected' : 'task_revision_requested', task_id: taskAssignment.taskId, assignment_id: taskAssignment.id, member_id: taskAssignment.member_id, memberName: 'Mona Member', actor_id: `u-${roleCfg.memberId}`, actorName: roleCfg.memberId === 1 ? 'Seif Admin' : 'Head Two', occurred_at: now, detail: decision === 'approved' ? 'Approved and score impact recorded.' : String(payload.feedback ?? '') });
            if (decision === 'approved') {
              const points = taskAssignment.points + taskAssignment.bonus;
              taskAssignment.scoreImpact = points;
              taskE2e.scoreEvents.push({ id: `score-${taskE2e.scoreEvents.length + 1}`, assignmentId: taskAssignment.id, memberId: taskAssignment.member_id, points, type: 'approval', reason: 'Task approval', actorName: roleCfg.memberId === 1 ? 'Seif Admin' : 'Head Two', memberName: 'Mona Member', occurredAt: now });
            } else if (decision === 'rejected') {
              taskAssignment.scoreImpact = -taskAssignment.minus;
              taskE2e.scoreEvents.push({ id: `score-${taskE2e.scoreEvents.length + 1}`, assignmentId: taskAssignment.id, memberId: taskAssignment.member_id, points: -taskAssignment.minus, type: 'rejection', reason: 'Task rejection', actorName: roleCfg.memberId === 1 ? 'Seif Admin' : 'Head Two', memberName: 'Mona Member', occurredAt: now });
            }
          } else if (action === 'edit') {
            const previousValues = { title: taskAssignment.title, description: taskAssignment.description, points: taskAssignment.points, category: taskAssignment.category, bonus: taskAssignment.bonus, reference: taskAssignment.reference, collaboratorIds: taskAssignment.collaborators.map((person) => person.member_id), reviewerIds: taskAssignment.reviewers.map((reviewer) => reviewer.user_id) };
            for (const key of ['title', 'description', 'points', 'priority', 'category', 'bonus', 'minus', 'deadline']) if (Object.hasOwn(payload, key)) taskAssignment[key] = payload[key];
            taskAssignment.reference = payload.reference ? { type: payload.reference.kind, value: payload.reference.url ?? payload.reference.text ?? '', label: payload.reference.label ?? null } : null;
            if (Array.isArray(payload.collaboratorIds)) taskAssignment.collaborators = payload.collaboratorIds.map((id) => ({ id: String(id), member_id: id, name: CANON_MEMBERS.find((member) => member.id === id)?.full_name ?? `Member ${id}`, role: 'Collaborator' }));
            if (Array.isArray(payload.reviewerIds)) taskAssignment.reviewers = payload.reviewerIds.map((id) => ({ id, user_id: id, name: id === 'u-admin' ? 'Seif Admin' : 'Head Two', role: id === 'u-admin' ? 'owner' : 'head' }));
            if (Array.isArray(payload.memberIds) && payload.memberIds.length) taskAssignment.member_id = payload.memberIds[0];
            taskAssignment.updated_at = now;
            taskE2e.editVersion += 1;
            const newValues = { title: taskAssignment.title, description: taskAssignment.description, points: taskAssignment.points, category: taskAssignment.category, bonus: taskAssignment.bonus, reference: taskAssignment.reference, collaboratorIds: taskAssignment.collaborators.map((person) => person.member_id), reviewerIds: taskAssignment.reviewers.map((reviewer) => reviewer.user_id) };
            taskE2e.edits.push({ id: `edit-${taskE2e.edits.length + 1}`, version: taskE2e.editVersion, actor_id: `u-${roleCfg.memberId}`, actorName: roleCfg.memberId === 1 ? 'Seif Admin' : 'Head Two', previous_values: previousValues, new_values: newValues, edited_at: now });
            taskE2e.events.push({ id: `evt-${taskE2e.events.length + 1}`, type: 'task_updated', task_id: taskAssignment.taskId, actor_id: `u-${roleCfg.memberId}`, actorName: roleCfg.memberId === 1 ? 'Seif Admin' : 'Head Two', occurred_at: now, detail: 'Task fields updated.' });
          } else {
            return rpcError(res, '22023', 'WORK_INVALID_ACTION');
          }
          taskE2e.mutationCount += 1;
          response = { ok: true, taskId: taskAssignment.taskId, assignmentId: taskAssignment.id, state: taskAssignment.state, version: taskE2e.assignmentVersion };
          taskE2e.receipts.set(requestId, { signature, response });
          if (taskE2e.failAfterCommitAction === action) {
            taskE2e.failAfterCommitAction = null;
            return rpcError(res, 'XX000', 'simulated lost response after task action commit');
          }
          return send(response);
        }

        const taskAssignment = CANON_WORK.find((entry) => entry.id === body.p_assignment);
        if (!taskAssignment) return send({ code: 'P0002', message: 'WORK_NOT_FOUND' }, 404);
        const memberIsAssignee = roleCfg.memberId === taskAssignment.member_id;
        const memberIsCollaborator = taskAssignment.collaborators.some((person) => person.member_id === roleCfg.memberId);
        const collaboratorOnlyView = workspace === 'member' && memberIsCollaborator && !memberIsAssignee;
        const visible = isAdmin || isTeamManager || memberIsAssignee || (workspace === 'member' && memberIsCollaborator);
        if (!visible) return rpcError(res, '42501', 'WORK_FORBIDDEN');
        const assignment = {
          id: taskAssignment.id,
          task_id: taskAssignment.taskId,
          member_id: taskAssignment.member_id,
          memberName: CANON_MEMBERS.find((member) => member.id === taskAssignment.member_id)?.full_name ?? null,
          state: taskAssignment.state,
          version: taskE2e.assignmentVersion,
          latestSubmissionId: taskAssignment.latestSubmissionId,
        };
        return send({
          task: {
            id: taskAssignment.taskId, title: taskAssignment.title, description: taskAssignment.description,
            team_id: taskAssignment.team_id, created_at: taskAssignment.created_at, updated_at: taskAssignment.updated_at,
            deadline: taskAssignment.deadline, points: taskAssignment.points, bonus: taskAssignment.bonus, minus: taskAssignment.minus,
            priority: taskAssignment.priority, category: taskAssignment.category, scope: taskAssignment.scope,
            reference: taskAssignment.reference, edit_version: taskE2e.editVersion,
          },
          assignment: collaboratorOnlyView ? null : assignment,
          assignments: collaboratorOnlyView ? [] : [assignment],
          creator: taskAssignment.creator,
          teamName: CANON_TEAMS.find((entry) => entry.id === taskAssignment.team_id)?.name ?? null,
          scope: {
            viewerMemberId: roleCfg.memberId,
            isAssignee: memberIsAssignee,
            isCollaborator: memberIsCollaborator,
            isReviewer: isAdmin || isTeamManager,
            isManager: isAdmin || isTeamManager,
          },
          collaborators: taskAssignment.collaborators,
          reviewers: taskAssignment.reviewers,
          submissions: collaboratorOnlyView ? [] : taskE2e.submissions, reviews: collaboratorOnlyView ? [] : taskE2e.reviews,
          events: collaboratorOnlyView ? [] : taskE2e.events,
          audit: collaboratorOnlyView ? [] : taskE2e.audit, edits: collaboratorOnlyView ? [] : taskE2e.edits,
          scoreEvents: collaboratorOnlyView ? [] : taskE2e.scoreEvents,
          scoreImpact: collaboratorOnlyView ? 0 : taskAssignment.scoreImpact,
        });
      }
      if (rpcName === 'get_member_password_access') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            active: true,
            email: roleCfg?.email ?? 'admin@phantoms.test',
            member_id: roleCfg?.memberId ?? 1,
            must_change_password: false,
          }),
        );
      }
      if (rpcName === 'get_admin_access') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(roleCfg?.access ?? ROLE_TOKENS.admin.access));
      }
      if (rpcName === 'has_admin_permission') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(roleCfg?.access?.role === 'owner' || roleCfg?.access?.role === 'team_head'));
      }
      if (rpcName === 'get_task_contributions') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            timezone: 'Africa/Cairo',
            tracking_started_at: '2026-01-01T00:00:00.000Z',
            today: '2026-12-26',
            year: 2026,
            history_complete_since: '2026-01-01T00:00:00.000Z',
            days: [{ date: '2026-12-25', count: 2 }],
            total_approvals: 2,
          }),
        );
      }
      if (rpcName === 'work_my_notifications') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify([
            {
              eventId: 'evt-1',
              type: 'task_assigned',
              assignmentId: '11111111-1111-4111-8111-111111111111',
              createdAt: '2026-12-25T10:00:00.000Z',
              readAt: null,
            },
          ]),
        );
      }
      if (rpcName === 'admin_list_member_deletion_requests') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ requests: [] }));
      }
      if (rpcName === 'admin_list_meetings' || rpcName === 'member_meetings') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          meetings: rpcName === 'admin_list_meetings' ? MOCK_MEETINGS : [],
          upcoming: [],
          history: [],
          member: { member_id: 4, full_name: 'Mona Member', academic_number: '20260004', normalized_academic_id: '20260004' },
        }));
      }
      if (rpcName === 'admin_ledger_overview' || rpcName === 'member_ledger') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ summary: { balance: 0 }, entries: [], dues: [], receivers: [] }));
      }
      if (rpcName === 'product_member_snapshot') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ profile: {}, teams: [], evaluations: [], ranking: [], notes: [] }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify([]));
    }

    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.replace('/rest/v1/', '');
      if (table === 'team_members') {
        schemaViolations.push('Non-existent table team_members queried');
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ code: 'PGRST205', message: 'relation public.team_members does not exist' }));
      }
      if (!validateSelect(table, url.searchParams.get('select'), res)) {
        schemaViolations.push(`Invalid select on ${table}: ${url.searchParams.get('select')}`);
        return;
      }

      if (table === 'members') {
        const members = [
          {
            id: 1,
            full_name: 'Seif Admin',
            email: 'admin@phantoms.test',
            phone: null,
            residence: 'Cairo',
            device: 'Laptop',
            work_status: 'active',
            work_conditions: null,
            can_go_alexandria: true,
            meeting_attendance: '10',
            completion_rank: 1,
            team_notes: null,
            bonus_infinite: false,
            custom_fields: { github: 'TheSeifDev', profile_avatar_url: '/branding/phantoms-mark.png' },
            gender: 'male',
            bio: null,
            specialization: 'software',
            academic_number: '20260001',
            academic_group: 'G1',
            university_email: null,
            linkedin_url: null,
            portfolio_url: null,
            created_at: '2026-01-10T10:00:00.000Z',
          },
          {
            id: 2,
            full_name: 'Hana Head',
            email: 'head@phantoms.test',
            phone: null,
            custom_fields: { github: 'TheSeifDev', profile_avatar_url: '/branding/phantoms-mark.png' },
            specialization: 'software',
            academic_number: '20260002',
            created_at: '2026-01-11T10:00:00.000Z',
          },
          {
            id: 3,
            full_name: 'Mona Monitor',
            email: 'monitor@phantoms.test',
            phone: null,
            custom_fields: { github: 'TheSeifDev', profile_avatar_url: '/branding/phantoms-mark.png' },
            specialization: 'software',
            academic_number: '20260003',
            created_at: '2026-01-12T10:00:00.000Z',
          },
          {
            id: 4,
            full_name: 'Mona Member',
            email: 'member@phantoms.test',
            phone: null,
            custom_fields: { github: 'TheSeifDev', profile_avatar_url: '/branding/missing-avatar-for-regression.png' },
            specialization: 'software',
            academic_number: '20260004',
            created_at: '2026-01-13T10:00:00.000Z',
          },
          {
            id: 5,
            full_name: 'Sami Staff Admin',
            email: 'staff.admin@phantoms.test',
            phone: null,
            custom_fields: { github: 'TheSeifDev', profile_avatar_url: '/branding/phantoms-mark.png' },
            specialization: 'software',
            academic_number: '20260005',
            created_at: '2026-01-14T10:00:00.000Z',
          },
          {
            id: 99,
            full_name: null,
            email: null,
            phone: null,
            residence: null,
            device: null,
            work_status: null,
            work_conditions: null,
            can_go_alexandria: false,
            meeting_attendance: null,
            completion_rank: null,
            team_notes: null,
            bonus_infinite: false,
            custom_fields: null,
            gender: null,
            bio: null,
            specialization: null,
            academic_number: null,
            academic_group: null,
            university_email: null,
            linkedin_url: null,
            portfolio_url: null,
            created_at: 'not-a-valid-date',
          },
        ];
        const idFilter = url.searchParams.get('id');
        const emailFilter = url.searchParams.get('email');
        const filteredMembers = idFilter?.startsWith('eq.')
          ? members.filter((member) => member.id === Number(idFilter.slice(3)))
          : emailFilter?.startsWith('eq.')
            ? members.filter((member) => member.email === emailFilter.slice(3))
            : [members[0], members[members.length - 1]];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        // Keep broad member queries unchanged; ID/email profile loaders get deterministic identities.
        return res.end(JSON.stringify(filteredMembers));
      }

      if (table === 'tasks') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify([
            {
              id: 101,
              title: 'Ship Next.js RSC #441 fix',
              description: 'Verify zero React #418/#441 errors',
              has_deadline: true,
              deadline_date: '2026-12-30',
              assigned_to: ['1'],
              bonus_points: 10,
              team_id: TEAM_UUID,
              created_at: '2026-12-20T09:00:00.000Z',
              tracking: { '1': { status: 'approved', updated_at: '2026-12-25T14:00:00.000Z' } },
            },
            {
              id: 102,
              title: null,
              description: null,
              has_deadline: false,
              deadline_date: null,
              assigned_to: null,
              bonus_points: null,
              team_id: null,
              created_at: '2026-12-21T09:00:00.000Z',
              tracking: null,
            },
          ]),
        );
      }

      if (table === 'notes') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify([
            {
              id: 1,
              created_at: '2026-12-24T10:00:00.000Z',
              team_id: TEAM_UUID,
              text: 'Great progress on RSC fix',
              author: 'Seif Admin',
              author_role: 'owner',
              date: '2026-12-24',
              target_member_id: 1,
              target_name: 'Seif Admin',
              source_task_id: 101,
              source_member_id: 1,
            },
          ]),
        );
      }

      if (table === 'teams') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify([{ id: TEAM_UUID, name: 'Web Core', slug: 'web-core', is_active: true }]));
      }

      if (table === 'team_memberships') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify([{ team_id: TEAM_UUID, member_id: 1, status: 'active' }]));
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify([]));
    }

    res.writeHead(404);
    res.end();
  });
}

async function waitForServer(url) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const mode = process.argv.includes('--dev') ? 'dev' : 'start';
const port = mode === 'dev' ? 3212 : 3211;
const schemaViolations = [];
const mockSupa = createMockSupabase(schemaViolations);
await new Promise((resolve) => mockSupa.listen(0, '127.0.0.1', resolve));
const mockPort = mockSupa.address().port;

const serverStderr = [];
const nextBin = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const nextProc = spawn(process.execPath, [nextBin, mode, '-H', '127.0.0.1', '-p', String(port)], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: {
    ...process.env,
    NODE_ENV: mode === 'dev' ? 'development' : 'production',
    PHANTOMS_APP_ORIGIN: `http://127.0.0.1:${port}`,
    SUPABASE_URL: `http://127.0.0.1:${mockPort}`,
    SUPABASE_ANON_KEY: 'mock-anon-key',
    PHANTOMS_ALLOW_LOCAL_GITHUB_API: 'true',
    PHANTOMS_GITHUB_API_BASE: `http://127.0.0.1:${mockPort}/github/users`,
  },
  stdio: 'pipe',
});
nextProc.stderr.on('data', (chunk) => serverStderr.push(chunk.toString()));

const shotsArg = process.argv.find((arg) => arg.startsWith('--screenshots='));
const shotsDir = shotsArg ? shotsArg.slice('--screenshots='.length) : null;
const githubAvatarFixture = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAABuklEQVR42u2bQXLDIAxFQZMbtbdolu0pm2V7i+ZM7aozGRdTQNKXBLBMnKD39SUDY6e0+MjIyZ5eP75br73frjm8AD3AVoJkz9AIMXIkcA0hckRwSSEoOjw3DooOz40nRwfnlgTNBt8bJ80G3xsvzQjfE3e2gv96f/nz2fPbJ7wnXNBZKYEfv9MSotsBktmvgZ8NSSHOXEBe4Tm/6+GhmZreiAhkWfNoFzQ5YNbsn/GR5+wjXEArZb/ESWnxsQVYzf5HXlUHSK3kNJfGuwS0J+BmT3tjRCvW/2MfgJTAaBYR2+KMdkDLqg5+HmBRAsgTIZcC7JXgFsDHuKDr3Nt6QLwHaJ/gSItBXjOOmkfEAShwDTdQSrwHDCzhufPfb9e8b4NRrS8VB0WH58ZDj/WwkvV/eXcPmMH+nLioZItV7L9LoCTA7C448m0HtKg0a/arDqiJYHF2x90YdT8jNJMTahy7B4yq560MzuL5z8XEsZAXEUbhu0ogWj9ojZe4f2rtgtL8PckazmrpHBG5SeKCs+8Clm6Qgmc5oOYEDUeMLHIgArQIYd3oIAIghXD55qi2GGHeHZYSBLXu+AFVUu7gSkeDwAAAAABJRU5ErkJggg==',
  'base64',
);

async function captureScreenshots(browser) {
  fs.mkdirSync(shotsDir, { recursive: true });
  const viewports = [
    { name: 'desktop', viewport: { width: 1440, height: 900 } },
    { name: 'tablet', viewport: { width: 768, height: 1024 } },
    { name: 'mobile', viewport: { width: 390, height: 844 } },
  ];
  const surfaces = [
    { name: 'dashboard', surface: 'dashboard', route: '/admin/dashboard', waitDashboard: true },
    { name: 'task-board', surface: 'tasks', route: '/admin/tasks' },
    { name: 'task-folder', surface: 'tasks', route: '/admin/tasks', viewMode: 'folders' },
    { name: 'task-list', surface: 'tasks', route: '/admin/tasks', viewMode: 'list' },
    { name: 'task-detail', surface: 'task-detail', route: `/admin/tasks/${CANON_WORK[0].id}` },
    { name: 'team', surface: 'team', route: '/admin/members' },
    { name: 'performance', surface: 'performance', route: '/admin/performance' },
  ];
  const matrix = viewports.flatMap(({ name: viewportName, viewport }) =>
    ['en', 'ar'].flatMap((locale) => surfaces.map((surface) => ({
      ...surface,
      name: `${surface.name}-${viewportName}-${locale}`,
      role: 'admin',
      viewport,
      theme: 'light',
      locale,
    }))),
  );
  for (const shot of matrix) {
    const context = await browser.newContext({ viewport: shot.viewport, deviceScaleFactor: 1 });
    await context.addCookies([
      { name: 'phantoms_access', value: ROLE_TOKENS[shot.role].token, domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Lax' },
    ]);
    await context.addInitScript(
      ({ theme, locale }) => {
        localStorage.setItem('tms_theme', theme);
        localStorage.setItem('phantoms_locale', locale);
      },
      { theme: shot.theme, locale: shot.locale },
    );
    const page = await context.newPage();
    await page.route('**/_next/image*', async (route) => {
      const source = new URL(route.request().url()).searchParams.get('url') || '';
      if (source.startsWith('https://avatars.githubusercontent.com/')) {
        return route.fulfill({ status: 200, contentType: 'image/png', body: githubAvatarFixture });
      }
      return route.continue();
    });
    await page.goto(`http://127.0.0.1:${port}${shot.route}`, { waitUntil: 'load', timeout: 60_000 });
    if (shot.surface === 'tasks' || shot.surface === 'task-detail') {
      await page.locator(shot.surface === 'task-detail' ? '[data-testid="task-detail"]' : '[data-testid="tasks-workspace"]').waitFor({ timeout: 20_000 });
    } else if (shot.surface === 'team') {
      await page.locator('[data-testid="team-directory"]').waitFor({ timeout: 20_000 });
    } else if (shot.surface === 'performance') {
      const rankingTitle = shot.locale === 'ar' ? 'ترتيب نقاط المهام' : 'Task Score Ranking';
      await page.getByText(rankingTitle, { exact: true }).waitFor({ timeout: 20_000 });
    }
    if (shot.waitDashboard) {
      await page.locator('[data-testid="dashboard-widgets"]').waitFor({ timeout: 20_000 });
      if (shot.scrollTo) {
        await page.locator(shot.scrollTo).scrollIntoViewIfNeeded();
      }
      await page.waitForTimeout(2000);
    } else {
      await page.waitForTimeout(600);
    }
    if (shot.viewMode) {
      const label = shot.viewMode === 'folders'
        ? (shot.locale === 'ar' ? 'مجلدات' : 'Folders')
        : (shot.locale === 'ar' ? 'قائمة' : 'List');
      await page.locator('[data-testid="tasks-workspace"]').getByRole('button', { name: label }).click();
      await page.waitForTimeout(200);
    }
    if (shot.drawer) {
      await page.locator('[data-testid="ph-menu-open"]').click();
      await page.waitForTimeout(350);
    }
    if (shot.openWorkspace) {
      const selector = shot.drawer ? 'ws-switcher-drawer' : 'ws-switcher-sidebar';
      const trigger = page.locator(`[data-testid="${selector}"]`);
      await trigger.click();
      const menu = page.locator('[data-testid="workspace-menu"]');
      await menu.waitFor({ timeout: 5_000 });
      assert.equal(await trigger.getAttribute('aria-controls'), await menu.getAttribute('id'), `[${shot.name}] workspace trigger controls the popover`);
      const rect = await menu.boundingBox();
      const viewport = await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }));
      assert.ok(rect && rect.x >= 8 && rect.y >= 8 && rect.x + rect.width <= viewport.width - 8 && rect.y + rect.height <= viewport.height - 8, `[${shot.name}] workspace popover remains inside the viewport: ${JSON.stringify(rect)}`);
      if (!shot.drawer) {
        const triggerRect = await trigger.boundingBox();
        assert.ok(rect && triggerRect && rect.y + rect.height <= triggerRect.y + 2, `[${shot.name}] desktop workspace popover opens upward`);
      }
    }
    if (shot.openAccount) {
      const trigger = shot.drawer ? 'drawer-profile-trigger' : 'navbar-profile';
      await page.locator(`[data-testid="${trigger}"]`).click();
      const menu = page.locator('[data-testid="account-menu"]');
      await menu.waitFor({ timeout: 5_000 });
      assert.equal(await menu.getAttribute('data-menu-origin'), shot.drawer ? 'drawer' : 'navbar', `[${shot.name}] account menu follows its active trigger`);
      assert.equal(await menu.locator('[data-testid="account-theme"]').count(), 1, `[${shot.name}] Theme appears once in the account menu`);
      assert.equal(await menu.locator('[data-testid="account-language"]').count(), 1, `[${shot.name}] Language appears once in the account menu`);
    }
    await page.screenshot({ path: `${shotsDir}/${shot.name}.png` });
    await context.close();
    console.log(`SHOT ${shot.name}`);
  }
}

let browser;
try {
  await waitForServer(`http://127.0.0.1:${port}/api/version`);
  const executablePath = fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
  browser = await chromium.launch({ headless: true, executablePath });

  if (shotsDir) {
    await captureScreenshots(browser);
    await browser.close();
    browser = null;
    nextProc.kill('SIGTERM');
    mockSupa.closeAllConnections?.();
    mockSupa.close();
    process.exit(0);
  }

  const testCases = [
    { name: 'desktop-dark-en', viewport: { width: 1440, height: 900 }, theme: 'dark', locale: 'en', view: '3d' },
    { name: 'mobile-light-ar', viewport: { width: 390, height: 844 }, theme: 'light', locale: 'ar', view: 'hex' },
  ];

  const adminRoutes = [
    '/login',
    '/admin/dashboard',
    '/admin/members',
    '/admin/tasks',
    '/admin/meetings',
    '/admin/ledger',
    '/admin/performance',
    '/account/settings',
    '/member',
    '/member/notifications',
  ];

  for (const tc of testCases) {
    // 1) Unauthenticated /login pass
    {
      const anonCtx = await browser.newContext({ viewport: tc.viewport });
      await anonCtx.addInitScript(
        ({ theme, locale }) => {
          localStorage.setItem('tms_theme', theme);
          localStorage.setItem('phantoms_locale', locale);
        },
        { theme: tc.theme, locale: tc.locale },
      );
      const loginPage = await anonCtx.newPage();
      const loginErrors = [];
      loginPage.on('pageerror', (err) => loginErrors.push(`pageerror: ${err.message}`));
      loginPage.on('console', (msg) => {
        if (msg.type() === 'error') loginErrors.push(`console.error: ${msg.text()}`);
      });
      const loginRes = await loginPage.goto(`http://127.0.0.1:${port}/login`, {
        waitUntil: mode === 'dev' ? 'load' : 'networkidle',
        timeout: 60_000,
      });
      assert.ok(loginRes && loginRes.status() === 200, `[${tc.name}] /login returned HTTP ${loginRes?.status()}`);
      const pwInput = loginPage.locator('#member-password');
      const toggleBtn = loginPage.locator('[data-testid="login-password-toggle"]');
      await pwInput.waitFor({ timeout: 10_000 });
      await toggleBtn.waitFor({ timeout: 10_000 });
      assert.equal(await pwInput.getAttribute('type'), 'password');
      await toggleBtn.click();
      await loginPage.waitForFunction(
        () => document.querySelector('#member-password')?.getAttribute('type') === 'text',
        null,
        { timeout: 5_000 },
      );
      await toggleBtn.click();
      if (tc.locale === 'ar') {
        assert.equal(await loginPage.locator('.auth-shell').getAttribute('dir'), 'rtl');
      }
      await loginPage.locator('#member-email').fill('invalid@phantoms.test');
      await pwInput.fill('wrong-password-check');
      await loginPage.locator('button[type="submit"]').click();
      await loginPage.locator('[data-testid="login-error"]').waitFor({ timeout: 10_000 });
      const hydrationOrRsc = loginErrors.filter((e) =>
        /(#418|#441|hydration|server components|did not match|something went wrong)/i.test(e),
      );
      assert.deepEqual(hydrationOrRsc, [], `[${tc.name}] /login hydration errors: ${hydrationOrRsc.join(' | ')}`);
      console.log(`PASS [${mode}] [${tc.name}] /login (unauthenticated OK)`);
      await anonCtx.close();
    }

    // 2) Authenticated Admin/Owner pass across all routes (strict DB schema + legacy rows + overflow check)
    {
      const context = await browser.newContext({ viewport: tc.viewport });
      await context.addCookies([
        {
          name: 'phantoms_access',
          value: ROLE_TOKENS.admin.token,
          domain: '127.0.0.1',
          path: '/',
          httpOnly: true,
          sameSite: 'Lax',
        },
      ]);
      await context.addInitScript(
        ({ theme, locale, view }) => {
          localStorage.setItem('tms_theme', theme);
          localStorage.setItem('phantoms_locale', locale);
          localStorage.setItem('phantoms_contrib_view', view);
        },
        { theme: tc.theme, locale: tc.locale, view: tc.view },
      );

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
      });

      for (const route of adminRoutes) {
        errors.length = 0;
        const res = await page.goto(`http://127.0.0.1:${port}${route}`, {
          waitUntil: 'load',
          timeout: 60_000,
        });
        await page.waitForTimeout(350);
        assert.ok(res && res.status() < 400, `[${tc.name}] ${route} returned HTTP ${res?.status()}`);
        const bodyText = await page.locator('body').innerText();
        assert.equal(
          bodyText.includes('Something went wrong') || bodyText.includes('حدث خطأ غير متوقع'),
          false,
          `[${tc.name}] ${route} rendered error boundary. Errors: ${errors.join(' | ')}`,
        );
        if (route === '/admin/dashboard') {
          await page.locator('[data-testid="dashboard-ready"]').waitFor({ timeout: 10_000 });
        }
        if (route === '/admin/members') {
          await page.locator('[data-testid="team-directory"]').waitFor({ timeout: 10_000 });
        }
        if (route === '/account/settings') {
          await page.locator('[data-testid="account-settings-page"]').waitFor({ timeout: 10_000 });
          const settingsAvatar = page.locator('[data-testid="settings-account-avatar"]');
          await settingsAvatar.waitFor({ timeout: 5_000 });
          assert.equal(await settingsAvatar.getAttribute('data-avatar-source'), 'profile', 'Settings uses the same saved profile image identity as the shell');
          assert.equal(await page.locator('[data-testid="navbar-theme"], [data-testid="navbar-lang"]').count(), 0, 'Settings route does not reintroduce navbar theme/language controls');
        }
        if (route === '/admin/meetings') {
          await page.locator('[data-testid="meetings-qr-attendance"]').waitFor({ timeout: 10_000 });
        }
        if (route === '/admin/ledger') {
          await page.locator('[data-testid="finance-ledger-dashboard"]').waitFor({ timeout: 10_000 });
        }
        if (route === '/admin/tasks' && tc.name === 'desktop-dark-en') {
          await page.waitForLoadState('networkidle').catch(() => {});
          const trigger = page.locator('button:has-text("⌘K")').first();
          if (await trigger.isVisible().catch(() => false)) {
            await trigger.click();
          } else {
            await page.keyboard.press('Control+k');
          }
          const cmdInput = page.locator('.ph-cmd-input');
          await cmdInput.waitFor({ timeout: 5_000 });
          await cmdInput.fill('Ledger');
          await page.keyboard.press('Escape');
        }
        // Assert no horizontal overflow
        const overflow = await page.evaluate(() => {
          const doc = document.documentElement;
          return doc.scrollWidth - doc.clientWidth;
        });
        assert.ok(
          overflow <= 4,
          `[${tc.name}] ${route} has horizontal overflow: ${overflow}px`,
        );
        const hydrationOrRscErrors = errors.filter((e) =>
          /(#418|#441|ErrorBoundary|hydration|server components|did not match|something went wrong)/i.test(e),
        );
        assert.deepEqual(
          hydrationOrRscErrors,
          [],
          `[${tc.name}] ${route} had hydration/RSC errors: ${hydrationOrRscErrors.join(' | ')}`,
        );
        console.log(`PASS [${mode}] [${tc.name}] [admin] ${route} (HTTP ${res.status()}, overflow=${overflow}px)`);
      }
      await context.close();
    }
  }

  // 3) Role matrix checks: Team Head, Monitor, Member
  const roleChecks = [
    { role: 'head', routes: [`/team/${TEAM_UUID}`, `/team/${TEAM_UUID}/members`, `/team/${TEAM_UUID}/tasks`, '/account/settings'] },
    { role: 'monitor', routes: [`/team/${TEAM_UUID}`, `/team/${TEAM_UUID}/members`, '/account/settings'] },
    { role: 'member', routes: ['/member', '/member/notifications', '/account/settings'] },
  ];
  for (const check of roleChecks) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addCookies([
      {
        name: 'phantoms_access',
        value: ROLE_TOKENS[check.role].token,
        domain: '127.0.0.1',
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    for (const route of check.routes) {
      errors.length = 0;
      const res = await page.goto(`http://127.0.0.1:${port}${route}`, {
        waitUntil: 'load',
        timeout: 60_000,
      });
      await page.waitForTimeout(250);
      assert.ok(res && res.status() < 400, `[${check.role}] ${route} returned HTTP ${res?.status()}`);
      const bodyText = await page.locator('body').innerText();
      assert.equal(
        bodyText.includes('Something went wrong') || bodyText.includes('حدث خطأ غير متوقع'),
        false,
        `[${check.role}] ${route} rendered error boundary`,
      );
      const rscErrors = errors.filter((e) => /(#418|#441|ErrorBoundary|server components)/i.test(e));
      assert.deepEqual(rscErrors, [], `[${check.role}] ${route} had RSC/hydration errors: ${rscErrors.join(' | ')}`);
      console.log(`PASS [${mode}] [role=${check.role}] ${route} (HTTP ${res.status()})`);
    }
    await context.close();
  }


  /* ── 5) Academic-ID attendance (QR payload, organizer, offline, idempotency) ── */
  const baseUrl = `http://127.0.0.1:${port}`;
  const mockState = () => fetch(`http://127.0.0.1:${mockPort}/__mock/state`).then((r) => r.json());
  const roleContext = async (role, options) => {
    const context = await browser.newContext(options);
    await context.addCookies([
      { name: 'phantoms_access', value: ROLE_TOKENS[role].token, domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Lax' },
    ]);
    if (options?.locale) {
      await context.addInitScript(({ theme, locale }) => {
        localStorage.setItem('tms_theme', theme);
        localStorage.setItem('phantoms_locale', locale);
      }, { theme: options.theme ?? 'dark', locale: options.locale });
    }
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    return { context, page, errors };
  };
  const assertClean = (errors, label) => {
    const bad = errors.filter((e) => /(#418|#441|ErrorBoundary|hydration|server components|did not match|something went wrong)/i.test(e));
    assert.deepEqual(bad, [], `${label} had hydration/RSC errors: ${bad.join(' | ')}`);
  };

  for (const tc of [
    { name: 'member-qr-desktop-en', role: 'member', viewport: { width: 1280, height: 800 }, locale: 'en', theme: 'dark' },
    { name: 'member-qr-mobile-ar', role: 'member', viewport: { width: 390, height: 844 }, locale: 'ar', theme: 'light' },
  ]) {
    const { context, page, errors } = await roleContext(tc.role, { viewport: tc.viewport, locale: tc.locale, theme: tc.theme });
    const res = await page.goto(`${baseUrl}/member/meetings`, { waitUntil: 'load', timeout: 60_000 });
    assert.ok(res && res.status() === 200, `[${tc.name}] /member/meetings HTTP ${res?.status()}`);
    const qr = page.locator('[data-testid="member-attendance-qr"]');
    await qr.waitFor({ timeout: 10_000 });
    assert.equal(await qr.getAttribute('data-qr-value'), '20260004', `[${tc.name}] QR payload must be only the academic ID`);
    const svgText = await qr.locator('svg').first().innerHTML();
    assert.ok(/<rect|<path/.test(svgText), `[${tc.name}] QR SVG should render modules`);
    assert.ok(!/hmac|token|expires/i.test(await qr.innerText()), `[${tc.name}] QR card must not expose tokens`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 4, `[${tc.name}] member QR page overflow ${overflow}px`);
    assertClean(errors, `[${tc.name}]`);
    console.log(`PASS [${mode}] [${tc.name}] static academic-ID QR (payload=20260004, overflow=${overflow}px)`);
    await context.close();
  }

  {
    const { context, page, errors } = await roleContext('admin', { viewport: { width: 1100, height: 900 }, locale: 'en', theme: 'dark' });
    await page.goto(`${baseUrl}/admin/meetings`, { waitUntil: 'load', timeout: 60_000 });
    await page.locator('[data-testid="meetings-qr-attendance"]').waitFor({ timeout: 10_000 });
    const meetingSelect = page.locator('[data-testid="attendance-meeting"]');
    await meetingSelect.selectOption('501');
    await page.locator('[data-testid="attendance-roster-count"]').waitFor({ timeout: 10_000 });
    const input = page.locator('[data-testid="attendance-manual-input"]');
    const submit = page.locator('[data-testid="attendance-manual-submit"]');
    const confirm = page.locator('[data-testid="attendance-confirm"]');
    const feedback = page.locator('[data-testid="attendance-feedback"]');
    const lookup = async (code) => {
      await input.fill(code);
      await submit.click();
    };

    // Valid academic ID → resolved member + explicit confirmation before recording.
    await lookup('2026-0011');
    await confirm.waitFor({ timeout: 10_000 });
    assert.equal(await confirm.getAttribute('data-verification'), 'online');
    assert.match(await page.locator('[data-testid="attendance-confirm-name"]').innerText(), /Ahmed Hassan/);
    assert.equal((await mockState()).attendance.length, 0, 'resolving must not record attendance');
    await page.locator('[data-testid="attendance-status-late"]').click();
    await page.locator('[data-testid="attendance-confirm-submit"]').click();
    await feedback.waitFor({ timeout: 10_000 });
    assert.match(await feedback.innerText(), /Recorded Ahmed Hassan — late/);
    await page.waitForFunction(() => document.querySelector('[data-testid="attendance-record"][data-state="verified"]'));
    let state = await mockState();
    assert.ok(state.attendance.some((r) => r.key === '501:11' && r.status === 'late'), 'valid academic ID recorded as late');

    // Duplicate attendance for the same member + meeting is not written twice.
    await lookup('20260011');
    await confirm.waitFor({ timeout: 10_000 });
    assert.match(await page.locator('[data-testid="attendance-confirm-existing"]').innerText(), /Late/);
    await page.locator('[data-testid="attendance-status-late"]').click();
    await page.locator('[data-testid="attendance-confirm-submit"]').click();
    await page.waitForFunction(() => /already recorded/i.test(document.querySelector('[data-testid="attendance-feedback"]')?.textContent || ''));
    state = await mockState();
    assert.equal(state.attendance.filter((r) => r.key === '501:11').length, 1, 'duplicate must not create a second record');
    console.log('PASS [attendance] duplicate attendance blocked (server duplicate)');

    // Invalid / unknown academic ID.
    await lookup('ZZZ999');
    await page.waitForFunction(() => /No member has the academic ID ZZZ999/i.test(document.querySelector('[data-testid="attendance-feedback"]')?.textContent || ''));
    assert.equal(await confirm.count(), 0, 'unknown academic ID must not open confirmation');
    await input.fill('!-@  ');
    assert.equal(await input.inputValue(), '', 'invalid characters are stripped from manual entry');
    assert.equal(await submit.isDisabled(), true, 'empty academic ID cannot be submitted');
    assert.equal(await confirm.count(), 0, 'empty academic ID does not open confirmation');
    console.log('PASS [attendance] invalid academic ID rejected');

    // Multiple meetings: same member, different meeting.
    await meetingSelect.selectOption('502');
    await page.locator('[data-testid="attendance-roster-count"]').waitFor({ timeout: 10_000 });
    await lookup('20260011');
    await confirm.waitFor({ timeout: 10_000 });
    await page.locator('[data-testid="attendance-status-present"]').click();
    await page.locator('[data-testid="attendance-confirm-submit"]').click();
    await page.waitForFunction(() => /Recorded Ahmed Hassan — present/.test(document.querySelector('[data-testid="attendance-feedback"]')?.textContent || ''));
    state = await mockState();
    assert.ok(state.attendance.some((r) => r.key === '502:11' && r.status === 'present'), 'meeting 502 record');
    assert.ok(state.attendance.some((r) => r.key === '501:11' && r.status === 'late'), 'meeting 501 record unchanged');
    console.log('PASS [attendance] multiple meetings kept separate');

    // Offline: roster cached, scan/manual resolve offline, durable queue + CSV export.
    await meetingSelect.selectOption('501');
    await page.locator('[data-testid="attendance-roster-count"]').waitFor({ timeout: 10_000 });
    await context.setOffline(true);
    const syncStatus = page.locator('[data-testid="attendance-sync-status"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="attendance-sync-status"]')?.getAttribute('data-online') === 'false');
    await lookup('20260012');
    await confirm.waitFor({ timeout: 10_000 });
    assert.equal(await confirm.getAttribute('data-verification'), 'offline', 'offline resolution uses cached roster');
    assert.match(await page.locator('[data-testid="attendance-confirm-name"]').innerText(), /Sara Ali/);
    await page.locator('[data-testid="attendance-status-present"]').click();
    await page.locator('[data-testid="attendance-confirm-submit"]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="attendance-record"][data-state="pending"]'));
    assert.ok((await syncStatus.getAttribute('data-pending')) === '1', 'one record pending sync');
    state = await mockState();
    assert.equal(state.attendance.filter((r) => r.key === '501:12').length, 0, 'offline record must not reach the server yet');

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 10_000 }),
      page.locator('[data-testid="attendance-export-csv"]').click(),
    ]);
    const csvPath = await download.path();
    const csv = fs.readFileSync(csvPath, 'utf8');
    assert.match(csv, /Sara Ali/);
    assert.match(csv, /20260012/);
    assert.match(csv, /pending \(unverified\)/);
    console.log('PASS [attendance] offline queue + CSV export (pending/unverified)');

    // Reconnect → automatic idempotent sync.
    await context.setOffline(false);
    await page.waitForFunction(
      () => document.querySelector('[data-testid="attendance-record"][data-state="verified"] [data-testid], [data-testid="attendance-record"][data-state="verified"]')?.textContent?.includes('Sara Ali'),
      null,
      { timeout: 20_000 },
    );
    state = await mockState();
    const synced = state.attendance.find((r) => r.key === '501:12');
    assert.ok(synced, 'offline record synced after reconnect');
    assert.equal(synced.source, 'offline');
    assert.equal(synced.method, 'offline_manual');
    assert.equal(state.recordCalls.filter((c) => c.meeting === 501 && c.member === 12).length, 1, 'sync must send exactly one record request');
    assert.equal(await syncStatus.getAttribute('data-pending'), '0');
    console.log('PASS [attendance] reconnect sync (single request, marked offline source)');

    // Retry / idempotency: same clientRef replayed returns the stored receipt; reuse for another member is a conflict.
    const replay = await page.evaluate(async () => {
      const clientRef = crypto.randomUUID();
      const body = { meetingId: 501, memberId: 13, status: 'excused', method: 'offline_manual', clientRef, markedAt: new Date().toISOString(), code: '20260013' };
      const post = (payload) =>
        fetch('/api/meetings/attendance/record', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
          .then(async (r) => ({ status: r.status, json: await r.json() }));
      const first = await post(body);
      const retry = await post(body);
      const hijack = await post({ ...body, memberId: 11, code: '20260011' });
      const badRef = await post({ ...body, clientRef: 'not-a-uuid', memberId: 12 });
      return { first, retry, hijack, badRef };
    });
    assert.equal(replay.first.status, 200, `replay failed: ${JSON.stringify(replay.first.json)}`);
    assert.equal(replay.first.json.result?.status, 'recorded');
    assert.deepEqual(replay.retry.json.result, replay.first.json.result, 'retry with the same key returns the same receipt');
    assert.equal(replay.hijack.json.result.status, 'conflict');
    assert.equal(replay.hijack.json.result.reason, 'idempotency_conflict');
    assert.equal(replay.badRef.status, 400, 'clientRef must be a UUID');
    state = await mockState();
    assert.equal(state.attendance.filter((r) => r.key === '501:13').length, 1);
    assert.ok(state.attendance.some((r) => r.key === '501:13' && r.status === 'excused'));
    console.log('PASS [attendance] retry idempotency + conflict + clientRef validation');

    // Foreign origin is rejected (CSRF protection stays on).
    const foreign = await page.request.post(`${baseUrl}/api/meetings/attendance/resolve`, {
      headers: { Origin: 'https://evil.example' },
      data: { meetingId: 501, code: '20260011' },
    });
    assert.equal(foreign.status(), 403, 'foreign origin must be rejected (CSRF)');
    const sameOrigin = await page.request.post(`${baseUrl}/api/meetings/attendance/resolve`, {
      headers: { Origin: baseUrl },
      data: { meetingId: 501, code: '20260011' },
    });
    assert.equal(sameOrigin.status(), 200, 'same-origin organizer resolve works');
    console.log('PASS [attendance] CSRF: foreign origin 403, same origin 200');
    assertClean(errors, '[attendance admin]');
    await context.close();
  }

  // Unauthorized organizer (member / head / monitor sessions) must get 403 from the server.
  for (const role of ['member', 'head', 'monitor']) {
    const { context, page } = await roleContext(role, { viewport: { width: 1024, height: 800 } });
    await page.goto(`${baseUrl}/member`, { waitUntil: 'load', timeout: 60_000 });
    const result = await page.evaluate(async () => {
      const post = (path, body) =>
        fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
      return {
        resolve: await post('/api/meetings/attendance/resolve', { meetingId: 501, code: '20260011' }),
        record: await post('/api/meetings/attendance/record', {
          meetingId: 501,
          memberId: 11,
          status: 'present',
          method: 'manual',
          clientRef: crypto.randomUUID(),
          markedAt: new Date().toISOString(),
          code: '20260011',
        }),
      };
    });
    assert.equal(result.resolve.status, 403, `${role} resolve must be 403`);
    assert.equal(result.record.status, 403, `${role} record must be 403`);
    assert.ok(!result.resolve.json.result, `${role} must not see member data`);
    await context.close();
    console.log(`PASS [attendance] unauthorized organizer blocked (role=${role})`);
  }

  /* ── 6) Navigation: one model, active route, collapse, drawer, keyboard, roles ── */
  {
    const { context, page, errors } = await roleContext('admin', { viewport: { width: 1440, height: 900 }, locale: 'en', theme: 'dark' });
    await page.goto(`${baseUrl}/admin/tasks`, { waitUntil: 'load', timeout: 60_000 });
    const sidebar = page.locator('[data-testid="ph-sidebar"]');
    const hrefs = await sidebar.locator('a.ph-nav-link').evaluateAll((els) => els.map((el) => el.getAttribute('href')));
    assert.ok(hrefs.includes('/admin/tasks'), 'admin nav contains Tasks');
    assert.equal(new Set(hrefs).size, hrefs.length, `navigation has duplicate destinations: ${hrefs.join(',')}`);
    assert.ok(!hrefs.some((h) => h.includes('?')), 'no query-tab duplicates in navigation');
    const current = await sidebar.locator('a.ph-nav-link[aria-current="page"]').getAttribute('href');
    assert.equal(current, '/admin/tasks', 'active route is visible via aria-current');
    const operations = page.locator('[data-testid="nav-section-operations"]');
    const projects = page.locator('[data-testid="nav-section-projects"]');
    const finance = page.locator('[data-testid="nav-section-finance"]');
    assert.equal(await operations.getAttribute('aria-expanded'), 'true', 'active group auto-opens');
    assert.equal(await projects.getAttribute('aria-expanded'), 'false', 'inactive groups start closed');
    assert.equal(await finance.getAttribute('aria-expanded'), 'false', 'inactive groups start closed');
    await page.evaluate(() => localStorage.setItem('phantoms_nav_collapsed', JSON.stringify(['projects', 'finance'])));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('[data-testid="nav-section-operations"]')?.getAttribute('aria-expanded') === 'true');
    await page.waitForFunction(() => localStorage.getItem('phantoms_nav_collapsed') === null);
    assert.equal(await projects.getAttribute('aria-expanded'), 'false', 'stale multi-open state is ignored on refresh');
    assert.equal(await finance.getAttribute('aria-expanded'), 'false', 'refresh opens only the active route group');
    assert.equal(await page.evaluate(() => localStorage.getItem('phantoms_nav_collapsed')), null, 'stale multi-open preference is removed');

    const shellGeometry = await page.evaluate(() => {
      const bar = document.querySelector('[data-testid="ph-breadcrumb-page"]')?.closest('.ph-topbar');
      const side = document.querySelector('[data-testid="ph-sidebar"]');
      if (!bar || !side) return null;
      const br = bar.getBoundingClientRect();
      const sr = side.getBoundingClientRect();
      return {
        topbar: { x: br.x, y: br.y, right: br.right, radius: Number.parseFloat(getComputedStyle(bar).borderTopLeftRadius), shadow: getComputedStyle(bar).boxShadow },
        sidebar: { x: sr.x, y: sr.y, right: sr.right, radius: Number.parseFloat(getComputedStyle(side).borderTopLeftRadius), shadow: getComputedStyle(side).boxShadow },
        linkWidths: [...side.querySelectorAll('a.ph-nav-link')].map((link) => Math.round(link.getBoundingClientRect().width)),
        viewport: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
      };
    });
    assert.ok(shellGeometry, 'floating shell elements are present');
    assert.ok(shellGeometry.topbar.x >= 12 && shellGeometry.topbar.y >= 12 && shellGeometry.topbar.right <= shellGeometry.viewport.width - 12, `navbar is inset: ${JSON.stringify(shellGeometry.topbar)}`);
    assert.ok(shellGeometry.sidebar.x >= 12 && shellGeometry.sidebar.y >= 12 && shellGeometry.sidebar.right <= shellGeometry.viewport.width - 12, `sidebar is inset: ${JSON.stringify(shellGeometry.sidebar)}`);
    assert.ok(shellGeometry.topbar.radius >= 18 && shellGeometry.sidebar.radius >= 18, 'navbar and sidebar have rounded corners');
    assert.equal(shellGeometry.topbar.shadow, 'none', 'navbar has no shadow');
    assert.equal(shellGeometry.sidebar.shadow, 'none', 'sidebar has no shadow');
    assert.equal(new Set(shellGeometry.linkWidths).size, 1, `all sidebar link rows share the same width: ${shellGeometry.linkWidths.join(',')}`);

    // Opening a second section closes the first; the current group can be closed.
    await projects.click();
    assert.equal(await projects.getAttribute('aria-expanded'), 'true', 'click opens the selected group');
    assert.equal(await operations.getAttribute('aria-expanded'), 'false', 'opening a group closes the previous one');
    await projects.click();
    assert.equal(await projects.getAttribute('aria-expanded'), 'false', 'click closes the active group');
    await projects.focus();
    await page.keyboard.press('Enter');
    assert.equal(await projects.getAttribute('aria-expanded'), 'true', 'Enter opens the selected group');
    await page.keyboard.press('Space');
    assert.equal(await projects.getAttribute('aria-expanded'), 'false', 'Space closes the active group');
    assert.equal(await operations.getAttribute('aria-expanded'), 'false', 'only one group can be open at a time');

    // Route changes reopen only the group containing the active route.
    await page.goto(`${baseUrl}/admin/ledger`, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="nav-section-finance"]')?.getAttribute('aria-expanded') === 'true');
    assert.equal(await operations.getAttribute('aria-expanded'), 'false', 'route change closes the previous group');
    await page.goto(`${baseUrl}/admin/tasks`, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="nav-section-operations"]')?.getAttribute('aria-expanded') === 'true');

    const ownerAvatar = page.locator('.ph-topbar [data-testid="account-avatar"]');
    await ownerAvatar.waitFor({ timeout: 5_000 });
    assert.equal(await ownerAvatar.getAttribute('data-avatar-source'), 'profile', 'saved profile image takes priority over the verified GitHub candidate');
    assert.equal(await page.locator('[data-testid="navbar-theme"], [data-testid="navbar-lang"]').count(), 0, 'theme and language are not duplicated in the navbar');
    assert.equal(await sidebar.locator('a[href="/help"], a[href="/account/settings"]').count(), 0, 'account destinations do not repeat in the sidebar');

    console.log('PASS [nav] admin: floating geometry, equal link widths, exclusive accordion, route and keyboard behavior');

    // Collapse/expand rail, persisted.
    await page.locator('[data-testid="sidebar-collapse"]').click();
    assert.equal(await sidebar.getAttribute('data-collapsed'), 'true');
    assert.equal(await page.evaluate(() => localStorage.getItem('phantoms_sidebar_collapsed')), 'true');
    assert.ok(await sidebar.locator('a.ph-nav-link[href="/admin/tasks"]').getAttribute('title'), 'collapsed links keep an accessible label');
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('[data-testid="ph-sidebar"]')?.getAttribute('data-collapsed') === 'true');
    await page.locator('[data-testid="sidebar-collapse"]').click();
    assert.equal(await sidebar.getAttribute('data-collapsed'), 'false');
    assert.equal(await page.evaluate(() => localStorage.getItem('phantoms_sidebar_collapsed')), 'false');
    console.log('PASS [nav] collapse/expand persisted');

    // Keyboard Tab reaches navigation links in order.
    await page.locator('a.ph-nav-link[href="/admin/dashboard"]').focus();
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const el = document.activeElement;
      return { tag: el?.tagName, href: el?.getAttribute('href') ?? null, inSidebar: Boolean(el?.closest('[data-testid="ph-sidebar"]')) };
    });
    assert.ok(focused.inSidebar, `Tab should keep keyboard focus inside the sidebar (got ${JSON.stringify(focused)})`);
    assert.ok(focused.tag === 'A' || focused.tag === 'BUTTON', 'sidebar focus targets are links or buttons');

    // Workspace selector is below route navigation, has only server-authorized choices, and opens upward.
    const ws = page.locator('[data-testid="ws-switcher-sidebar"]');
    assert.equal(await ws.evaluate((el) => el.closest('.ph-sb-footer') !== null), true, 'workspace selector is in the sidebar footer');
    assert.equal(await sidebar.locator('.ph-sb-top [data-testid^="ws-switcher-"]').count(), 0, 'there is no selector at the top of the sidebar');
    await ws.focus();
    await page.keyboard.press('Enter');
    assert.equal(await ws.getAttribute('aria-expanded'), 'true', 'workspace switcher opens with Enter');
    const wsMenu = page.locator('[data-testid="workspace-menu"]');
    await wsMenu.waitFor({ timeout: 3_000 });
    assert.equal(await ws.getAttribute('aria-controls'), await wsMenu.getAttribute('id'), 'workspace trigger controls its floating menu');
    const wsItems = wsMenu.locator('[role="menuitemradio"]');
    const ownerWorkspaceHrefs = await wsItems.evaluateAll((els) => els.map((el) => el.getAttribute('href')));
    assert.deepEqual(ownerWorkspaceHrefs.sort(), ['/admin/dashboard', '/member', `/team/${TEAM_UUID}`].sort(), 'workspace menu contains only the owner session’s authorized workspaces');
    assert.equal(await wsMenu.locator('[aria-checked="true"]').count(), 1, 'current workspace has one checked indicator');
    const workspaceBox = await wsMenu.boundingBox();
    const workspaceTriggerBox = await ws.boundingBox();
    assert.ok(workspaceBox && workspaceTriggerBox && workspaceBox.y + workspaceBox.height <= workspaceTriggerBox.y + 2, 'desktop workspace popover opens upward');
    assert.equal(await operations.getAttribute('aria-expanded'), 'true', 'workspace menu does not change the sidebar accordion');
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitemradio', null, { timeout: 3_000 });
    await page.keyboard.press('Escape');
    assert.equal(await ws.getAttribute('aria-expanded'), 'false', 'Escape closes the workspace menu');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'ws-switcher-sidebar', 'Escape returns focus to the workspace trigger');
    await ws.click();
    await wsMenu.waitFor({ timeout: 3_000 });
    await page.mouse.click(700, 820);
    assert.equal(await ws.getAttribute('aria-expanded'), 'false', 'outside click closes the workspace popover');
    await ws.click();
    await wsMenu.waitFor({ timeout: 3_000 });
    await wsMenu.locator('[role="menuitemradio"][href="/member"]').click();
    await page.waitForURL('**/member', { timeout: 10_000 });
    assert.equal(await page.locator('[data-testid="workspace-menu"]').count(), 0, 'selecting a workspace closes its popover');
    await page.goto(`${baseUrl}/admin/tasks`, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="nav-section-operations"]')?.getAttribute('aria-expanded') === 'true');

    // Navbar owns the single profile/account dropdown; opening it never mutates the sidebar accordion.
    await page.waitForFunction(() =>
      document.documentElement.lang === 'en' &&
      document.documentElement.dir === 'ltr' &&
      document.querySelector('[data-testid="ph-breadcrumb-page"]')?.textContent?.trim() === 'Tasks' &&
      document.querySelector('[data-testid="navbar-workspace"]')?.textContent?.trim() === 'Owner Workspace',
      null,
      { timeout: 5_000 },
    );
    assert.equal((await page.locator('[data-testid="ph-breadcrumb-page"]').innerText()).trim(), 'Tasks', 'navbar shows the current page title');
    assert.equal(await page.locator('[data-testid="navbar-workspace"]').innerText(), 'Owner Workspace', 'navbar shows the workspace');
    const profileTrigger = page.locator('[data-testid="navbar-profile"]');
    await profileTrigger.focus();
    await page.keyboard.press('Enter');
    assert.equal(await profileTrigger.getAttribute('aria-expanded'), 'true');
    const accountMenu = page.locator('[data-testid="account-menu"]');
    await accountMenu.waitFor({ timeout: 3_000 });
    assert.equal(await accountMenu.getAttribute('data-menu-origin'), 'navbar');
    assert.equal(await profileTrigger.getAttribute('aria-controls'), await accountMenu.getAttribute('id'), 'profile trigger controls its account menu');
    assert.equal(await page.locator('[data-testid="account-menu"]').count(), 1, 'navbar and sidebar do not render duplicate account menus');
    assert.equal(await accountMenu.locator('a[href="/account/settings"]').count(), 1, 'Settings belongs to the account dropdown');
    assert.equal(await accountMenu.locator('a[href="/help"]').count(), 1, 'Help belongs to the account dropdown');
    assert.equal(await accountMenu.locator('[data-testid="account-theme"]').count(), 1, 'Theme has one account-menu control');
    assert.equal(await accountMenu.locator('[data-testid="account-language"]').count(), 1, 'Language has one account-menu control');
    assert.equal(await page.locator('[data-testid="navbar-theme"], [data-testid="navbar-lang"]').count(), 0, 'there are no navbar theme/language controls');
    assert.equal(await operations.getAttribute('aria-expanded'), 'true', 'opening the navbar menu does not change the active section');
    assert.equal(await finance.getAttribute('aria-expanded'), 'false', 'opening the navbar menu leaves inactive sections closed');
    const firstItem = accountMenu.locator('[role="menuitem"]').first();
    await firstItem.waitFor({ timeout: 3_000 });
    await profileTrigger.press('ArrowDown');
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitem', null, { timeout: 3_000 }).catch(() => {});
    assert.ok(await page.evaluate(() => document.activeElement?.getAttribute('role') === 'menuitem'), 'ArrowDown focuses the first menu item');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement?.closest('.ph-profile-menu') !== null), true, 'ArrowDown keeps focus inside the menu');
    await page.keyboard.press('Escape');
    assert.equal(await profileTrigger.getAttribute('aria-expanded'), 'false', 'Escape closes the profile menu');
    // Outside click closes it too.
    await profileTrigger.click();
    await page.mouse.click(700, 820);
    assert.equal(await profileTrigger.getAttribute('aria-expanded'), 'false', 'outside click closes the profile menu');
    const sidebarProfileTrigger = page.locator('[data-testid="sidebar-profile-trigger"]');
    await sidebarProfileTrigger.click();
    assert.equal(await sidebarProfileTrigger.getAttribute('aria-expanded'), 'true', 'sidebar profile card opens the same account dropdown');
    assert.equal(await profileTrigger.getAttribute('aria-expanded'), 'false', 'opening sidebar profile closes the navbar placement');
    assert.equal(await accountMenu.getAttribute('data-menu-origin'), 'sidebar');
    assert.equal(await page.locator('[data-testid="account-menu"]').count(), 1, 'one account menu exists regardless of trigger');
    await page.keyboard.press('Escape');
    assert.equal(await sidebarProfileTrigger.getAttribute('aria-expanded'), 'false', 'Escape closes the sidebar account dropdown');

    const create = page.locator('[data-testid="navbar-create"]');
    await create.click();
    const createMenu = page.locator('[data-testid="create-menu"]');
    const createItems = createMenu.locator('[role="menuitem"]');
    await createItems.first().waitFor({ timeout: 3_000 });
    assert.equal(await create.getAttribute('aria-controls'), await createMenu.getAttribute('id'), 'Create trigger controls its floating menu');
    assert.equal(await operations.getAttribute('aria-expanded'), 'true', 'Create menu remains independent of the sidebar accordion');
    const createHrefs = await createItems.evaluateAll((els) => els.map((el) => el.getAttribute('href')));
    assert.ok(createHrefs.length > 0, 'Create menu has contextual destinations');
    assert.ok(createHrefs.every((href) => href.startsWith('/admin/')), `Create menu stays inside the workspace (${createHrefs.join(',')})`);
    assert.equal(new Set(createHrefs).size, createHrefs.length, 'Create menu has no duplicate destinations');
    await page.keyboard.press('Escape');
    assert.equal(await create.getAttribute('aria-expanded'), 'false', 'Escape closes the Create menu');
    await finance.click();
    assert.equal(await finance.getAttribute('aria-expanded'), 'true', 'sidebar accordion interaction remains local');
    assert.equal(await profileTrigger.getAttribute('aria-expanded'), 'false', 'sidebar interaction does not open a navbar menu');
    await page.goto(`${baseUrl}/admin/tasks`, { waitUntil: 'load', timeout: 60_000 });
    const searchButton = page.locator('.ph-search-btn');
    await searchButton.click();
    const searchInput = page.locator('.ph-cmd-input');
    await searchInput.waitFor({ timeout: 3_000 });
    await searchInput.fill('Settings');
    assert.equal(await page.locator('.ph-cmd-item').count(), 0, 'Settings is not duplicated into quick search');
    await searchInput.fill('Help');
    assert.equal(await page.locator('.ph-cmd-item').count(), 0, 'Help is not duplicated into quick search');
    await page.keyboard.press('Escape');
    await page.locator('.ph-cmd-backdrop').waitFor({ state: 'detached', timeout: 3_000 });
    console.log('PASS [nav] footer workspace switcher, one account menu, exclusive accordion and independent navbar popovers');

    // Help Center route renders inside the shell.
    await page.goto(`${baseUrl}/help`, { waitUntil: 'load', timeout: 60_000 });
    await page.locator('[data-testid="help-center-page"]').waitFor({ timeout: 10_000 });
    await page
      .waitForFunction(() => document.querySelector('[data-testid="ph-breadcrumb-page"]')?.textContent?.trim() === 'Help center', null, { timeout: 5_000 })
      .catch(() => {});
    assert.equal(await page.locator('[data-testid="ph-breadcrumb-page"]').innerText(), 'Help center');
    const helpOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(helpOverflow <= 4, `/help overflow ${helpOverflow}px`);
    console.log('PASS [nav] Help center page');
    assertClean(errors, '[nav admin]');
    await context.close();
  }

  // Tablet (768px): sidebar is a compact icon rail, navbar stays usable.
  {
    const { context, page } = await roleContext('admin', { viewport: { width: 768, height: 1024 }, locale: 'en', theme: 'light' });
    await page.goto(`${baseUrl}/admin/tasks`, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="ph-sidebar"]')?.getAttribute('data-tablet') === 'true');
    const tabletChrome = await page.evaluate(() => {
      const side = document.querySelector('[data-testid="ph-sidebar"]');
      const top = document.querySelector('.ph-topbar');
      if (!side || !top) return null;
      const sr = side.getBoundingClientRect();
      const tr = top.getBoundingClientRect();
      return { width: sr.width, x: sr.x, y: sr.y, topX: tr.x, topY: tr.y, radius: Number.parseFloat(getComputedStyle(side).borderTopLeftRadius), shadow: getComputedStyle(side).boxShadow };
    });
    assert.ok(tabletChrome && tabletChrome.width > 200 && tabletChrome.width < 240, `tablet sidebar keeps the accordion layout (${tabletChrome?.width}px)`);
    assert.ok(tabletChrome.x >= 12 && tabletChrome.y >= 12 && tabletChrome.topX >= 12 && tabletChrome.topY >= 12, 'tablet navbar and sidebar are inset');
    assert.ok(tabletChrome.radius >= 18 && tabletChrome.shadow === 'none', 'tablet sidebar has rounded corners and no shadow');
    assert.equal(await page.locator('[data-testid="nav-section-operations"]').getAttribute('aria-expanded'), 'true', 'tablet active group opens');
    assert.equal(await page.locator('[data-testid="nav-section-finance"]').getAttribute('aria-expanded'), 'false', 'tablet inactive groups stay closed');
    assert.ok(await page.locator('[data-testid="ph-sidebar"] a[href="/admin/tasks"]').isVisible(), 'tablet active group exposes its links');
    assert.ok(await page.locator('[data-testid="navbar-create"]').isVisible(), 'tablet navbar keeps the Create action');
    await page.locator('[data-testid="sidebar-collapse"]').click();
    const tabletDrawer = page.locator('[data-testid="ph-drawer"] .ph-drawer-panel');
    await tabletDrawer.waitFor({ timeout: 5_000 });
    const drawerGeometry = await tabletDrawer.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, width: r.width, radius: Number.parseFloat(getComputedStyle(el).borderTopLeftRadius), shadow: getComputedStyle(el).boxShadow };
    });
    assert.ok(drawerGeometry.x >= 8 && drawerGeometry.y >= 8 && drawerGeometry.right <= 760, `tablet drawer is inset: ${JSON.stringify(drawerGeometry)}`);
    assert.ok(drawerGeometry.radius >= 18 && drawerGeometry.shadow === 'none', 'tablet drawer is rounded without a shadow');
    await page.keyboard.press('Escape');
    await page.locator('[data-testid="ph-drawer"]').waitFor({ state: 'detached', timeout: 5_000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 4, `tablet overflow ${overflow}px`);
    console.log(`PASS [nav] tablet floating shell + inset drawer (sidebar=${tabletChrome.width}px, overflow=${overflow}px)`);
    await context.close();
  }

  {
    const { context, page } = await roleContext('member', { viewport: { width: 390, height: 844 }, locale: 'ar', theme: 'light' });
    await page.route('**/_next/image*', async (route) => {
      const source = new URL(route.request().url()).searchParams.get('url') || '';
      if (source.startsWith('https://avatars.githubusercontent.com/')) {
        return route.fulfill({ status: 200, contentType: 'image/png', body: githubAvatarFixture });
      }
      return route.continue();
    });
    await page.goto(`${baseUrl}/member`, { waitUntil: 'load', timeout: 60_000 });
    const memberAvatar = page.locator('.ph-topbar [data-testid="account-avatar"]');
    await page.waitForFunction(() => document.querySelector('.ph-topbar [data-testid="account-avatar"]')?.getAttribute('data-avatar-source') === 'github', null, { timeout: 10_000 });
    assert.equal(await memberAvatar.getAttribute('data-avatar-source'), 'github', 'a failed saved avatar falls through to the verified GitHub image');
    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl', 'Arabic session renders right-to-left');
    assert.equal(await page.locator('[data-testid="navbar-theme"], [data-testid="navbar-lang"]').count(), 0, 'mobile navbar has no duplicate theme/language controls');
    const memberHrefs = await page.evaluate(() => {
      const drawerSource = document.querySelector('[data-testid="ph-sidebar"]');
      return drawerSource ? [...drawerSource.querySelectorAll('a.ph-nav-link')].map((a) => a.getAttribute('href')) : [];
    });
    assert.ok(memberHrefs.every((h) => h.startsWith('/member')), `member sidebar contains only member routes (${memberHrefs.join(',')})`);
    assert.ok(!memberHrefs.includes('/admin/tasks'), 'member nav must not expose admin routes');
    assert.ok(!memberHrefs.includes('/member/notifications'), 'notifications belong to the navbar, not the sidebar');
    assert.equal(await page.locator('a[data-testid="navbar-notifications"]').getAttribute('href'), '/member/notifications', 'navbar bell owns the authorized member notifications route');
    await page.locator('[data-testid="ph-menu-open"]').click();
    const drawer = page.locator('[data-testid="ph-drawer"]');
    await drawer.waitFor({ timeout: 5_000 });
    const mobileChrome = await page.evaluate(() => {
      const bar = document.querySelector('.ph-topbar');
      const panel = document.querySelector('[data-testid="ph-drawer"] .ph-drawer-panel');
      if (!bar || !panel) return null;
      const br = bar.getBoundingClientRect();
      const pr = panel.getBoundingClientRect();
      return {
        topbar: { x: br.x, y: br.y, right: br.right, radius: Number.parseFloat(getComputedStyle(bar).borderTopLeftRadius), shadow: getComputedStyle(bar).boxShadow },
        drawer: { x: pr.x, y: pr.y, right: pr.right, bottom: pr.bottom, radius: Number.parseFloat(getComputedStyle(panel).borderTopLeftRadius), shadow: getComputedStyle(panel).boxShadow },
        viewport: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
      };
    });
    assert.ok(mobileChrome, 'mobile navbar and drawer panel exist');
    assert.ok(mobileChrome.topbar.x >= 8 && mobileChrome.topbar.y >= 8 && mobileChrome.topbar.right <= mobileChrome.viewport.width - 8, `mobile navbar is inset: ${JSON.stringify(mobileChrome.topbar)}`);
    assert.ok(mobileChrome.drawer.x >= 8 && mobileChrome.drawer.y >= 8 && mobileChrome.drawer.right <= mobileChrome.viewport.width - 8 && mobileChrome.drawer.bottom <= mobileChrome.viewport.height - 8, `mobile drawer is inset: ${JSON.stringify(mobileChrome.drawer)}`);
    assert.ok(mobileChrome.topbar.radius >= 16 && mobileChrome.drawer.radius >= 18, 'mobile navbar and drawer keep rounded corners');
    assert.equal(mobileChrome.topbar.shadow, 'none', 'mobile navbar has no shadow');
    assert.equal(mobileChrome.drawer.shadow, 'none', 'mobile drawer has no shadow');
    assert.equal(await drawer.locator('[data-testid^="ws-switcher-"]').count(), 0, 'a member with one authorized workspace has no redundant workspace switcher');
    const memberOperations = drawer.locator('[data-testid="nav-section-operations"]');
    assert.equal(await memberOperations.getAttribute('aria-expanded'), 'false', 'member overview starts with no section expanded');
    await memberOperations.click();
    assert.equal(await memberOperations.getAttribute('aria-expanded'), 'true', 'member can open the Operations group');
    await drawer.locator('a[href="/member/tasks"]').click();
    await page.waitForURL('**/member/tasks', { timeout: 10_000 });
    await drawer.waitFor({ state: 'detached', timeout: 5_000 });
    await page.locator('[data-testid="ph-menu-open"]').click();
    await drawer.waitFor({ timeout: 5_000 });
    assert.equal(await drawer.locator('a[href="/member/tasks"]').getAttribute('aria-current'), 'page');
    // Outside click closes the drawer.
    await page.mouse.click(30, 400);
    await drawer.waitFor({ state: 'detached', timeout: 5_000 });
    await page.locator('[data-testid="ph-menu-open"]').click();
    await drawer.waitFor({ timeout: 5_000 });
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'detached', timeout: 5_000 });
    // Navbar account menu is unique, keyboard-dismissible, and remains distinct from the drawer accordion.
    await page.locator('[data-testid="ph-menu-open"]').click();
    await drawer.waitFor({ timeout: 5_000 });
    const drawerProfile = drawer.locator('[data-testid="drawer-profile-trigger"]');
    assert.equal(await drawerProfile.getAttribute('aria-controls'), await page.locator('[data-testid="navbar-profile"]').getAttribute('aria-controls'), 'navbar and drawer profile triggers reference one shared account-menu ID');
    await drawerProfile.click();
    const drawerAccountMenu = page.locator('[data-testid="account-menu"]');
    await drawerAccountMenu.waitFor({ timeout: 5_000 });
    assert.equal(await drawerAccountMenu.getAttribute('data-menu-origin'), 'drawer');
    assert.equal(await drawerAccountMenu.locator('a[href="/help"]').count(), 1, 'Help appears once in the drawer account menu');
    assert.equal(await drawerAccountMenu.locator('a[href="/account/settings"]').count(), 1, 'Settings appears once in the drawer account menu');
    assert.equal(await drawerAccountMenu.locator('[data-testid="account-theme"]').count(), 1);
    assert.equal(await drawerAccountMenu.locator('[data-testid="account-language"]').count(), 1);
    await page.keyboard.press('Escape');
    await drawerAccountMenu.waitFor({ state: 'detached', timeout: 5_000 });
    assert.equal(await drawer.getAttribute('data-testid'), 'ph-drawer', 'Escape closes the account popover without closing the drawer');
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'detached', timeout: 5_000 });
    // Mobile navbar stays compact: menu, title, notifications, profile; no theme/language.
    for (const id of ['ph-menu-open', 'ph-breadcrumb-page', 'navbar-notifications', 'navbar-profile']) {
      assert.ok(await page.locator(`[data-testid="${id}"]`).isVisible(), `mobile navbar shows ${id}`);
    }
    assert.equal(await page.locator('[data-testid="navbar-theme"], [data-testid="navbar-lang"]').count(), 0, 'mobile navbar excludes theme and language');
    const bellBox = await page.locator('[data-testid="navbar-notifications"]').boundingBox();
    assert.ok(bellBox && bellBox.y < 70, 'mobile navbar is a single compact row');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 4, `mobile member overflow ${overflow}px`);
    console.log(`PASS [nav] mobile AR member: drawer closes after navigation, active route, Escape, outside click, compact navbar (overflow=${overflow}px)`);
    await context.close();
  }

  {
    const { context, page } = await roleContext('member', { viewport: { width: 390, height: 844 }, locale: 'en', theme: 'light' });
    await page.route('**/_next/image*', async (route) => {
      const source = new URL(route.request().url()).searchParams.get('url') || '';
      if (source.startsWith('https://avatars.githubusercontent.com/')) {
        return route.fulfill({ status: 503, contentType: 'image/png', body: 'fixture unavailable' });
      }
      return route.continue();
    });
    await page.goto(`${baseUrl}/member`, { waitUntil: 'load', timeout: 60_000 });
    const avatar = page.locator('.ph-topbar [data-testid="account-avatar"]');
    await page.waitForFunction(() => document.querySelector('.ph-topbar [data-testid="account-avatar"]')?.getAttribute('data-avatar-source') === 'initials', null, { timeout: 10_000 });
    assert.equal(await avatar.getAttribute('data-avatar-source'), 'initials', 'initials appear only after both saved and verified GitHub image candidates fail');
    assert.equal(await avatar.locator('.ph-avatar-initials').count(), 1, 'image failures render an initials fallback');
    await context.close();
  }

  for (const [role, start, expected, forbidden, permittedWorkspaces, permittedRoles] of [
    ['staffAdmin', '/admin/tasks', '/admin/tasks', '/admin/access', ['/admin/dashboard', `/team/${TEAM_UUID}`, '/member'], ['Admin', 'Team Head', 'Member']],
    ['head', `/team/${TEAM_UUID}`, `/team/${TEAM_UUID}/tasks`, '/admin/tasks', [`/team/${TEAM_UUID}`, '/member'], ['Team Head', 'Member']],
    ['monitor', `/team/${TEAM_UUID}`, `/team/${TEAM_UUID}/members`, '/admin/tasks', [`/team/${TEAM_UUID}`, '/member'], ['Team Monitor', 'Member']],
  ]) {
    const { context, page } = await roleContext(role, { viewport: { width: 1280, height: 800 }, locale: 'en', theme: 'dark' });
    await page.goto(`${baseUrl}${start}`, { waitUntil: 'load', timeout: 60_000 });
    const hrefs = await page.locator('[data-testid="ph-sidebar"] a.ph-nav-link').evaluateAll((els) => els.map((el) => el.getAttribute('href')));
    assert.ok(hrefs.includes(expected), `${role} nav contains ${expected} (${hrefs.join(',')})`);
    assert.ok(!hrefs.includes(forbidden), `${role} nav must not contain ${forbidden}`);
    const workspaceTrigger = page.locator('[data-testid="ws-switcher-sidebar"]');
    assert.equal(await workspaceTrigger.count(), 1, `${role} with multiple permitted workspaces has a switcher`);
    await workspaceTrigger.click();
    const workspaceMenu = page.locator('[data-testid="workspace-menu"]');
    await workspaceMenu.waitFor({ timeout: 5_000 });
    const actualWorkspaces = await workspaceMenu.locator('[role="menuitemradio"]').evaluateAll((els) => els.map((el) => el.getAttribute('href')));
    assert.deepEqual(actualWorkspaces.sort(), permittedWorkspaces.sort(), `${role} switcher contains only its authorized destinations`);
    const actualRoles = await workspaceMenu.locator('.ph-menu-item-main small').allTextContents();
    assert.deepEqual(actualRoles.sort(), permittedRoles.sort(), `${role} switcher exposes accurate workspace roles`);
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitemradio', null, { timeout: 3_000 });
    await page.keyboard.press('Escape');
    assert.equal(await workspaceTrigger.getAttribute('aria-expanded'), 'false', `${role} workspace menu closes with Escape`);
    console.log(`PASS [nav] role=${role} scoped team navigation`);
    await context.close();
  }

  {
    const { context, page } = await roleContext('member', { viewport: { width: 1280, height: 800 }, locale: 'en', theme: 'dark' });
    await page.goto(`${baseUrl}/member`, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => document.documentElement.lang === 'en' && document.documentElement.dir === 'ltr', null, { timeout: 5_000 });
    assert.equal(await page.locator('[data-testid="ws-switcher-sidebar"]').count(), 0, 'member session cannot switch to any unauthorized workspace');
    assert.equal(await page.locator('[data-testid="navbar-theme"], [data-testid="navbar-lang"]').count(), 0, 'English navbar also omits account-only controls');
    assert.equal(await page.locator('html').getAttribute('dir'), 'ltr', 'English session renders left-to-right');
    await context.close();
  }

  /* ── 6) Canonical task service: Dashboard ↔ Tasks consistency, filters, scope, errors ── */
  const setCanonicalMode = (m) =>
    fetch(`http://127.0.0.1:${mockPort}/__mock/canonical`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: m }),
    }).then((r) => r.json());
  const toNum = (text) =>
    Number(
      String(text ?? '')
        .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
        .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
        .replace(/[^\d]/g, ''),
    );
  const kpiText = (page, id) =>
    page
      .locator(`[data-testid="${id}"] strong`)
      .first()
      .evaluate((el) => el.querySelector('.sr-only')?.textContent ?? el.textContent)
      .then(toNum);
  const waitKpi = async (page, id, expected, label) => {
    await page.waitForFunction(
      ({ id, expected }) => {
        const el = document.querySelector(`[data-testid="${id}"] strong`);
        if (!el) return false;
        const n = Number(String(el.querySelector('.sr-only')?.textContent ?? el.textContent).replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) & 0xf)).replace(/[^\d]/g, ''));
        return n === expected;
      },
      { id, expected },
      { timeout: 15_000 },
    ).catch(() => {});
    const actual = await kpiText(page, id);
    assert.equal(actual, expected, `${label}: ${id} expected ${expected}, got ${actual}`);
  };
  const tabCount = (page, key) => page.locator(`[data-filter="${key}"]`).innerText().then(toNum);
  const EXPECT = {
    admin: { groups: 4, assignments: 7, approved: 1, review: 2, overdueGroups: 2, overdueAssignments: 5, revision: 1 },
    member: { groups: 1, assignments: 1, approved: 0, review: 0, overdueGroups: 1, overdueAssignments: 1, revision: 1, active: 1 },
    team: { groups: 2, assignments: 2, approved: 1, review: 1, overdueGroups: 1, overdueAssignments: 1, revision: 0 },
  };

  for (const view of [
    { name: 'tasks-consistency-desktop-en', viewport: { width: 1440, height: 900 }, locale: 'en', theme: 'light' },
    { name: 'tasks-consistency-mobile-ar', viewport: { width: 390, height: 844 }, locale: 'ar', theme: 'light' },
  ]) {
    const { context, page, errors } = await roleContext('admin', { viewport: view.viewport, locale: view.locale, theme: view.theme });

    // Tasks page numbers.
    await page.goto(`${baseUrl}/admin/tasks`, { waitUntil: 'load', timeout: 60_000 });
    await page.locator('[data-testid="tasks-workspace"]').waitFor({ timeout: 20_000 });
    await waitKpi(page, 'tasks-kpi-total', EXPECT.admin.groups, view.name);
    assert.equal((await page.locator('[data-testid="tasks-kpi-total"] .ph-kpi-label').innerText()).trim(), view.locale === 'ar' ? 'إجمالي المهام' : 'Total Tasks', `${view.name}: Board total KPI identifies task groups`);
    await waitKpi(page, 'tasks-kpi-overdue', EXPECT.admin.overdueGroups, view.name);
    await waitKpi(page, 'tasks-kpi-approved', EXPECT.admin.approved, view.name);
    await waitKpi(page, 'tasks-kpi-review', EXPECT.admin.review, view.name);
    await waitKpi(page, 'tasks-kpi-revision', EXPECT.admin.revision, view.name);
    assert.equal(await tabCount(page, 'overdue'), EXPECT.admin.overdueGroups, `${view.name}: Board overdue tab counts task groups`);
    assert.equal(await tabCount(page, 'revision'), EXPECT.admin.revision, `${view.name}: Board revision tab counts task groups`);
    assert.equal(await page.locator('[data-testid="task-card"]').count(), EXPECT.admin.groups, `${view.name}: four task groups contain seven assignments`);
    assert.equal(await page.locator('.ph-task-overview-grid [data-testid="task-card"]').count(), EXPECT.admin.groups, `${view.name}: default Tasks tab renders the card view`);
    assert.ok(await page.locator('.ph-task-overview-grid a[href^="/admin/tasks/legacy"]').count() > 0, `${view.name}: managers can open read-only legacy task details`);
    assert.equal(await page.locator('.ph-task-overview-grid .ph-avatar-circle img[src="https://github.com/TheSeifDev.png?size=80"]').count() > 0, true, `${view.name}: linked member shows the GitHub avatar`);
    assert.equal(await page.locator('[data-filter="progress"]').count(), 0, `${view.name}: in-progress filter is removed`);
    const taskViewTabs = page.locator('[data-testid="tasks-workspace"] .ph-page-header .ph-tabs');
    await taskViewTabs.getByRole('button', { name: view.locale === 'ar' ? 'مجلدات' : 'Folders' }).click();
    const personChip = page.locator('.ph-task-person').first();
    await personChip.waitFor();
    const chipWidth = await personChip.evaluate((element) => element.getBoundingClientRect().width);
    assert.ok(chipWidth > 34, `${view.name}: person chip must not collapse to the old 34px avatar width`);
    await taskViewTabs.getByRole('button', { name: view.locale === 'ar' ? 'المهام' : 'Tasks' }).click();
    await taskViewTabs.getByRole('button', { name: view.locale === 'ar' ? 'لوحة' : 'Board' }).click();
    assert.equal(await page.locator('[data-col="progress"]').count(), 0, `${view.name}: in-progress board column is removed`);
    assert.equal(await page.locator('[data-col="revision"] [data-testid="task-card"]').count(), EXPECT.admin.revision, `${view.name}: revision tasks remain visible`);
    assert.equal(await page.locator('.ph-kanban-grid [data-testid="task-card"]').count(), EXPECT.admin.groups, `${view.name}: removing the column does not hide tasks`);
    await taskViewTabs.getByRole('button', { name: view.locale === 'ar' ? 'المهام' : 'Tasks' }).click();
    const scopeText = await page.locator('[data-testid="tasks-scope-indicator"]').innerText();
    assert.ok(/Workspace|مساحة/.test(scopeText), `${view.name}: scope indicator visible (${scopeText})`);

    // Under-review & Approved filters return exact subsets.
    await page.locator('[data-filter="review"]').click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get('filter') === 'review');
    assert.equal(await page.locator('[data-testid="task-card"]').count(), EXPECT.admin.review, `${view.name}: under-review task cards`);
    await page.locator('[data-filter="approved"]').click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get('filter') === 'approved');
    assert.equal(await page.locator('[data-testid="task-card"]').count(), EXPECT.admin.approved, `${view.name}: approved task cards`);

    // Overdue filter: only overdue cards, each badged.
    await page.locator('[data-filter="overdue"]').click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get('filter') === 'overdue');
    await page.locator('[data-testid="tasks-overdue-summary"]').waitFor({ timeout: 5_000 });
    assert.equal(await page.locator('[data-testid="task-card"]').count(), EXPECT.admin.overdueGroups, `${view.name}: five overdue assignments group into two overdue tasks`);
    assert.equal(await page.locator('[data-testid="task-card"] [data-testid="task-overdue-badge"]').count(), EXPECT.admin.overdueGroups, `${view.name}: every overdue task card badged`);

    // Clear filters.
    await page.locator('[data-testid="tasks-clear-filters"]').click();
    await page.waitForFunction(() => !new URL(location.href).searchParams.get('filter'));
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid="task-card"]').length === n, EXPECT.admin.groups);
    assert.equal(await page.locator('[data-testid="tasks-clear-filters"]').count(), 0, `${view.name}: clear-filters hidden when inactive`);

    // List exposes assignment-level numbers, the same unit as the Dashboard metrics.
    const viewModeTabs = page.locator('[data-testid="tasks-workspace"] .ph-page-header .ph-tabs');
    await viewModeTabs.getByRole('button', { name: view.locale === 'ar' ? 'قائمة' : 'List' }).click();
    await waitKpi(page, 'tasks-kpi-total', EXPECT.admin.assignments, view.name);
    assert.equal((await page.locator('[data-testid="tasks-kpi-total"] .ph-kpi-label').innerText()).trim(), view.locale === 'ar' ? 'إجمالي التكليفات' : 'Total Assignments', `${view.name}: List total KPI identifies assignments`);
    await waitKpi(page, 'tasks-kpi-overdue', EXPECT.admin.overdueAssignments, view.name);
    await waitKpi(page, 'tasks-kpi-review', EXPECT.admin.review, view.name);
    await waitKpi(page, 'tasks-kpi-revision', EXPECT.admin.revision, view.name);
    await waitKpi(page, 'tasks-kpi-approved', EXPECT.admin.approved, view.name);
    assert.equal(await tabCount(page, 'overdue'), EXPECT.admin.overdueAssignments, `${view.name}: List overdue tab counts assignments`);
    assert.equal(await tabCount(page, 'revision'), EXPECT.admin.revision, `${view.name}: List revision tab counts assignments`);

    // Dashboard numbers match the Tasks page's assignment-level List metrics.
    await page.goto(`${baseUrl}/admin/dashboard`, { waitUntil: 'load', timeout: 60_000 });
    await page.locator('[data-testid="dashboard-widgets"]').waitFor({ timeout: 30_000 });
    await waitKpi(page, 'metric-tasks', EXPECT.admin.assignments, view.name);
    await waitKpi(page, 'metric-approved', EXPECT.admin.approved, view.name);
    await waitKpi(page, 'metric-under-review', EXPECT.admin.review, view.name);
    await waitKpi(page, 'dashboard-hero-under-review', EXPECT.admin.review, view.name);
    await waitKpi(page, 'dashboard-hero-overdue', EXPECT.admin.overdueAssignments, view.name);
    assert.equal(toNum(await page.locator('[data-testid="dashboard-status-total"]').innerText()), EXPECT.admin.assignments, `${view.name}: donut center must equal total without double-counting overdue`);
    await waitKpi(page, 'dashboard-status-count-approved', EXPECT.admin.approved, view.name);
    await waitKpi(page, 'dashboard-status-count-underReview', EXPECT.admin.review, view.name);
    await waitKpi(page, 'dashboard-status-count-overdue', EXPECT.admin.overdueAssignments, view.name);

    // Dashboard overdue widget → correctly filtered Tasks page.
    const lateAction = page.locator('[data-testid="dashboard-late-view-tasks"]');
    await lateAction.scrollIntoViewIfNeeded();
    await lateAction.click();
    await page.waitForURL((u) => `${u.pathname}${u.search}`.endsWith('/admin/tasks?filter=overdue'), { timeout: 20_000 });
    await page.locator('[data-filter="overdue"][data-active="true"]').waitFor({ timeout: 20_000 });
    assert.equal(await page.locator('[data-testid="task-card"]').count(), EXPECT.admin.overdueGroups, `${view.name}: dashboard overdue link lands on ${EXPECT.admin.overdueGroups} overdue task cards`);

    assertClean(errors, view.name);
    console.log(`PASS [${mode}] [${view.name}] Dashboard ↔ Tasks assignment metrics consistent in List (assignments=${EXPECT.admin.assignments}, approved=${EXPECT.admin.approved}, review=${EXPECT.admin.review}, overdue=${EXPECT.admin.overdueAssignments})`);
    await context.close();
  }

  // Scope checks: non-owner Admin, Head, Monitor, Member; cross-team & wrong workspace ID denied.
  for (const sc of [
    { role: 'staffAdmin', route: '/admin/tasks', dashboardRoute: '/admin/dashboard', expect: EXPECT.admin },
    { role: 'head', route: `/team/${TEAM_UUID}/tasks`, dashboardRoute: `/team/${TEAM_UUID}`, expect: EXPECT.team },
    { role: 'monitor', route: `/team/${TEAM_UUID}/tasks`, dashboardRoute: `/team/${TEAM_UUID}`, expect: EXPECT.team },
    { role: 'member', route: '/member/tasks', dashboardRoute: '/member', expect: EXPECT.member },
  ]) {
    const { context, page, errors } = await roleContext(sc.role, { viewport: { width: 1280, height: 800 }, locale: 'en', theme: 'light' });
    const res = await page.goto(`${baseUrl}${sc.route}`, { waitUntil: 'load', timeout: 60_000 });
    assert.ok(res && res.status() < 400, `${sc.role} ${sc.route} HTTP ${res?.status()}`);
    await page.locator('[data-testid="tasks-workspace"]').waitFor({ timeout: 20_000 });
    assert.equal(await page.locator('[data-testid="tasks-load-error"]').count(), 0, `${sc.role}: no load error`);
    await waitKpi(page, 'tasks-kpi-total', sc.expect.groups, `scope ${sc.role}`);
    await waitKpi(page, 'tasks-kpi-overdue', sc.expect.overdueGroups, `scope ${sc.role}`);
    await waitKpi(page, 'tasks-kpi-approved', sc.expect.approved, `scope ${sc.role}`);
    await waitKpi(page, 'tasks-kpi-revision', sc.expect.revision, `scope ${sc.role}`);
    assert.equal(await tabCount(page, 'overdue'), sc.expect.overdueGroups, `scope ${sc.role}: Board overdue group count`);
    assert.equal(await tabCount(page, 'revision'), sc.expect.revision, `scope ${sc.role}: Board revision group count`);
    const scopeText = await page.locator('[data-testid="tasks-scope-indicator"]').innerText();
    if (sc.role === 'member') {
      assert.match(scopeText, /My assignments/);
      assert.equal(await page.locator('[data-testid="task-legacy-badge"]').count(), EXPECT.member.groups, 'member task groups are read-only legacy rows');
      assert.equal(await page.locator('a[href^="/member/tasks/legacy"]').count(), 0, 'legacy rows are not linked to a work detail page');
    } else if (sc.role === 'staffAdmin') {
      assert.match(scopeText, /Admin Workspace/);
    } else {
      assert.match(scopeText, /Web Core/);
    }
    // Verify matching canonical task data on the role's dashboard as well.
    await page.goto(`${baseUrl}${sc.dashboardRoute}`, { waitUntil: 'load', timeout: 60_000 });
    if (sc.role === 'staffAdmin') {
      await page.locator('[data-testid="dashboard-widgets"]').waitFor({ timeout: 30_000 });
      await waitKpi(page, 'metric-tasks', sc.expect.assignments, `scope ${sc.role} dashboard`);
      await waitKpi(page, 'dashboard-hero-overdue', sc.expect.overdueAssignments, `scope ${sc.role} dashboard hero overdue`);
    } else {
      await page.locator('.ph-kpi-grid').waitFor({ timeout: 15_000 });
      const kpiMap = await page.locator('.ph-kpi-card').evaluateAll((cards) =>
        Object.fromEntries(cards.map((c) => [c.querySelector('.ph-kpi-label')?.textContent?.trim() ?? '', Number(c.querySelector('.ph-kpi-value')?.textContent?.trim() ?? 'NaN')])),
      );
      if (sc.role === 'member') {
        assert.equal(kpiMap['Active Tasks'] ?? kpiMap['المهام النشطة'], sc.expect.active, 'member dashboard active tasks includes a revision-requested assignment');
        assert.equal(kpiMap['Overdue Tasks'] ?? kpiMap['المهام المتأخرة'], sc.expect.overdueAssignments, 'member dashboard overdue tasks matches canonical assignment count');
      } else {
        assert.equal(kpiMap['Total Tasks'] ?? kpiMap['إجمالي المهام'], sc.expect.assignments, `${sc.role} dashboard total tasks matches canonical assignment count`);
        assert.equal(kpiMap['Overdue'] ?? kpiMap['متأخرة'], sc.expect.overdueAssignments, `${sc.role} dashboard overdue tasks matches canonical assignment count`);
        assert.equal(kpiMap['Approved'] ?? kpiMap['المعتمدة'], sc.expect.approved, `${sc.role} dashboard approved tasks matches canonical count`);
      }
    }
    if (sc.role === 'head') {
      const before = await page.url();
      const foreign = await page.goto(`${baseUrl}/team/99999999-9999-4999-8999-999999999999/tasks`, { waitUntil: 'load', timeout: 60_000 });
      await page.waitForTimeout(500);
      assert.ok(!page.url().includes('99999999'), `cross-team tasks URL must not be served (landed on ${page.url()}, status ${foreign?.status()})`);
      assert.equal(await page.locator('[data-testid="task-card"]').count(), 0, 'cross-team page shows no foreign tasks');
      const wrongWs = await page.goto(`${baseUrl}/team/not-a-valid-workspace-id/tasks`, { waitUntil: 'load', timeout: 60_000 });
      await page.waitForTimeout(500);
      assert.ok(!page.url().includes('not-a-valid-workspace-id'), `wrong workspace ID must not be served (landed on ${page.url()}, status ${wrongWs?.status()})`);
      assert.equal(await page.locator('[data-testid="task-card"]').count(), 0, 'wrong workspace ID shows no tasks');
      void before;
      console.log(`PASS [${mode}] [scope=head] cross-team & wrong workspace ID denied → ${page.url()}`);
    }
    assertClean(errors, `scope ${sc.role}`);
    console.log(`PASS [${mode}] [scope=${sc.role}] ${sc.route} groups=${sc.expect.groups} approved=${sc.expect.approved} overdueGroups=${sc.expect.overdueGroups}`);
    await context.close();
  }

  // Collaborators get safe task details without assignment, submission, review, or score leakage.
  {
    const { context, page, errors } = await roleContext('head', { viewport: { width: 1280, height: 800 }, locale: 'en', theme: 'light' });
    const res = await page.goto(`${baseUrl}/member/tasks/${CANON_WORK[0].id}`, { waitUntil: 'load', timeout: 60_000 });
    assert.ok(res && res.status() < 400, `collaborator task detail HTTP ${res?.status()}`);
    await page.locator('[data-testid="task-detail"]').waitFor({ timeout: 20_000 });
    assert.equal(await page.locator('[data-testid="task-collaborator-view"]').count(), 1, 'non-assignee collaborator sees an explicit read-only badge');
    assert.equal(await page.locator('[data-testid="task-submission-roster"] [data-testid="task-submission-person"]').count(), 0, 'collaborator view hides assignee identities');
    assert.equal(await page.locator('[data-testid="task-review-queue-item"]').count(), 0, 'collaborator view hides pending reviews');
    assert.equal(await page.getByRole('heading', { name: 'Review submission' }).count(), 0, 'collaborator cannot review another assignment');
    assert.equal(await page.getByRole('heading', { name: 'Start work' }).count(), 0, 'collaborator cannot start another assignment');
    assert.equal(await page.getByRole('button', { name: 'Edit task' }).count(), 0, 'collaborator cannot edit the task');
    assert.equal(await page.getByRole('link', { name: 'Open submission' }).count(), 0, 'collaborator cannot open another member submission');
    assert.equal(await page.locator('[data-testid="task-detail"] .ph-task-history-meta').filter({ hasText: 'Submission #' }).count(), 0);
    assertClean(errors, 'collaborator-detail');
    console.log(`PASS [${mode}] [detail] collaborator-only view hides assignment and workflow data`);
    await context.close();
  }

  // Loader failure & malformed null response → explicit error state with retry (never "no tasks"); retry recovers.
  {
    const { context, page, errors } = await roleContext('admin', { viewport: { width: 1280, height: 800 }, locale: 'en', theme: 'light' });
    for (const badMode of ['fail', 'malformed']) {
      await setCanonicalMode(badMode);
      const res = await page.goto(`${baseUrl}/admin/tasks`, { waitUntil: 'load', timeout: 60_000 });
      assert.ok(res && res.status() < 500, `${badMode} load must still render a page (HTTP ${res?.status()})`);
      await page.locator('[data-testid="tasks-load-error"]').waitFor({ timeout: 20_000 });
      await page.locator('[data-testid="tasks-retry"]').waitFor({ timeout: 5_000 });
      const body = await page.locator('body').innerText();
      assert.ok(!/No tasks in this workspace|لا توجد مهام في هذا النطاق/.test(body), `${badMode} must not render the empty state`);
      assert.equal(await page.locator('[data-testid="task-card"]').count(), 0);
      await setCanonicalMode('ok');
      await page.locator('[data-testid="tasks-retry"]').click();
      await page.locator('[data-testid="tasks-load-error"]').waitFor({ state: 'detached', timeout: 20_000 });
      await waitKpi(page, 'tasks-kpi-total', EXPECT.admin.groups, `retry after ${badMode}`);
      console.log(`PASS [${mode}] [tasks] ${badMode} → error state + retry recovers (${EXPECT.admin.groups} task groups)`);
    }
    assertClean(errors, 'tasks-error-state');

    // Dashboard: same failure is an explicit error, not zeros (and hero task chips are hidden).
    await setCanonicalMode('fail');
    await page.goto(`${baseUrl}/admin/dashboard`, { waitUntil: 'load', timeout: 60_000 });
    await page.locator('[data-testid="dashboard-tasks-error"]').waitFor({ timeout: 30_000 });
    assert.equal(await page.locator('[data-testid="dashboard-status-count-approved"]').count(), 0, 'dashboard must not show task zeros on failure');
    assert.equal(await page.locator('[data-testid="dashboard-hero-overdue"]').count(), 0, 'dashboard hero must hide overdue chip on task load failure');
    assert.equal(await page.locator('[data-testid="dashboard-hero-under-review"]').count(), 0, 'dashboard hero must hide under-review chip on task load failure');
    await setCanonicalMode('ok');
    await page.locator('[data-testid="dashboard-tasks-error"] button').click();
    await page.locator('[data-testid="dashboard-widgets"]').waitFor({ timeout: 30_000 });
    await waitKpi(page, 'dashboard-status-count-approved', EXPECT.admin.approved, 'dashboard retry after failure');
    await waitKpi(page, 'dashboard-hero-overdue', EXPECT.admin.overdueAssignments, 'dashboard hero overdue after retry');
    assertClean(errors, 'dashboard-error-state');
    console.log(`PASS [${mode}] [dashboard] task stats failure → error state + retry recovers`);

    // Truthful empty state.
    await setCanonicalMode('empty');
    await page.goto(`${baseUrl}/admin/tasks`, { waitUntil: 'load', timeout: 60_000 });
    await page.locator('[data-testid="tasks-empty-workspace"]').waitFor({ timeout: 20_000 });
    await waitKpi(page, 'tasks-kpi-total', 0, 'empty workspace');
    assert.equal(await page.locator('[data-testid="tasks-load-error"]').count(), 0, 'empty workspace is not an error');
    await setCanonicalMode('ok');
    console.log(`PASS [${mode}] [tasks] empty workspace shows truthful empty state`);
    await context.close();
  }

  // Actual Next.js task UI/API workflow: authorization, uncertain-response replay,
  // assignment lifecycle, relationships/reference editing, score projection, and audit.
  {
    const deniedContext = await roleContext('head', { viewport: { width: 1280, height: 800 }, locale: 'en', theme: 'light' });
    await deniedContext.page.goto(`${baseUrl}/member/tasks/${CANON_WORK[0].id}`, { waitUntil: 'load', timeout: 60_000 });
    await deniedContext.page.locator('[data-testid="task-detail"]').waitFor({ timeout: 20_000 });
    const denied = await deniedContext.page.evaluate(async ({ taskId }) => {
      const response = await fetch('/api/work/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '00000000-0000-4000-8000-000000000601' },
        body: JSON.stringify({ workspace: { kind: 'member' }, payload: { action: 'start', assignmentId: taskId, expectedVersion: 2 } }),
      });
      return response.status;
    }, { taskId: CANON_WORK[0].id });
    assert.equal(denied, 403, 'collaborator cannot invoke member start action through the Next API');
    assertClean(deniedContext.errors, 'task-action-authorization');
    await deniedContext.context.close();

    const reset = await fetch(`http://127.0.0.1:${mockPort}/__mock/task-reset`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ failAfterCommitAction: 'start' }),
    });
    assert.equal(reset.status, 200, 'task action fixture resets before workflow test');

    const memberContext = await roleContext('member', { viewport: { width: 1280, height: 800 }, locale: 'en', theme: 'light' });
    const memberPage = memberContext.page;
    await memberPage.goto(`${baseUrl}/member/tasks/${CANON_WORK[0].id}`, { waitUntil: 'load', timeout: 60_000 });
    await memberPage.locator('[data-testid="task-detail"]').waitFor({ timeout: 20_000 });
    assert.equal(await memberPage.locator('[data-testid="task-reference"] a').getAttribute('href'), TASK_BASE.reference.value, 'authorized assignee sees the saved external reference');
    await memberPage.getByRole('button', { name: 'Start task' }).click();
    await memberPage.getByRole('status').filter({ hasText: /Request could not be completed|Action failed/ }).waitFor({ timeout: 20_000 });
    const failedAttempt = await fetch(`http://127.0.0.1:${mockPort}/__mock/task-state`).then((response) => response.json());
    assert.equal(failedAttempt.mutationCount, 1, 'the simulated lost response occurs after exactly one committed transition');
    const retryResponsePromise = memberPage.waitForResponse((response) => response.url().endsWith('/api/work/tasks') && response.request().method() === 'POST');
    await memberPage.getByRole('button', { name: 'Start task' }).click();
    const retryResponse = await retryResponsePromise;
    const retryBody = await retryResponse.json().catch(() => ({}));
    assert.equal(retryResponse.status(), 200, `idempotent start retry response: ${JSON.stringify(retryBody)}`);
    await memberPage.getByRole('heading', { name: 'Submit for review' }).waitFor({ timeout: 20_000 });
    const replayedStart = await fetch(`http://127.0.0.1:${mockPort}/__mock/task-state`).then((response) => response.json());
    const startCalls = replayedStart.actionCalls.filter((call) => call.action === 'start');
    assert.equal(startCalls.length, 2, 'retry reaches the same action endpoint twice');
    assert.equal(startCalls[0].requestId, startCalls[1].requestId, 'uncertain retry reuses the same idempotency key');
    assert.equal(replayedStart.mutationCount, 1, 'idempotent replay does not duplicate the start event or state transition');
    assert.equal(replayedStart.task.state, 'in_progress', 'start action advances the canonical assignment state');

    await memberPage.getByLabel('Submission note').fill('Implementation and responsive checks are complete.');
    await memberPage.getByLabel('Submission link (GitHub / Figma / URL)').fill('https://github.com/TheSeifDev/dashboard-phantoms/pull/106');
    const submissionResponsePromise = memberPage.waitForResponse((response) => response.url().endsWith('/api/work/tasks') && response.request().method() === 'POST');
    await memberPage.getByRole('button', { name: 'Submit for review' }).click();
    const submissionResponse = await submissionResponsePromise;
    assert.equal(submissionResponse.status(), 200, 'submission command succeeds');
    await memberPage.getByText('Under review', { exact: true }).first().waitFor({ timeout: 20_000 });
    await memberPage.getByText('Implementation and responsive checks are complete.', { exact: true }).waitFor({ timeout: 20_000 });
    await memberContext.context.close();

    const adminContext = await roleContext('admin', { viewport: { width: 1280, height: 800 }, locale: 'en', theme: 'light' });
    const adminPage = adminContext.page;
    await adminPage.goto(`${baseUrl}/admin/tasks/${CANON_WORK[0].id}`, { waitUntil: 'load', timeout: 60_000 });
    await adminPage.locator('[data-testid="task-detail"]').waitFor({ timeout: 20_000 });
    await adminPage.getByRole('heading', { name: 'Review & Scoring Controls' }).waitFor({ timeout: 20_000 });
    assert.equal(await adminPage.locator('[data-testid="task-review-queue-item"]').count(), 1, 'submitted assignment enters the review queue automatically');
    assert.match(await adminPage.locator('[data-testid="task-review-queue-item"]').innerText(), /Mona Member/, 'review queue identifies the submitter');
    assert.match(await adminPage.locator('[data-testid="task-submission-entry"]').innerText(), /Mona Member/, 'submission history identifies the submitter');
    await adminPage.getByRole('button', { name: 'Approve' }).click();
    await adminPage.getByLabel('Approval note (optional)').fill('Approved after verifying the deliverable.');
    const reviewResponsePromise = adminPage.waitForResponse((response) => response.url().endsWith('/api/work/tasks') && response.request().method() === 'POST');
    await adminPage.getByRole('button', { name: 'Confirm approval' }).click();
    const reviewResponse = await reviewResponsePromise;
    assert.equal(reviewResponse.status(), 200, 'approval command succeeds');
    await adminPage.getByText('+24 score impact', { exact: true }).waitFor({ timeout: 20_000 });
    await adminPage.getByRole('heading', { name: 'Task timeline (Africa/Cairo)' }).waitFor({ timeout: 20_000 });
    await adminPage.getByText('Task approved', { exact: true }).waitFor({ timeout: 20_000 });
    await adminPage.getByRole('heading', { name: 'Score, Bonus & Minus Ledger' }).waitFor({ timeout: 20_000 });
    await adminPage.getByText('+24 pts', { exact: true }).waitFor({ timeout: 20_000 });

    await adminPage.getByRole('button', { name: 'Edit task' }).click();
    const editForm = adminPage.locator('[data-testid="task-edit-form"]');
    await editForm.waitFor({ timeout: 10_000 });
    const targetProbe = await adminPage.evaluate(async (teamId) => {
      const response = await fetch(`/api/work/task-targets?kind=admin&team=${encodeURIComponent(teamId)}`);
      return { status: response.status, body: await response.text() };
    }, TEAM_UUID);
    assert.equal(targetProbe.status, 200, 'task editor target options load through the Next API');
    const targetOptions = JSON.parse(targetProbe.body);
    assert.ok(targetOptions.members.some((member) => member.id === 2 && member.name === 'Head Two'), 'team assignee/collaborator targets are available');
    assert.ok(targetOptions.reviewers.some((reviewer) => reviewer.id === 'u-head'), 'authorized reviewer targets are available');
    await editForm.getByLabel('Title').fill('Design login page — audited e2e');
    await editForm.getByLabel('Reference type').selectOption('github');
    await editForm.getByLabel('Reference URL or text').fill('https://github.com/TheSeifDev/dashboard-phantoms');
    await editForm.getByLabel('Reference label').fill('PHANTOMS repository');
    const collaboratorGroup = editForm.locator('fieldset').filter({ hasText: 'Collaborators' });
    const headTwoCheckbox = collaboratorGroup.locator('label').filter({ hasText: 'Head Two' }).locator('input[type="checkbox"]');
    await headTwoCheckbox.waitFor({ state: 'visible', timeout: 15_000 });
    const collaboratorLabels = await collaboratorGroup.locator('label').allInnerTexts();
    assert.equal(await headTwoCheckbox.count(), 1, `collaborator picker includes Head Two; options=${JSON.stringify(collaboratorLabels)}`);
    await headTwoCheckbox.uncheck();
    await editForm.getByRole('button', { name: 'Save changes' }).click();
    await adminPage.getByRole('heading', { name: 'Design login page — audited e2e' }).waitFor({ timeout: 20_000 });
    assert.equal(await adminPage.locator('[data-testid="task-reference"] a').getAttribute('href'), 'https://github.com/TheSeifDev/dashboard-phantoms', 'edited reference link is rendered safely');
    await adminPage.locator('[data-testid="task-reference"]').getByText('PHANTOMS repository', { exact: true }).waitFor({ timeout: 20_000 });
    await adminPage.getByRole('heading', { name: 'Edit audit' }).waitFor({ timeout: 20_000 });
    await adminPage.getByText('Version 2', { exact: true }).waitFor({ timeout: 20_000 });
    const collaboratorRow = adminPage.locator('[data-testid="task-collaborators"]');
    const collaboratorText = await collaboratorRow.innerText();
    assert.match(collaboratorText, /Monitor Three/, 'saved collaborator relationship is shown after refresh');
    assert.doesNotMatch(collaboratorText, /Head Two/, 'removed collaborator relationship is not retained');
    const finalTaskState = await fetch(`http://127.0.0.1:${mockPort}/__mock/task-state`).then((response) => response.json());
    assert.equal(finalTaskState.task.state, 'approved', 'review lifecycle ends in approved state');
    assert.equal(finalTaskState.mutationCount, 4, 'one start, one submit, one review, and one edit transition are committed');
    assert.equal(finalTaskState.reviews.length, 1, 'review history is retained exactly once');
    assert.equal(finalTaskState.scoreEvents.length, 1, 'approval creates one canonical score event');
    assert.equal(finalTaskState.edits.length, 1, 'metadata edit creates one audit history entry');
    assert.equal(finalTaskState.task.reference.value, 'https://github.com/TheSeifDev/dashboard-phantoms', 'reference edit persists in the canonical task fixture');
    assert.deepEqual(finalTaskState.task.collaborators.map((person) => person.member_id), [3], 'relationship edit persists the intended collaborator set');
    assertClean(adminContext.errors, 'task-lifecycle-edit-score-audit');
    console.log(`PASS [${mode}] [tasks] Next.js authorization, duplicate-safe retry, lifecycle, reference/relationship edit, scoring, and audit history`);
    await adminContext.context.close();
  }

  // 4) Strictly assert zero PostgREST schema/RPC violations occurred during the entire run!
  assert.deepEqual(
    schemaViolations,
    [],
    `PostgREST schema/RPC contract violations detected: ${schemaViolations.join(' | ')}`,
  );

  console.log(`ALL HYDRATION, RSC, SCHEMA & MULTI-ROLE REGRESSION CHECKS PASSED (${mode} mode)`);
} catch (err) {
  if (serverStderr.length > 0) {
    console.error('--- SERVER STDERR ---\n' + serverStderr.join(''));
  }
  throw err;
} finally {
  if (browser) await browser.close();
  nextProc.kill('SIGTERM');
  mockSupa.closeAllConnections?.();
  mockSupa.close();
}
process.exit(0);
    assert.equal(await page.locator('.ph-nav-section-toggle[aria-expanded="true"]').count(), 0, 'no navigation group remains open on an ungrouped route');

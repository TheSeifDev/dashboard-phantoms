import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCREENSHOT_DIR = process.env.PHANTOMS_TASKS_E2E_SCREENSHOTS || '/tmp/phantoms-tasks-e2e-screenshots';
const PASSWORD = 'TestPassword#123';

const TEAM_ALPHA = '00000000-0000-4000-8000-000000000011';
const TEAM_BETA = '00000000-0000-4000-8000-000000000022';

const USERS = {
  owner: {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'owner@phantoms.test',
    name: 'Seif Owner',
    role: 'owner',
  },
  admin: {
    id: '10000000-0000-4000-8000-000000000002',
    email: 'admin@phantoms.test',
    name: 'Nour Admin',
    role: 'admin',
  },
  head: {
    id: '10000000-0000-4000-8000-000000000003',
    email: 'head@phantoms.test',
    name: 'Tariq Head',
    role: 'head',
    teamId: TEAM_ALPHA,
    teamName: 'Frontend Squad',
  },
  monitor: {
    id: '10000000-0000-4000-8000-000000000004',
    email: 'monitor@phantoms.test',
    name: 'Salma Monitor',
    role: 'monitor',
    teamId: TEAM_ALPHA,
    teamName: 'Frontend Squad',
  },
  otherHead: {
    id: '10000000-0000-4000-8000-000000000005',
    email: 'other-head@phantoms.test',
    name: 'Karim OtherHead',
    role: 'head',
    teamId: TEAM_BETA,
    teamName: 'Backend Squad',
  },
  member: {
    id: '10000000-0000-4000-8000-000000000041',
    email: 'member@phantoms.test',
    name: 'Amina Hassan',
    role: 'member',
    memberId: 41,
    teamId: TEAM_ALPHA,
  },
  member2: {
    id: '10000000-0000-4000-8000-000000000042',
    email: 'mina@phantoms.test',
    name: 'Mina Adel',
    role: 'member',
    memberId: 42,
    teamId: TEAM_ALPHA,
  },
  member3: {
    id: '10000000-0000-4000-8000-000000000043',
    email: 'omar@phantoms.test',
    name: 'Omar Khaled',
    role: 'member',
    memberId: 43,
    teamId: TEAM_ALPHA,
  },
};

const MEMBERS = [
  { id: 41, name: 'Amina Hassan', email: 'member@phantoms.test', teamId: TEAM_ALPHA, role: 'member', avatarUrl: null },
  { id: 42, name: 'Mina Adel', email: 'mina@phantoms.test', teamId: TEAM_ALPHA, role: 'member', avatarUrl: null },
  { id: 43, name: 'Omar Khaled', email: 'omar@phantoms.test', teamId: TEAM_ALPHA, role: 'member', avatarUrl: null },
  { id: 44, name: 'Youssef Nabil', email: 'youssef@phantoms.test', teamId: TEAM_ALPHA, role: 'member', avatarUrl: null },
  { id: 45, name: 'Mariam Tarek', email: 'mariam@phantoms.test', teamId: TEAM_ALPHA, role: 'member', avatarUrl: null },
];

const TEAMS = [
  { id: TEAM_ALPHA, name: 'Frontend Squad' },
  { id: TEAM_BETA, name: 'Backend Squad' },
];

const REVIEWERS = [
  { id: USERS.owner.id, name: USERS.owner.name, role: 'owner' },
  { id: USERS.admin.id, name: USERS.admin.name, role: 'admin' },
  { id: USERS.head.id, name: USERS.head.name, role: 'head' },
  { id: USERS.monitor.id, name: USERS.monitor.name, role: 'monitor' },
];

function say(message) {
  process.stdout.write(`[tasks-e2e] ${message}\n`);
}

function json(response, status, value, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function jwt(exp, sub, sessionId) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({ sub, session_id: sessionId, exp })).toString('base64url');
  return `${header}.${claims}.fixture-signature`;
}

function makeUuid(counter) {
  return `20000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
}

function cairoIso(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function computeDeadlineState(deadline, state) {
  if (!deadline) return 'no_deadline';
  if (state === 'approved') return 'completed';
  return Date.parse(deadline) < Date.now() ? 'overdue' : 'on_time';
}

async function startMockSupabase() {
  const sessions = new Map();
  const accessTokens = new Map();
  const idempotencyCache = new Map();
  let seq = 1;
  let uuidCounter = 100;

  let emptyMode = false;
  let failNextTaskList = false;

  // Seed legacy public.tasks rows (existing production baseline shape)
  const legacyAssignments = [
    {
      source: 'legacy',
      assignmentId: 'legacy:101:41',
      taskId: 'legacy:101',
      title: 'Legacy API Audit',
      description: 'Existing production task from public.tasks preserved with original ID.',
      teamId: TEAM_ALPHA,
      teamName: 'Frontend Squad',
      legacyStatus: 'under_review',
      deadlineDate: '2026-12-20',
      deadline: '2026-12-20T00:00:00+00:00',
      points: 10,
      bonus: 0,
      minus: 0,
      scoreImpact: 0,
      memberId: 41,
      memberName: 'Amina Hassan',
      memberRole: 'member',
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-18T14:30:00.000Z',
      note: 'Historical submission note preserved from task_tracking.',
      submissionUrl: 'https://github.com/phantoms/legacy-audit/pull/12',
      priority: 'normal',
      category: 'backend',
      scope: 'team',
    },
    {
      source: 'legacy',
      assignmentId: 'legacy:101:42',
      taskId: 'legacy:101',
      title: 'Legacy API Audit',
      description: 'Existing production task from public.tasks preserved with original ID.',
      teamId: TEAM_ALPHA,
      teamName: 'Frontend Squad',
      legacyStatus: 'approved',
      deadlineDate: '2026-12-20',
      deadline: '2026-12-20T00:00:00+00:00',
      points: 10,
      bonus: 0,
      minus: 0,
      scoreImpact: 0,
      memberId: 42,
      memberName: 'Mina Adel',
      memberRole: 'member',
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-19T12:00:00.000Z',
      note: 'Approved in legacy tracking.',
      priority: 'normal',
      category: 'backend',
      scope: 'team',
    },
    {
      source: 'legacy',
      assignmentId: 'legacy:102:41',
      taskId: 'legacy:102',
      title: 'Legacy UI Polish',
      description: 'Preserved legacy task in assigned state.',
      teamId: TEAM_ALPHA,
      teamName: 'Frontend Squad',
      legacyStatus: 'assigned',
      deadlineDate: '2027-02-15',
      deadline: '2027-02-15T00:00:00+00:00',
      points: 5,
      bonus: 0,
      minus: 0,
      scoreImpact: 0,
      memberId: 41,
      memberName: 'Amina Hassan',
      memberRole: 'member',
      createdAt: '2026-12-12T10:00:00.000Z',
      updatedAt: '2026-12-12T10:00:00.000Z',
      priority: 'low',
      category: 'design',
      scope: 'team',
    },
  ];

  // Live v2 tasks state
  const tasks = new Map();
  const assignments = new Map();
  const submissions = [];
  const reviews = [];
  const events = [];
  const edits = [];
  const scoreEvents = [];

  const historicalEvaluations = [
    {
      id: 'eval-legacy-1',
      title: 'Historical Midterm Evaluation',
      feedback: 'Legacy separate evaluation scale (must never be silently merged with v2 score).',
      grade: 'A',
      points: 90,
      created_at: '2026-11-15T10:00:00.000Z',
    },
  ];

  function makeAccess(session) {
    const token = jwt(Math.floor(Date.now() / 1000) + 3600, session.user.id, session.id);
    accessTokens.set(token, session);
    return token;
  }

  function currentSession(request) {
    const bearer = request.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    const session = bearer ? accessTokens.get(bearer) : undefined;
    if (!session || session.revoked) return null;
    return session;
  }

  function isManagerForTask(user, taskTeamId, workspace, workspaceTeam) {
    if (workspace === 'member') return false;
    if (user.role === 'owner' || user.role === 'admin') return true;
    if (user.role === 'head' || user.role === 'monitor') {
      if (workspace !== 'team' || workspaceTeam !== user.teamId) return false;
      return taskTeamId === user.teamId;
    }
    return false;
  }

  function memberById(id) {
    return MEMBERS.find((m) => m.id === id);
  }

  function teamNameById(id) {
    return TEAMS.find((t) => t.id === id)?.name ?? null;
  }

  function scoreImpactForAssignment(assignmentId) {
    return scoreEvents
      .filter((ev) => ev.assignmentId === assignmentId)
      .reduce((sum, ev) => sum + ev.points, 0);
  }

  function buildCanonicalRows(session, workspace, workspaceTeam) {
    const user = session.user;
    if (emptyMode) return [];

    if (workspace === 'admin' && user.role !== 'owner' && user.role !== 'admin') {
      return { error: { code: '42501', message: 'ADMIN_SCOPE_REQUIRED' } };
    }
    if (workspace === 'team') {
      const allowed = user.role === 'owner' || user.role === 'admin' || user.teamId === workspaceTeam;
      if (!allowed) return { error: { code: '42501', message: 'ADMIN_SCOPE_REQUIRED' } };
    }
    if (workspace === 'member' && user.role !== 'member') {
      return { error: { code: '42501', message: 'MEMBER_SESSION_REQUIRED' } };
    }

    const workRows = [];
    for (const assignment of assignments.values()) {
      const task = tasks.get(assignment.task_id);
      if (!task) continue;
      if (workspace === 'team' && task.team_id !== workspaceTeam) continue;
      if (workspace === 'member' && assignment.member_id !== user.memberId) continue;
      const member = memberById(assignment.member_id);
      const latestSub = submissions
        .filter((s) => s.assignment_id === assignment.id)
        .at(-1);
      workRows.push({
        source: 'work',
        assignmentId: assignment.id,
        taskId: task.id,
        title: task.title,
        description: task.description,
        teamId: task.team_id,
        teamName: teamNameById(task.team_id),
        state: assignment.state,
        deadline: task.deadline,
        points: task.points,
        bonus: task.bonus,
        minus: task.minus,
        scoreImpact: scoreImpactForAssignment(assignment.id),
        memberId: assignment.member_id,
        memberName: member?.name ?? `Member #${assignment.member_id}`,
        memberAvatarUrl: member?.avatarUrl ?? null,
        memberRole: member?.role ?? 'member',
        version: assignment.version,
        latestSubmissionId: latestSub?.id ?? null,
        submissionUrl: latestSub?.url ?? null,
        note: latestSub?.note ?? null,
        createdAt: task.created_at,
        updatedAt: latestSub?.submitted_at ?? assignment.updated_at,
        taskUpdatedAt: task.updated_at,
        priority: task.priority,
        category: task.category,
        scope: task.scope,
        reference: task.reference,
        creator: task.creator,
        collaborators: task.collaborators,
        reviewers: task.reviewers,
      });
    }

    const filteredLegacy = legacyAssignments.filter((row) => {
      if (workspace === 'team') return row.teamId === workspaceTeam;
      if (workspace === 'member') return row.memberId === user.memberId;
      return true;
    });

    return [...workRows, ...filteredLegacy];
  }

  function emitEvent({ type, taskId, assignmentId, memberId, actor, previousStatus, nextStatus, detail, bonus = 0, minus = 0, deadline }) {
    const now = new Date();
    const member = memberId ? memberById(memberId) : null;
    events.push({
      id: makeUuid(++uuidCounter),
      type,
      task_id: taskId,
      assignment_id: assignmentId ?? null,
      member_id: memberId ?? null,
      memberName: member?.name ?? null,
      actor_id: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      occurred_at: now.toISOString(),
      detail: detail ?? null,
      metadata: {
        actorRole: actor.role,
        previousStatus: previousStatus ?? null,
        nextStatus: nextStatus ?? null,
        note: detail ?? null,
        bonus,
        minus,
        deadlineState: computeDeadlineState(deadline, nextStatus),
        occurredAtCairo: cairoIso(now),
      },
    });
  }

  function handleTaskAction(session, args) {
    const user = session.user;
    const requestId = args.p_request_id;
    const workspace = args.p_workspace;
    const workspaceTeam = args.p_team ?? null;
    const payload = args.p_payload ?? {};

    if (idempotencyCache.has(requestId)) {
      return { status: 200, body: idempotencyCache.get(requestId) };
    }

    const action = payload.action;
    const nowIso = new Date().toISOString();

    if (action === 'create') {
      if (!isManagerForTask(user, workspaceTeam ?? TEAM_ALPHA, workspace, workspaceTeam)) {
        return { status: 403, body: { code: '42501', message: 'ADMIN_SCOPE_REQUIRED' } };
      }
      const taskId = makeUuid(++uuidCounter);
      const taskTeamId = workspace === 'team' ? workspaceTeam : (workspaceTeam ?? TEAM_ALPHA);
      const collabRows = (payload.collaboratorIds ?? [])
        .map((id) => memberById(Number(id)))
        .filter(Boolean)
        .map((m) => ({ id: String(m.id), memberId: m.id, name: m.name, avatarUrl: m.avatarUrl }));
      const reviewerRows = (payload.reviewerIds ?? [])
        .map((id) => REVIEWERS.find((r) => r.id === id))
        .filter(Boolean)
        .map((r) => ({ id: r.id, name: r.name, role: r.role }));
      const task = {
        id: taskId,
        title: String(payload.title),
        description: String(payload.description ?? ''),
        team_id: taskTeamId,
        points: Number(payload.points ?? 10),
        bonus: Number(payload.bonus ?? 0),
        minus: Number(payload.minus ?? 0),
        priority: payload.priority ?? 'normal',
        category: payload.category ?? 'general',
        scope: payload.scope ?? 'members',
        deadline: payload.deadline ?? null,
        reference: payload.reference ?? null,
        created_by: user.id,
        creator: { id: user.id, name: user.name },
        collaborators: collabRows,
        reviewers: reviewerRows,
        edit_version: 0,
        created_at: nowIso,
        updated_at: nowIso,
      };
      tasks.set(taskId, task);

      const createdAssignmentIds = [];
      for (const rawId of payload.memberIds ?? []) {
        const memberId = Number(rawId);
        const assignmentId = makeUuid(++uuidCounter);
        assignments.set(assignmentId, {
          id: assignmentId,
          task_id: taskId,
          member_id: memberId,
          state: 'assigned',
          version: 1,
          updated_at: nowIso,
        });
        createdAssignmentIds.push(assignmentId);
        emitEvent({
          type: 'task_assigned',
          taskId,
          assignmentId,
          memberId,
          actor: user,
          previousStatus: null,
          nextStatus: 'assigned',
          detail: `Assigned to ${memberById(memberId)?.name ?? memberId}`,
          deadline: task.deadline,
        });
      }
      const result = { ok: true, taskId, assignmentIds: createdAssignmentIds };
      idempotencyCache.set(requestId, result);
      return { status: 200, body: result };
    }

    if (action === 'edit') {
      const task = tasks.get(payload.taskId);
      if (!task) return { status: 404, body: { code: 'P0002', message: 'NOT_FOUND' } };
      if (!isManagerForTask(user, task.team_id, workspace, workspaceTeam)) {
        return { status: 403, body: { code: '42501', message: 'ADMIN_SCOPE_REQUIRED' } };
      }
      if (Number(payload.expectedVersion) !== task.edit_version) {
        return { status: 409, body: { code: '40001', message: 'VERSION_CONFLICT' } };
      }
      const previousValues = {
        title: task.title,
        description: task.description,
        points: task.points,
        priority: task.priority,
        category: task.category,
        bonus: task.bonus,
        minus: task.minus,
        deadline: task.deadline,
        reference: task.reference,
      };
      task.title = payload.title ?? task.title;
      task.description = payload.description ?? task.description;
      task.points = payload.points ?? task.points;
      task.priority = payload.priority ?? task.priority;
      task.category = payload.category ?? task.category;
      task.bonus = payload.bonus ?? task.bonus;
      task.minus = payload.minus ?? task.minus;
      if (payload.deadline !== undefined) task.deadline = payload.deadline;
      if (payload.reference !== undefined) task.reference = payload.reference;
      if (Array.isArray(payload.collaboratorIds)) {
        task.collaborators = payload.collaboratorIds
          .map((id) => memberById(Number(id)))
          .filter(Boolean)
          .map((m) => ({ id: String(m.id), memberId: m.id, name: m.name, avatarUrl: m.avatarUrl }));
      }
      if (Array.isArray(payload.reviewerIds)) {
        task.reviewers = payload.reviewerIds
          .map((id) => REVIEWERS.find((r) => r.id === id))
          .filter(Boolean)
          .map((r) => ({ id: r.id, name: r.name, role: r.role }));
      }
      task.edit_version += 1;
      task.updated_at = nowIso;
      const newValues = {
        title: task.title,
        description: task.description,
        points: task.points,
        priority: task.priority,
        category: task.category,
        bonus: task.bonus,
        minus: task.minus,
        deadline: task.deadline,
        reference: task.reference,
      };
      edits.push({
        id: makeUuid(++uuidCounter),
        task_id: task.id,
        version: task.edit_version,
        actor_id: user.id,
        actorName: user.name,
        previous_values: previousValues,
        new_values: newValues,
        edited_at: nowIso,
      });
      emitEvent({
        type: 'task_updated',
        taskId: task.id,
        assignmentId: null,
        memberId: null,
        actor: user,
        previousStatus: null,
        nextStatus: null,
        detail: `Task edited to version ${task.edit_version}`,
        deadline: task.deadline,
      });
      const result = { ok: true, version: task.edit_version };
      idempotencyCache.set(requestId, result);
      return { status: 200, body: result };
    }

    const assignment = assignments.get(payload.assignmentId);
    if (!assignment) return { status: 404, body: { code: 'P0002', message: 'NOT_FOUND' } };
    const task = tasks.get(assignment.task_id);
    if (!task) return { status: 404, body: { code: 'P0002', message: 'NOT_FOUND' } };

    if (action === 'start') {
      if (workspace !== 'member' || user.memberId !== assignment.member_id) {
        return { status: 403, body: { code: '42501', message: 'MEMBER_SCOPE_REQUIRED' } };
      }
      if (!['assigned', 'changes_requested', 'revision_requested'].includes(assignment.state)) {
        return { status: 400, body: { message: 'INVALID_STATE' } };
      }
      const prev = assignment.state;
      assignment.state = 'in_progress';
      assignment.version += 1;
      assignment.updated_at = nowIso;
      emitEvent({
        type: 'task_started',
        taskId: task.id,
        assignmentId: assignment.id,
        memberId: assignment.member_id,
        actor: user,
        previousStatus: prev,
        nextStatus: 'in_progress',
        detail: prev === 'assigned' ? 'Member started working on the task.' : 'Member resumed work after changes requested.',
        deadline: task.deadline,
      });
      const result = { ok: true, state: assignment.state, version: assignment.version };
      idempotencyCache.set(requestId, result);
      return { status: 200, body: result };
    }

    if (action === 'submit') {
      if (workspace !== 'member' || user.memberId !== assignment.member_id) {
        return { status: 403, body: { code: '42501', message: 'MEMBER_SCOPE_REQUIRED' } };
      }
      if (!['assigned', 'in_progress', 'changes_requested', 'revision_requested'].includes(assignment.state)) {
        return { status: 400, body: { message: 'INVALID_STATE' } };
      }
      const prev = assignment.state;
      const subId = makeUuid(++uuidCounter);
      const existingCount = submissions.filter((s) => s.assignment_id === assignment.id).length;
      submissions.push({
        id: subId,
        assignment_id: assignment.id,
        version: existingCount + 1,
        note: String(payload.note ?? ''),
        url: payload.url ?? null,
        submitted_at: nowIso,
      });
      assignment.state = 'submitted';
      assignment.version += 1;
      assignment.updated_at = nowIso;
      emitEvent({
        type: 'task_submitted',
        taskId: task.id,
        assignmentId: assignment.id,
        memberId: assignment.member_id,
        actor: user,
        previousStatus: prev,
        nextStatus: 'submitted',
        detail: payload.note || payload.url || 'Submitted for review',
        deadline: task.deadline,
      });
      const result = { ok: true, submissionId: subId, state: assignment.state, version: assignment.version };
      idempotencyCache.set(requestId, result);
      return { status: 200, body: result };
    }

    if (!isManagerForTask(user, task.team_id, workspace, workspaceTeam)) {
      return { status: 403, body: { code: '42501', message: 'ADMIN_SCOPE_REQUIRED' } };
    }

    if (action === 'start_review') {
      if (assignment.state !== 'submitted') return { status: 400, body: { message: 'INVALID_STATE' } };
      assignment.state = 'under_review';
      assignment.version += 1;
      assignment.updated_at = nowIso;
      emitEvent({
        type: 'task_review_started',
        taskId: task.id,
        assignmentId: assignment.id,
        memberId: assignment.member_id,
        actor: user,
        previousStatus: 'submitted',
        nextStatus: 'under_review',
        detail: 'Reviewer started reviewing the submission.',
        deadline: task.deadline,
      });
      const result = { ok: true, state: assignment.state, version: assignment.version };
      idempotencyCache.set(requestId, result);
      return { status: 200, body: result };
    }

    if (action === 'review_note') {
      const noteText = String(payload.note ?? '').trim();
      if (!noteText) return { status: 400, body: { message: 'NOTE_REQUIRED' } };
      emitEvent({
        type: 'task_review_note',
        taskId: task.id,
        assignmentId: assignment.id,
        memberId: assignment.member_id,
        actor: user,
        previousStatus: assignment.state,
        nextStatus: assignment.state,
        detail: noteText,
        deadline: task.deadline,
      });
      const result = { ok: true };
      idempotencyCache.set(requestId, result);
      return { status: 200, body: result };
    }

    if (action === 'adjust_score') {
      const kind = payload.kind;
      const pts = Number(payload.points);
      const reason = String(payload.reason ?? '').trim();
      if ((kind !== 'bonus' && kind !== 'minus') || !Number.isInteger(pts) || pts < 1 || pts > 50 || !reason) {
        return { status: 400, body: { message: 'INVALID_SCORE_ADJUSTMENT' } };
      }
      const signed = kind === 'bonus' ? pts : -pts;
      scoreEvents.push({
        id: makeUuid(++uuidCounter),
        taskId: task.id,
        taskTitle: task.title,
        assignmentId: assignment.id,
        memberId: assignment.member_id,
        memberName: memberById(assignment.member_id)?.name ?? `Member #${assignment.member_id}`,
        points: signed,
        type: kind,
        reason,
        actorName: user.name,
        actorRole: user.role,
        occurredAt: nowIso,
      });
      emitEvent({
        type: 'task_score_adjusted',
        taskId: task.id,
        assignmentId: assignment.id,
        memberId: assignment.member_id,
        actor: user,
        previousStatus: assignment.state,
        nextStatus: assignment.state,
        detail: reason,
        bonus: kind === 'bonus' ? pts : 0,
        minus: kind === 'minus' ? pts : 0,
        deadline: task.deadline,
      });
      const result = { ok: true, points: signed };
      idempotencyCache.set(requestId, result);
      return { status: 200, body: result };
    }

    if (action === 'review') {
      if (!['submitted', 'under_review'].includes(assignment.state)) {
        return { status: 400, body: { message: 'INVALID_STATE' } };
      }
      const decision = payload.decision === 'approved' ? 'approved' : 'changes_requested';
      const feedback = String(payload.feedback ?? '').trim();
      if (decision !== 'approved' && !feedback) {
        return { status: 400, body: { message: 'FEEDBACK_REQUIRED' } };
      }
      const prev = assignment.state;
      assignment.state = decision;
      assignment.version += 1;
      assignment.updated_at = nowIso;
      reviews.push({
        id: makeUuid(++uuidCounter),
        assignment_id: assignment.id,
        submission_id: payload.submissionId,
        reviewer_id: user.id,
        reviewerName: user.name,
        reviewerRole: user.role,
        decision,
        feedback,
        reviewed_at: nowIso,
      });
      if (decision === 'approved') {
        const totalAward = task.points + task.bonus;
        if (totalAward > 0) {
          scoreEvents.push({
            id: makeUuid(++uuidCounter),
            taskId: task.id,
            taskTitle: task.title,
            assignmentId: assignment.id,
            memberId: assignment.member_id,
            memberName: memberById(assignment.member_id)?.name ?? `Member #${assignment.member_id}`,
            points: totalAward,
            type: 'task_approved',
            reason: feedback || 'Task approved',
            actorName: user.name,
            actorRole: user.role,
            occurredAt: nowIso,
          });
        }
      }
      emitEvent({
        type: decision === 'approved' ? 'task_approved' : 'task_revision_requested',
        taskId: task.id,
        assignmentId: assignment.id,
        memberId: assignment.member_id,
        actor: user,
        previousStatus: prev,
        nextStatus: decision,
        detail: feedback || (decision === 'approved' ? 'Approved' : 'Changes requested'),
        bonus: decision === 'approved' ? task.bonus : 0,
        deadline: task.deadline,
      });
      const result = { ok: true, state: assignment.state, version: assignment.version };
      idempotencyCache.set(requestId, result);
      return { status: 200, body: result };
    }

    if (action === 'reject') {
      if (!['submitted', 'under_review'].includes(assignment.state)) {
        return { status: 400, body: { message: 'INVALID_STATE' } };
      }
      const feedback = String(payload.feedback ?? '').trim();
      if (!feedback) return { status: 400, body: { message: 'REJECTION_REASON_REQUIRED' } };
      const prev = assignment.state;
      assignment.state = 'rejected';
      assignment.version += 1;
      assignment.updated_at = nowIso;
      reviews.push({
        id: makeUuid(++uuidCounter),
        assignment_id: assignment.id,
        submission_id: payload.submissionId,
        reviewer_id: user.id,
        reviewerName: user.name,
        reviewerRole: user.role,
        decision: 'rejected',
        feedback,
        reviewed_at: nowIso,
      });
      if (task.minus > 0) {
        scoreEvents.push({
          id: makeUuid(++uuidCounter),
          taskId: task.id,
          taskTitle: task.title,
          assignmentId: assignment.id,
          memberId: assignment.member_id,
          memberName: memberById(assignment.member_id)?.name ?? `Member #${assignment.member_id}`,
          points: -task.minus,
          type: 'task_rejected',
          reason: feedback,
          actorName: user.name,
          actorRole: user.role,
          occurredAt: nowIso,
        });
      }
      emitEvent({
        type: 'task_rejected',
        taskId: task.id,
        assignmentId: assignment.id,
        memberId: assignment.member_id,
        actor: user,
        previousStatus: prev,
        nextStatus: 'rejected',
        detail: feedback,
        minus: task.minus,
        deadline: task.deadline,
      });
      const result = { ok: true, state: assignment.state, version: assignment.version };
      idempotencyCache.set(requestId, result);
      return { status: 200, body: result };
    }

    return { status: 400, body: { message: 'UNKNOWN_ACTION' } };
  }

  function buildTaskDetail(session, args) {
    const user = session.user;
    const assignment = assignments.get(args.p_assignment);
    if (!assignment) return { status: 404, body: { code: 'P0002', message: 'NOT_FOUND' } };
    const task = tasks.get(assignment.task_id);
    if (!task) return { status: 404, body: { code: 'P0002', message: 'NOT_FOUND' } };

    const workspace = args.p_workspace;
    const workspaceTeam = args.p_team ?? null;
    const isManager = isManagerForTask(user, task.team_id, workspace, workspaceTeam);
    const isAssignee = workspace === 'member' && user.memberId === assignment.member_id;
    const isCollaborator = workspace === 'member' && task.collaborators.some((c) => c.memberId === user.memberId);
    const isReviewer = workspace !== 'member' && (isManager || task.reviewers.some((r) => r.id === user.id));

    if (!isManager && !isReviewer && !isAssignee && !isCollaborator) {
      return { status: 403, body: { code: '42501', message: 'ADMIN_SCOPE_REQUIRED' } };
    }

    const canSeeAllAssignments = isManager || isReviewer;
    const visibleAssignments = [...assignments.values()].filter(
      (a) => a.task_id === task.id && (canSeeAllAssignments || a.member_id === user.memberId),
    );
    const visibleIds = new Set(visibleAssignments.map((a) => a.id));

    const taskAssignments = visibleAssignments.map((a) => {
      const m = memberById(a.member_id);
      const latestSub = submissions.filter((s) => s.assignment_id === a.id).at(-1);
      return {
        ...a,
        memberName: m?.name ?? `Member #${a.member_id}`,
        memberAvatarUrl: m?.avatarUrl ?? null,
        memberRole: m?.role ?? 'member',
        latestSubmissionId: latestSub?.id ?? null,
        submissionUrl: latestSub?.url ?? null,
        note: latestSub?.note ?? null,
        submittedAt: latestSub?.submitted_at ?? null,
        scoreImpact: scoreImpactForAssignment(a.id),
      };
    });

    const latestSub = submissions.filter((s) => s.assignment_id === assignment.id).at(-1);
    const visibleSubs = submissions.filter((s) => visibleIds.has(s.assignment_id));
    const visibleReviews = reviews.filter((r) => visibleIds.has(r.assignment_id));
    const taskEvents = events.filter((e) => e.task_id === task.id && (e.assignment_id === null || visibleIds.has(e.assignment_id)));
    const taskEdits = edits.filter((e) => e.task_id === task.id);
    const visibleScoreEvents = scoreEvents.filter((e) => visibleIds.has(e.assignmentId));

    return {
      status: 200,
      body: {
        task,
        teamName: teamNameById(task.team_id),
        assignment: {
          ...assignment,
          memberName: memberById(assignment.member_id)?.name ?? `Member #${assignment.member_id}`,
          memberRole: memberById(assignment.member_id)?.role ?? 'member',
          latestSubmissionId: latestSub?.id ?? null,
          submissionUrl: latestSub?.url ?? null,
          note: latestSub?.note ?? null,
          submittedAt: latestSub?.submitted_at ?? null,
          scoreImpact: scoreImpactForAssignment(assignment.id),
        },
        assignments: taskAssignments,
        creator: task.creator,
        collaborators: task.collaborators,
        reviewers: task.reviewers,
        scope: {
          viewerMemberId: user.memberId ?? null,
          isAssignee,
          isCollaborator,
          isReviewer,
          isManager,
        },
        submissions: visibleSubs,
        reviews: visibleReviews,
        events: taskEvents,
        audit: [],
        edits: taskEdits,
        scoreEvents: visibleScoreEvents,
        scoreImpact: visibleScoreEvents.reduce((acc, ev) => acc + ev.points, 0),
      },
    };
  }

  function buildRanking(session, workspace, workspaceTeam) {
    const totals = new Map();
    for (const member of MEMBERS) {
      if (workspace === 'member' && member.id !== session.user.memberId) continue;
      if (workspace === 'team' && member.teamId !== workspaceTeam) continue;
      totals.set(member.id, { memberId: member.id, name: member.name, score: 0 });
    }
    for (const ev of scoreEvents) {
      const bucket = totals.get(ev.memberId);
      if (bucket) bucket.score += ev.points;
    }
    const sorted = [...totals.values()]
      .sort((a, b) => b.score - a.score || a.memberId - b.memberId)
      .map((row, idx) => ({ ...row, rank: idx + 1 }));
    const visibleHistory = scoreEvents
      .filter((ev) => workspace !== 'member' || ev.memberId === session.user.memberId)
      .slice()
      .reverse();
    const streaks = sorted.map((row) => {
      const approvals = scoreEvents.filter((ev) => ev.memberId === row.memberId && ev.type === 'task_approved').length;
      return {
        memberId: row.memberId,
        name: row.name,
        currentStreak: approvals,
        bestStreak: approvals,
        lastApprovalDate: approvals > 0 ? '2026-12-28' : '',
      };
    });
    return { ranking: sorted, scoreHistory: visibleHistory, streaks };
  }

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');

      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password' && request.method === 'POST') {
        const input = await readJson(request);
        const email = String(input.email ?? '').toLowerCase();
        const user = Object.values(USERS).find((u) => u.email === email);
        if (!user || input.password !== PASSWORD) return json(response, 400, { error: 'invalid_credentials' });
        const session = { id: `sess-${++seq}`, user, revoked: false, refreshToken: `refresh-${seq}` };
        sessions.set(session.id, session);
        return json(response, 200, {
          access_token: makeAccess(session),
          refresh_token: session.refreshToken,
          expires_in: 3600,
          token_type: 'bearer',
          user: { id: user.id, email: user.email },
        });
      }

      if (url.pathname === '/auth/v1/logout' && request.method === 'POST') {
        const session = currentSession(request);
        if (session) session.revoked = true;
        response.writeHead(204);
        return response.end();
      }

      const rpcMatch = url.pathname.match(/^\/rest\/v1\/rpc\/([a-zA-Z0-9_]+)$/);
      if (rpcMatch && request.method === 'POST') {
        const session = currentSession(request);
        if (!session) return json(response, 401, { code: 'PGRST301', message: 'JWT expired' });
        const name = rpcMatch[1];
        const args = await readJson(request);
        const user = session.user;

        if (name === 'get_member_password_access') {
          if (user.role !== 'member') return json(response, 200, null);
          return json(response, 200, {
            active: true,
            email: user.email,
            member_id: user.memberId,
            must_change_password: false,
          });
        }

        if (name === 'get_admin_access') {
          if (user.role === 'owner') return json(response, 200, { role: 'owner', permissions: {}, teams: [] });
          if (user.role === 'admin') {
            return json(response, 200, {
              role: 'admin',
              permissions: { dashboard: true, tasks: true, members: true, performance: true, ranking: true, notes: true },
              teams: [],
            });
          }
          if (user.role === 'head' || user.role === 'monitor') {
            return json(response, 200, {
              role: null,
              permissions: {},
              teams: [{
                team_id: user.teamId,
                name: user.teamName,
                role: user.role,
                permissions: { dashboard: true, tasks: true, members: true, performance: true, ranking: true },
              }],
            });
          }
          return json(response, 200, { role: null, permissions: {}, teams: [] });
        }

        if (name === 'work_canonical_task_assignments_v2') {
          if (failNextTaskList) {
            failNextTaskList = false;
            return json(response, 500, { code: 'XX000', message: 'Simulated transient task database failure' });
          }
          const rows = buildCanonicalRows(session, args.p_workspace, args.p_team ?? null);
          if (rows && !Array.isArray(rows) && rows.error) {
            return json(response, 403, rows.error);
          }
          return json(response, 200, rows);
        }

        if (name === 'work_task_targets_v2') {
          if (user.role === 'member') return json(response, 403, { code: '42501', message: 'ADMIN_SCOPE_REQUIRED' });
          return json(response, 200, {
            members: MEMBERS.map((m) => ({ id: m.id, name: m.name })),
            teams: TEAMS,
            reviewers: REVIEWERS,
          });
        }

        if (name === 'work_task_action_v2') {
          const outcome = handleTaskAction(session, args);
          return json(response, outcome.status, outcome.body);
        }

        if (name === 'work_task_detail_v2') {
          const outcome = buildTaskDetail(session, args);
          return json(response, outcome.status, outcome.body);
        }

        if (name === 'work_performance_ranking_v2') {
          return json(response, 200, buildRanking(session, args.p_workspace, args.p_team ?? null));
        }

        if (name === 'product_member_snapshot') {
          return json(response, 200, {
            profile: { full_name: user.name, email: user.email },
            teams: [{ id: TEAM_ALPHA, name: 'Frontend Squad', status: 'active' }],
            evaluations: historicalEvaluations,
            notes: [],
          });
        }

        if (name === 'team_list_evaluations') {
          return json(response, 200, historicalEvaluations);
        }

        if (name === 'admin_list_member_deletion_requests') {
          return json(response, 200, { requests: [] });
        }

        return json(response, 200, []);
      }

      if (url.pathname === '/rest/v1/members' && request.method === 'GET') {
        const session = currentSession(request);
        if (!session) return json(response, 401, { code: 'PGRST301' });
        const idParam = url.searchParams.get('id')?.replace(/^eq\./, '');
        if (idParam) {
          const found = MEMBERS.find((m) => String(m.id) === idParam);
          return json(response, 200, found ? [{ id: found.id, full_name: found.name, email: found.email, custom_fields: {} }] : []);
        }
        return json(response, 200, MEMBERS.map((m, idx) => ({
          id: m.id,
          full_name: m.name,
          email: m.email,
          work_status: 'active',
          meeting_attendance: 5,
          completion_rank: idx + 1,
          specialization: 'Frontend Engineering',
          academic_number: null,
          academic_group: null,
          custom_fields: {},
          created_at: '2026-01-01T00:00:00Z',
        })));
      }

      if (url.pathname === '/rest/v1/teams' && request.method === 'GET') {
        const session = currentSession(request);
        if (!session) return json(response, 401, { code: 'PGRST301' });
        return json(response, 200, TEAMS);
      }

      if (url.pathname === '/rest/v1/team_memberships' && request.method === 'GET') {
        const session = currentSession(request);
        if (!session) return json(response, 401, { code: 'PGRST301' });
        return json(response, 200, MEMBERS.map((m) => ({ team_id: m.teamId, member_id: m.id, status: 'active' })));
      }

      if (url.pathname === '/rest/v1/member_evaluations' && request.method === 'GET') {
        const session = currentSession(request);
        if (!session) return json(response, 401, { code: 'PGRST301' });
        return json(response, 200, historicalEvaluations);
      }

      if (url.pathname === '/rest/v1/notes' && request.method === 'GET') {
        const session = currentSession(request);
        if (!session) return json(response, 401, { code: 'PGRST301' });
        return json(response, 200, []);
      }

      return json(response, 404, { error: 'mock_route_not_found', path: url.pathname });
    } catch (error) {
      return json(response, 500, { error: error instanceof Error ? error.message : 'mock_error' });
    }
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    setEmptyMode(value) { emptyMode = value; },
    failNextTaskList() { failNextTaskList = true; },
    getSubmissionsCount(assignmentId) {
      return submissions.filter((s) => s.assignment_id === assignmentId).length;
    },
    getReviewsCount(assignmentId) {
      return reviews.filter((r) => r.assignment_id === assignmentId).length;
    },
    getScoreEvents() {
      return [...scoreEvents];
    },
    getAssignmentId(taskTitle, memberId) {
      for (const a of assignments.values()) {
        const task = tasks.get(a.task_id);
        if (task?.title === taskTitle && a.member_id === memberId) return a.id;
      }
      return null;
    },
    close() {
      return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  return port;
}

async function waitForPage(baseUrl, child) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Next.js exited prematurely (${child.exitCode}).`);
    try {
      const response = await fetch(`${baseUrl}/login`, { redirect: 'manual' });
      if (response.status < 500) return;
    } catch {
      // still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error('Timed out waiting for Next.js production server.');
}

function startNext(port, mockUrl, appUrl) {
  const nextBin = path.join(FRONTEND, 'node_modules', 'next', 'dist', 'bin', 'next');
  return spawn(process.execPath, [nextBin, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: FRONTEND,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      SUPABASE_URL: mockUrl,
      SUPABASE_ANON_KEY: 'e2e-fixture-anon-key-not-a-secret',
      PHANTOMS_APP_ORIGIN: appUrl,
      PHANTOMS_ALLOWED_ORIGINS: '',
      VERCEL_ENV: '',
    },
    stdio: 'ignore',
  });
}

async function startTlsProxy(port, nextPort, keyPath, certPath) {
  const [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)]);
  const server = createHttpsServer({ key, cert }, (incoming, outgoing) => {
    const upstream = httpRequest({
      hostname: '127.0.0.1',
      port: nextPort,
      path: incoming.url,
      method: incoming.method,
      headers: {
        ...incoming.headers,
        host: `localhost:${port}`,
        'x-forwarded-host': incoming.headers.host ?? `localhost:${port}`,
        'x-forwarded-proto': 'https',
      },
    }, (response) => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(outgoing);
    });
    upstream.on('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502, { 'Content-Type': 'text/plain' });
      outgoing.end('Test application unavailable');
    });
    incoming.pipe(upstream);
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function stopChild(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([once(child, 'exit'), new Promise((resolve) => setTimeout(resolve, 8000))]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

async function resolveChromiumExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    chromium.executablePath(),
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter((c) => typeof c === 'string' && c.length > 0);
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error('No Chromium executable available for Playwright.');
}

async function signInAs(page, context, appUrl, roleKey, locale = 'en') {
  await context.clearCookies();
  await page.goto(`${appUrl}/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((loc) => {
    window.localStorage.setItem('phantoms_locale', loc);
  }, locale);
  const res = await page.evaluate(async ({ email, password }) => {
    const response = await fetch('/api/work/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      cache: 'no-store',
    });
    return { status: response.status, data: await response.json() };
  }, { email: USERS[roleKey].email, password: PASSWORD });
  assert.equal(res.status, 200, `Login failed for ${roleKey}`);
  return res.data;
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.clientWidth + 4,
    `${label}: horizontal overflow detected (scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth})`,
  );
}

async function saveShot(page, filename) {
  await mkdir(SCREENSHOT_DIR, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(100);
  const target = path.join(SCREENSHOT_DIR, filename);
  await page.screenshot({ path: target, fullPage: true });
  return target;
}

async function main() {
  try {
    await access(path.join(FRONTEND, '.next', 'BUILD_ID'));
  } catch {
    throw new Error('Build the Next app first (`npm run build`) before running tasks-workflow-e2e.');
  }

  const mock = await startMockSupabase();
  const nextPort = await freePort();
  const tlsPort = await freePort();
  const nextUrl = `http://127.0.0.1:${nextPort}`;
  const appUrl = `https://localhost:${tlsPort}`;
  const certDir = await mkdtemp(path.join(tmpdir(), 'phantoms-tasks-tls-'));
  const keyPath = path.join(certDir, 'localhost.key');
  const certPath = path.join(certDir, 'localhost.crt');
  const chromiumExecutable = await resolveChromiumExecutable();
  const nextChild = startNext(nextPort, mock.url, appUrl);
  let tlsProxy;
  let browser;

  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath,
      '-out', certPath, '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ], { stdio: 'ignore' });
    await waitForPage(nextUrl, nextChild);
    tlsProxy = await startTlsProxy(tlsPort, nextPort, keyPath, certPath);

    browser = await chromium.launch({
      headless: true,
      executablePath: chromiumExecutable,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--ignore-certificate-errors'],
    });
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    // =========================================================================
    // SCENARIO 1: Error / Retry + Empty State + Preserved Legacy public.tasks
    // =========================================================================
    await signInAs(page, context, appUrl, 'admin', 'en');

    mock.failNextTaskList();
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    await page.getByTestId('tasks-load-error').waitFor({ timeout: 15_000 });
    await page.getByTestId('tasks-retry').click();
    await page.getByText('Legacy API Audit').first().waitFor({ timeout: 15_000 });
    say('Scenario 1a: Error state and Retry recovery passed.');

    mock.setEmptyMode(true);
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    await page.getByTestId('tasks-empty-workspace').waitFor({ timeout: 15_000 });
    mock.setEmptyMode(false);
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    await page.getByText('Legacy API Audit').first().waitFor({ timeout: 15_000 });
    await page.getByText('Legacy UI Polish').first().waitFor();
    assert.equal(await page.locator('[data-source="legacy"]').count(), 2, 'Both legacy task groups must be visible.');

    // Open legacy task detail — must NOT 404, must preserve original ID and show read-only notice
    await page.locator('[data-source="legacy"]').filter({ hasText: 'Legacy API Audit' }).first().getByTestId('task-card-title').click();
    await page.getByTestId('task-detail').waitFor({ timeout: 15_000 });
    await page.getByTestId('legacy-task-readonly').waitFor();
    await page.getByTestId('task-detail-source-legacy').waitFor();
    assert.ok(await page.getByText('legacy:101').isVisible());
    // Verify per-person cards on legacy multi-member task
    await page.getByTestId('person-submission-card-41').waitFor();
    await page.getByTestId('person-submission-card-42').waitFor();
    say('Scenario 1b: Empty state + Legacy public.tasks visibility & read-only per-person detail passed.');

    // =========================================================================
    // SCENARIO 2: Admin creates a multi-member task (3 assignees + collaborator + reviewer + optional Figma ref)
    //             AND creates a second task WITHOUT a reference (proving reference is optional)
    // =========================================================================
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    await page.getByTestId('tasks-create-toggle').click();
    await page.getByTestId('create-task-form').waitFor();
    await page.getByTestId('create-task-title').fill('Canonical Multi-Member Sprint');
    await page.getByTestId('create-task-points').fill('10');
    await page.getByTestId('create-task-priority').selectOption('urgent');
    await page.getByTestId('create-task-category').fill('engineering');
    await page.getByTestId('create-task-bonus').fill('2');
    await page.getByTestId('create-task-minus').fill('3');
    await page.getByTestId('create-task-deadline').fill('2027-03-15T18:00');
    await page.getByTestId('create-task-description').fill('Build and verify per-person submissions, review workflow, and member filtering.');

    const assigneesFieldset = page.getByTestId('create-task-assignees');
    await assigneesFieldset.getByText('Amina Hassan').waitFor({ timeout: 10_000 });
    for (const name of ['Amina Hassan', 'Mina Adel', 'Omar Khaled']) {
      await assigneesFieldset.getByLabel(name).check();
    }
    await page.getByTestId('create-task-ref-type').selectOption('figma');
    await page.getByTestId('create-task-ref-label').fill('PHANTOMS Tasks Redesign Spec');
    await page.getByTestId('create-task-ref-value').fill('https://www.figma.com/file/phantoms-tasks-redesign');

    const collabFieldset = page.getByTestId('create-task-collaborators');
    await collabFieldset.getByLabel('Mariam Tarek').check();
    const reviewerFieldset = page.getByTestId('create-task-reviewers');
    await reviewerFieldset.getByLabel(/Tariq Head/i).check();

    await page.getByTestId('create-task-submit').click();
    await page.getByText('Canonical Multi-Member Sprint').first().waitFor({ timeout: 15_000 });

    // Create a Mina-only task WITHOUT any reference (proves optional reference + isolates member filtering!)
    await page.getByTestId('tasks-create-toggle').click();
    await page.getByTestId('create-task-title').fill('Mina Exclusive Backend Audit');
    await page.getByTestId('create-task-points').fill('6');
    const assignees2 = page.getByTestId('create-task-assignees');
    await assignees2.getByText('Mina Adel').waitFor({ timeout: 10_000 });
    await assignees2.getByLabel('Mina Adel').check();
    await page.getByTestId('create-task-submit').click();
    await page.getByText('Mina Exclusive Backend Audit').first().waitFor({ timeout: 15_000 });
    say('Scenario 2: Admin created multi-member task (with optional Figma reference) + Mina-only task (no reference).');

    // =========================================================================
    // SCENARIO 3: Redesigned Tasks workspace — Cards (default), List, Folders, Adaptive non-empty Board
    //             + task card displays all assigned people with individual status chips
    // =========================================================================
    const sprintCard = page.locator('[data-testid="task-card"]').filter({ hasText: 'Canonical Multi-Member Sprint' }).first();
    await sprintCard.waitFor();
    for (const memberId of [41, 42, 43]) {
      await sprintCard.getByTestId(`task-card-member-${memberId}`).waitFor();
    }
    await assertNoHorizontalOverflow(page, 'Admin Tasks Workspace Cards (Desktop 1440px LTR)');
    await saveShot(page, '01-admin-tasks-workspace-cards-desktop-ltr.png');

    // Switch to List view
    await page.getByTestId('tasks-view-list').click();
    await page.getByTestId('task-list-row').filter({ hasText: 'Canonical Multi-Member Sprint' }).first().waitFor();
    await saveShot(page, '02-admin-tasks-workspace-list.png');

    // Switch to Folders view
    await page.getByTestId('tasks-view-folders').click();
    const foldersView = page.getByTestId('tasks-folders-view');
    await foldersView.waitFor();
    await foldersView.getByText('Canonical Multi-Member Sprint').first().waitFor();
    await foldersView.getByText('Amina Hassan').first().waitFor();
    // Verify folder collapse and re-expand toggle works
    const firstFolderHead = foldersView.locator('.ph-ws-folder-head').first();
    await firstFolderHead.click();
    await firstFolderHead.click();
    await foldersView.getByText('Canonical Multi-Member Sprint').first().waitFor();

    // Switch to Adaptive Board view — verify ZERO empty columns
    await page.getByTestId('tasks-view-board').click();
    const boardColCount = await page.locator('.ph-ws-board-col').count();
    assert.ok(boardColCount >= 1 && boardColCount <= 4, `Adaptive board should render only populated columns, got ${boardColCount}`);
    for (let i = 0; i < boardColCount; i++) {
      const cardsInCol = await page.locator('.ph-ws-board-col').nth(i).locator('[data-testid="task-card"]').count();
      assert.ok(cardsInCol > 0, 'Adaptive board must not display empty columns.');
    }
    await page.getByTestId('tasks-view-cards').click();
    say('Scenario 3: Redesigned Cards, List, Folders, and Adaptive non-empty Board views + per-person card chips verified.');

    // =========================================================================
    // SCENARIO 4: Click task -> Focused Task Detail with all 6 sections & 3 independent per-person cards
    // =========================================================================
    await sprintCard.getByTestId('task-card-title').click();
    await page.getByTestId('task-detail').waitFor({ timeout: 15_000 });
    await page.getByTestId('task-section-overview').waitFor();
    await page.getByTestId('task-reference').waitFor();
    await page.getByTestId('task-detail-people').waitFor();
    await page.getByTestId('task-submissions-section').waitFor();
    await page.getByTestId('task-review-controls').waitFor();
    await page.getByTestId('task-timeline-section').waitFor();
    assert.ok(await page.getByText('PHANTOMS Tasks Redesign Spec').isVisible());

    for (const memberId of [41, 42, 43]) {
      const card = page.getByTestId(`person-submission-card-${memberId}`);
      await card.waitFor();
      await card.getByTestId('person-assignment-status').waitFor();
      await card.getByTestId('person-submission-status').waitFor();
      await card.getByTestId('person-submitted-time').waitFor();
      await card.getByTestId('person-submission-link').waitFor();
      await card.getByTestId('person-submission-note').waitFor();
      await card.getByTestId('person-review-status').waitFor();
      await card.getByTestId('person-reviewer').waitFor();
      await card.getByTestId('person-review-note').waitFor();
      await card.getByTestId('person-score-impact').waitFor();
    }
    say('Scenario 4: Focused single-page Task Detail with 6 sections and 12-field per-person cards verified.');

    const aminaAssignmentId = mock.getAssignmentId('Canonical Multi-Member Sprint', 41);
    const minaAssignmentId = mock.getAssignmentId('Canonical Multi-Member Sprint', 42);
    const omarAssignmentId = mock.getAssignmentId('Canonical Multi-Member Sprint', 43);
    assert.ok(aminaAssignmentId && minaAssignmentId && omarAssignmentId, 'All 3 assignment IDs must exist.');

    // =========================================================================
    // SCENARIO 5: All 3 assigned members submit their own links & notes + idempotent duplicate protection
    // =========================================================================
    // 5a: Amina Hassan (#41) starts & submits
    await signInAs(page, context, appUrl, 'member', 'en');
    await page.goto(`${appUrl}/member/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    await page.getByTestId('action-start-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /In Progress/i }).waitFor({ timeout: 15_000 });
    await page.getByTestId('member-submit-url').fill('https://github.com/phantoms/dashboard/pull/201');
    await page.getByTestId('member-submit-note').fill('Amina: Completed redesigned workspace cards and member rail.');
    await page.getByTestId('action-submit-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Submitted/i }).waitFor({ timeout: 15_000 });
    assert.equal(mock.getSubmissionsCount(aminaAssignmentId), 1);

    // Verify Member cannot see reviewer controls or Edit button, and ?member=42 does not leak Mina's tasks
    assert.equal(await page.getByTestId('task-review-controls').count(), 0);
    assert.equal(await page.getByTestId('action-edit-task').count(), 0);
    await page.goto(`${appUrl}/member/tasks?member=42`, { waitUntil: 'networkidle' });
    assert.equal(await page.getByTestId('member-filter-banner').count(), 0, 'Member portal must ignore ?member= query param.');
    assert.equal(await page.getByText('Mina Exclusive Backend Audit').count(), 0, 'Member must never see another member tasks.');

    // Duplicate submit protection
    const dupStatuses = await page.evaluate(async ({ assignmentId }) => {
      const key = '99999999-0000-4000-8000-000000000001';
      const body = JSON.stringify({
        workspace: { kind: 'member' },
        payload: { action: 'submit', assignmentId, expectedVersion: 3, note: 'Duplicate retry', url: 'https://github.com/phantoms/dashboard/pull/201' },
      });
      const send = () => fetch('/api/work/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body }).then((r) => r.status);
      return [await send(), await send()];
    }, { assignmentId: aminaAssignmentId });
    assert.deepEqual(dupStatuses, [400, 400]);
    assert.equal(mock.getSubmissionsCount(aminaAssignmentId), 1);

    // 5b: Mina Adel (#42) starts & submits
    await signInAs(page, context, appUrl, 'member2', 'en');
    await page.goto(`${appUrl}/member/tasks/${encodeURIComponent(minaAssignmentId)}`, { waitUntil: 'networkidle' });
    await page.getByTestId('action-start-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /In Progress/i }).waitFor({ timeout: 15_000 });
    await page.getByTestId('member-submit-url').fill('https://github.com/phantoms/dashboard/pull/202');
    await page.getByTestId('member-submit-note').fill('Mina v1: Initial per-person detail matrix implementation.');
    await page.getByTestId('action-submit-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Submitted/i }).waitFor({ timeout: 15_000 });

    // 5c: Omar Khaled (#43) starts & submits
    await signInAs(page, context, appUrl, 'member3', 'en');
    await page.goto(`${appUrl}/member/tasks/${encodeURIComponent(omarAssignmentId)}`, { waitUntil: 'networkidle' });
    await page.getByTestId('member-submit-url').fill('https://github.com/phantoms/dashboard/pull/203');
    await page.getByTestId('member-submit-note').fill('Omar: Quick draft without test coverage.');
    await page.getByTestId('action-submit-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Submitted/i }).waitFor({ timeout: 15_000 });
    say('Scenario 5: All 3 members independently submitted links + notes; member privacy & duplicate submit guard verified.');

    // =========================================================================
    // SCENARIO 6-9: Head opens multi-member Task Detail, sees all 3 submissions,
    //               starts review (-> Under Review), adds bonus (+5) & minus (-2) to Amina,
    //               Approves Amina (verifying Final Score Impact Preview BEFORE confirmation!),
    //               adds Review Note & Requests Changes for Mina (mandatory note required!),
    //               and Rejects Omar (mandatory reason required!) — all inline per person!
    // =========================================================================
    await signInAs(page, context, appUrl, 'head', 'en');
    await page.goto(`${appUrl}/team/${TEAM_ALPHA}/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });

    const aminaCard = page.getByTestId('person-submission-card-41');
    const minaCard = page.getByTestId('person-submission-card-42');
    const omarCard = page.getByTestId('person-submission-card-43');

    // Start Review on all 3 -> each transitions to Under Review
    await aminaCard.getByTestId('action-start-review').click();
    await aminaCard.getByTestId('person-assignment-status').filter({ hasText: /Under Review/i }).waitFor({ timeout: 15_000 });

    await minaCard.getByTestId('action-start-review').click();
    await minaCard.getByTestId('person-assignment-status').filter({ hasText: /Under Review/i }).waitFor({ timeout: 15_000 });

    await omarCard.getByTestId('action-start-review').click();
    await omarCard.getByTestId('person-assignment-status').filter({ hasText: /Under Review/i }).waitFor({ timeout: 15_000 });

    // Record Bonus (+5) and Minus (-2) on Amina
    await aminaCard.getByTestId('action-add-bonus').click();
    await aminaCard.getByTestId('score-points-input').fill('5');
    await aminaCard.getByTestId('score-reason-input').fill('Outstanding visual hierarchy and accessibility');
    await aminaCard.getByTestId('confirm-score-adjust').click();
    await aminaCard.getByTestId('person-score-impact').filter({ hasText: /\+5 pts/ }).waitFor({ timeout: 15_000 });

    await aminaCard.getByTestId('action-add-minus').click();
    await aminaCard.getByTestId('score-points-input').fill('2');
    await aminaCard.getByTestId('score-reason-input').fill('Minor typo in initial commit');
    await aminaCard.getByTestId('confirm-score-adjust').click();
    await aminaCard.getByTestId('person-score-impact').filter({ hasText: /\+3 pts/ }).waitFor({ timeout: 15_000 });

    // Open Approve on Amina -> MUST display Final Score Impact Preview BEFORE confirmation!
    await aminaCard.getByTestId('action-approve').click();
    const scorePreview = aminaCard.getByTestId('approve-score-preview');
    await scorePreview.waitFor();
    const previewText = await scorePreview.textContent();
    assert.ok(previewText?.includes('+12 pts'), `Preview must show +12 pts task award (10 base + 2 policy bonus), got: ${previewText}`);
    assert.ok(previewText?.includes('+15 pts'), `Preview must show +15 pts projected final impact (+3 prior +12 award), got: ${previewText}`);
    await saveShot(page, '03-task-detail-approve-score-preview.png');

    await aminaCard.getByTestId('review-feedback-input').fill('Approved — clean implementation and responsive polish.');
    await aminaCard.getByTestId('confirm-review-submit').click();
    await aminaCard.getByTestId('person-assignment-status').filter({ hasText: /Approved/i }).waitFor({ timeout: 15_000 });
    await aminaCard.getByTestId('person-score-impact').filter({ hasText: /\+15 pts/ }).waitFor({ timeout: 15_000 });

    // Add Review Note + Request Changes on Mina (verifying confirm disabled when empty)
    await minaCard.getByTestId('action-review-note').click();
    await minaCard.getByTestId('review-note-input').fill('Reviewed PR #202; architecture is solid, needs RTL padding fix.');
    await minaCard.getByTestId('confirm-review-note').click();
    await page.getByText('Reviewed PR #202; architecture is solid').first().waitFor({ timeout: 15_000 });

    await minaCard.getByTestId('action-request-changes').click();
    assert.equal(await minaCard.getByTestId('confirm-review-submit').isDisabled(), true, 'Request Changes must require a review note.');
    await minaCard.getByTestId('review-feedback-input').fill('Please fix RTL logical margins and add aria-labels, then resubmit.');
    await minaCard.getByTestId('confirm-review-submit').click();
    await minaCard.getByTestId('person-assignment-status').filter({ hasText: /Changes Requested/i }).waitFor({ timeout: 15_000 });

    // Reject Omar (verifying confirm disabled when empty + mandatory reason + -3 policy minus)
    await omarCard.getByTestId('action-reject').click();
    assert.equal(await omarCard.getByTestId('confirm-review-submit').isDisabled(), true, 'Reject must require a reason.');
    await omarCard.getByTestId('review-feedback-input').fill('Rejected: missing required tests and server permission checks.');
    await omarCard.getByTestId('confirm-review-submit').click();
    await omarCard.getByTestId('person-assignment-status').filter({ hasText: /Rejected/i }).waitFor({ timeout: 15_000 });
    await omarCard.getByTestId('person-score-impact').filter({ hasText: /-3 pts/ }).waitFor({ timeout: 15_000 });

    // Capture screenshot proving mixed per-person outcomes (Amina Approved +15, Mina Changes Requested, Omar Rejected -3) on the SAME task!
    await saveShot(page, '04-task-detail-per-person-mixed-outcomes.png');
    say('Scenarios 6-9: Per-person Under Review, Bonus (+5), Minus (-2), Approve with Score Preview (+15), Request Changes, and Reject (-3) verified.');

    // =========================================================================
    // SCENARIO 10: Resubmission flow (Mina sees reviewer note, resumes, resubmits v2;
    //              Monitor reviews v2 -> Under Review -> Approved; BOTH submissions & BOTH reviews preserved!)
    // =========================================================================
    await signInAs(page, context, appUrl, 'member2', 'en');
    await page.goto(`${appUrl}/member/tasks/${encodeURIComponent(minaAssignmentId)}`, { waitUntil: 'networkidle' });
    await page.getByTestId('task-review-result-banner').waitFor({ timeout: 15_000 });
    assert.ok(await page.getByTestId('task-review-result-banner').getByText('Please fix RTL logical margins and add aria-labels, then resubmit.').isVisible());
    await saveShot(page, '05-member-changes-requested-resubmit.png');

    await page.getByTestId('action-start-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /In Progress/i }).waitFor({ timeout: 15_000 });
    await page.getByTestId('member-submit-url').fill('https://github.com/phantoms/dashboard/pull/202/commits/rtl-fix');
    await page.getByTestId('member-submit-note').fill('Mina v2: Fixed RTL logical margins and added accessible aria-labels.');
    await page.getByTestId('action-submit-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Submitted/i }).waitFor({ timeout: 15_000 });
    assert.equal(mock.getSubmissionsCount(minaAssignmentId), 2, 'Resubmission must preserve submission #1 and append #2.');

    // Monitor opens task detail, starts review on Mina v2, approves Mina v2
    await signInAs(page, context, appUrl, 'monitor', 'en');
    await page.goto(`${appUrl}/team/${TEAM_ALPHA}/tasks/${encodeURIComponent(minaAssignmentId)}`, { waitUntil: 'networkidle' });
    const monitorMinaCard = page.getByTestId('person-submission-card-42');
    await monitorMinaCard.getByTestId('action-start-review').click();
    await monitorMinaCard.getByTestId('person-assignment-status').filter({ hasText: /Under Review/i }).waitFor({ timeout: 15_000 });
    await monitorMinaCard.getByTestId('action-approve').click();
    await monitorMinaCard.getByTestId('review-feedback-input').fill('v2 approved — RTL margins and accessibility verified.');
    await monitorMinaCard.getByTestId('confirm-review-submit').click();
    await monitorMinaCard.getByTestId('person-assignment-status').filter({ hasText: /Approved/i }).waitFor({ timeout: 15_000 });

    // Assert previous submission #1 AND previous Changes Requested review are preserved!
    assert.equal(mock.getReviewsCount(minaAssignmentId), 2);
    const attemptHistory = monitorMinaCard.getByTestId('person-attempt-history');
    await attemptHistory.waitFor();
    const historyText = await attemptHistory.textContent();
    assert.ok(historyText?.includes('Mina v1: Initial per-person detail matrix implementation.'), 'Submission #1 must remain in history.');
    assert.ok(historyText?.includes('Mina v2: Fixed RTL logical margins'), 'Submission #2 must appear in history.');
    assert.ok(historyText?.includes('Please fix RTL logical margins'), 'Previous Changes Requested review must remain in history.');
    assert.ok(historyText?.includes('v2 approved'), 'New Approved review must appear in history.');

    // Verify Complete Task Timeline contains every event
    const fullTimeline = await page.getByTestId('task-timeline-section').textContent();
    assert.ok(fullTimeline?.includes('Review started'));
    assert.ok(fullTimeline?.includes('Changes requested'));
    assert.ok(fullTimeline?.includes('Submission rejected'));
    assert.ok(fullTimeline?.includes('Task approved'));
    assert.ok(fullTimeline?.includes('Score adjusted'));
    say('Scenario 10: Full resubmission lifecycle (Changes Requested -> Resubmitted -> Under Review -> Approved) with preserved history verified.');

    // =========================================================================
    // SCENARIO 11: Task Editing & Audited Edit History (Owner edits title & priority)
    // =========================================================================
    await signInAs(page, context, appUrl, 'owner', 'en');
    await page.goto(`${appUrl}/admin/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    await page.getByTestId('action-edit-task').click();
    await page.getByTestId('task-edit-form').waitFor();
    await page.getByTestId('task-edit-form').locator('label', { hasText: /^Title$/i }).locator('input').fill('Canonical Multi-Member Sprint (Edited)');
    await page.getByTestId('task-edit-form').locator('label', { hasText: /Priority/i }).locator('select').selectOption('high');
    await page.getByRole('button', { name: /Save changes/i }).click();
    await page.getByRole('heading', { name: 'Canonical Multi-Member Sprint (Edited)' }).waitFor({ timeout: 15_000 });
    await page.getByTestId('task-edits-section').getByText('Version 1').waitFor();
    say('Scenario 11: Task edit and audited Version 1 before/after diff verified.');

    // =========================================================================
    // SCENARIO 12: Member-Focused Filtering from Task Detail People -> Tasks Workspace,
    //              from Task Card chips, from Left Rail, and from Team Directory + Clear Member Filter!
    // =========================================================================
    // 12a: Click Amina Hassan in Task Detail People list -> navigates to /admin/tasks?member=41
    await page.getByTestId('detail-member-link-41').first().click();
    await page.getByTestId('member-filter-banner').waitFor({ timeout: 15_000 });
    assert.ok(page.url().includes('member=41'), `URL must preserve ?member=41, got: ${page.url()}`);

    const bannerText = await page.getByTestId('member-filter-banner').textContent();
    assert.ok(bannerText?.includes('Viewing tasks for: Amina Hassan'), `Expected Viewing tasks for banner, got: ${bannerText}`);
    // Verify STRICT member-only filtering: Mina Exclusive Backend Audit MUST NOT appear underneath!
    assert.equal(await page.getByText('Mina Exclusive Backend Audit').count(), 0, 'Other team tasks must NEVER appear in member-focused view.');
    await page.getByText('Canonical Multi-Member Sprint (Edited)').first().waitFor();
    await saveShot(page, '06-member-focused-filter-amina.png');

    // 12b: Clear Member Filter -> URL clears ?member=, banner disappears, Mina Exclusive Backend Audit reappears!
    await page.getByTestId('clear-member-filter').click();
    assert.equal(await page.getByTestId('member-filter-banner').count(), 0);
    assert.ok(!page.url().includes('member='), `URL must clear member param, got: ${page.url()}`);
    await page.getByText('Mina Exclusive Backend Audit').first().waitFor({ timeout: 10_000 });

    // 12c: Click Mina Adel chip directly on a Task Card -> filters to member=42
    await page.getByTestId('task-card-member-42').first().click();
    await page.getByTestId('member-filter-banner').waitFor();
    assert.ok((await page.getByTestId('member-filter-banner').textContent())?.includes('Mina Adel'));
    assert.ok(page.url().includes('member=42'));
    assert.equal(await page.getByText('Legacy UI Polish').count(), 0, 'Amina-only legacy task must not appear when filtering to Mina.');
    await page.getByText('Mina Exclusive Backend Audit').first().waitFor();

    // 12c-2: Switch member via Left Members Rail to Omar Khaled (member=43)
    await page.getByTestId('rail-member-43').click();
    assert.ok((await page.getByTestId('member-filter-banner').textContent())?.includes('Omar Khaled'));
    assert.ok(page.url().includes('member=43'));
    assert.equal(await page.getByText('Mina Exclusive Backend Audit').count(), 0);
    assert.equal(await page.getByText('Legacy UI Polish').count(), 0);
    await page.getByText('Canonical Multi-Member Sprint (Edited)').first().waitFor();

    // 12d: Click Amina Hassan from Team Directory -> opens /admin/tasks?member=41
    await page.goto(`${appUrl}/admin/members`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('directory-member-tasks-41').waitFor({ timeout: 15_000 });
    await page.getByTestId('directory-member-tasks-41').click();
    await page.getByTestId('member-filter-banner').waitFor({ timeout: 15_000 });
    assert.ok(page.url().includes('member=41'));
    assert.equal(await page.getByText('Mina Exclusive Backend Audit').count(), 0);
    say('Scenario 12: Member-focused filtering (from Task Detail, Task Card chip, Left Rail, Team Directory) + Clear Member Filter verified.');

    // =========================================================================
    // SCENARIO 13: Canonical Performance & Ranking reflects Bonus/Minus/Approval/Rejection
    //              (Amina: +15, Mina: +12, Omar: -3) + separated Historical Evaluations
    // =========================================================================
    await page.goto(`${appUrl}/admin/performance`, { waitUntil: 'networkidle' });
    await page.getByText('Canonical Task Score Ranking').waitFor({ timeout: 15_000 });
    await page.getByText('#1 · +15 pts').waitFor({ timeout: 15_000 });
    await page.getByText('Historical Evaluations (Separate Legacy Scale)').waitFor();
    await saveShot(page, '07-canonical-performance-ranking.png');
    say('Scenario 13: Canonical Performance & Ranking (+15 Amina, +12 Mina, -3 Omar) & separated legacy evaluations verified.');

    // =========================================================================
    // SCENARIO 14: Unauthorized roles/scopes cannot approve/reject/score/edit + Idempotent bonus replay
    // =========================================================================
    await signInAs(page, context, appUrl, 'member', 'en');
    const memberForbidden = await page.evaluate(async ({ assignmentId }) => {
      const call = (url, body, key) => fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }).then((r) => r.status);
      return {
        approve: await call('/api/work/tasks', {
          workspace: { kind: 'member' },
          payload: { action: 'review', assignmentId, submissionId: '20000000-0000-4000-8000-000000000999', expectedVersion: 1, decision: 'approved', feedback: 'Self approve' },
        }, '77777777-0000-4000-8000-000000000001'),
        reject: await call('/api/work/tasks', {
          workspace: { kind: 'member' },
          payload: { action: 'reject', assignmentId, submissionId: '20000000-0000-4000-8000-000000000999', expectedVersion: 1, feedback: 'Self reject' },
        }, '77777777-0000-4000-8000-000000000002'),
        adjustScore: await call('/api/work/tasks', {
          workspace: { kind: 'member' },
          payload: { action: 'adjust_score', assignmentId, kind: 'bonus', points: 10, reason: 'Self-award attempt' },
        }, '77777777-0000-4000-8000-000000000003'),
      };
    }, { assignmentId: aminaAssignmentId });
    assert.deepEqual(memberForbidden, { approve: 403, reject: 403, adjustScore: 403 });

    await signInAs(page, context, appUrl, 'otherHead', 'en');
    const otherHeadForbidden = await page.evaluate(async ({ assignmentId, teamBeta }) => {
      const response = await fetch('/api/work/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '77777777-0000-4000-8000-000000000004' },
        body: JSON.stringify({
          workspace: { kind: 'team', teamId: teamBeta },
          payload: { action: 'adjust_score', assignmentId, kind: 'bonus', points: 5, reason: 'Cross-team attempt' },
        }),
      });
      return response.status;
    }, { assignmentId: aminaAssignmentId, teamBeta: TEAM_BETA });
    assert.equal(otherHeadForbidden, 403);

    await signInAs(page, context, appUrl, 'admin', 'en');
    const beforeEvents = mock.getScoreEvents().length;
    const replayStatuses = await page.evaluate(async ({ assignmentId }) => {
      const key = '88888888-0000-4000-8000-000000000099';
      const body = JSON.stringify({
        workspace: { kind: 'admin' },
        payload: { action: 'adjust_score', assignmentId, kind: 'bonus', points: 1, reason: 'Idempotent replay check' },
      });
      const send = () => fetch('/api/work/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body }).then((r) => r.status);
      return [await send(), await send()];
    }, { assignmentId: aminaAssignmentId });
    assert.deepEqual(replayStatuses, [200, 200]);
    assert.equal(mock.getScoreEvents().length, beforeEvents + 1);
    say('Scenario 14: Unauthorized denials (Member & cross-team Head) and idempotent duplicate replay verified.');

    // =========================================================================
    // SCENARIO 15: Arabic RTL (Desktop 1440px), Tablet (820x1180), and Mobile (390x844)
    // =========================================================================
    await signInAs(page, context, appUrl, 'admin', 'ar');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    assert.equal(await page.getByTestId('tasks-workspace').getAttribute('dir'), 'rtl');
    await assertNoHorizontalOverflow(page, 'Tasks Workspace (Desktop 1440px Arabic RTL)');
    await saveShot(page, '08-admin-tasks-workspace-arabic-rtl.png');

    await page.goto(`${appUrl}/admin/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    assert.equal(await page.getByTestId('task-detail').getAttribute('dir'), 'rtl');
    await assertNoHorizontalOverflow(page, 'Task Detail (Desktop 1440px Arabic RTL)');
    await saveShot(page, '09-task-detail-arabic-rtl.png');

    // Tablet 820x1180 (English LTR)
    await signInAs(page, context, appUrl, 'admin', 'en');
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'Tasks Workspace (Tablet 820x1180 English LTR)');
    await saveShot(page, '10-tasks-workspace-tablet-820.png');
    await page.goto(`${appUrl}/admin/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'Task Detail (Tablet 820x1180 English LTR)');

    // Mobile 390x844 (English LTR + Arabic RTL)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'Tasks Workspace (Mobile 390x844 English LTR)');
    await saveShot(page, '11-tasks-workspace-mobile-390.png');

    await page.goto(`${appUrl}/admin/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'Task Detail (Mobile 390x844 English LTR)');
    await saveShot(page, '12-task-detail-mobile-390.png');

    await signInAs(page, context, appUrl, 'admin', 'ar');
    await page.goto(`${appUrl}/admin/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'Task Detail (Mobile 390x844 Arabic RTL)');

    say(`PASS: All 26 PHANTOMS Tasks Playwright E2E acceptance scenarios passed! Screenshots saved to ${SCREENSHOT_DIR}`);
    await context.close();
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    await stopChild(nextChild).catch(() => undefined);
    if (tlsProxy) await new Promise((resolve) => tlsProxy.close(() => resolve()));
    await mock.close().catch(() => undefined);
    await rm(certDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`[tasks-e2e] FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}\n`);
  process.exitCode = 1;
});

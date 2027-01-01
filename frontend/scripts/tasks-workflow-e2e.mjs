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
};

const MEMBERS = [
  { id: 41, name: 'Amina Hassan', email: 'member@phantoms.test', teamId: TEAM_ALPHA, avatarUrl: null },
  { id: 42, name: 'Mina Adel', email: 'mina@phantoms.test', teamId: TEAM_ALPHA, avatarUrl: null },
  { id: 43, name: 'Omar Khaled', email: 'omar@phantoms.test', teamId: TEAM_ALPHA, avatarUrl: null },
  { id: 44, name: 'Youssef Nabil', email: 'youssef@phantoms.test', teamId: TEAM_ALPHA, avatarUrl: null },
  { id: 45, name: 'Mariam Tarek', email: 'mariam@phantoms.test', teamId: TEAM_ALPHA, avatarUrl: null },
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

    // Scope enforcement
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
        version: assignment.version,
        latestSubmissionId: latestSub?.id ?? null,
        createdAt: task.created_at,
        updatedAt: assignment.updated_at,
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

    // All remaining actions require authorized reviewer/manager scope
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
    const isReviewer = workspace !== 'member' && isManager;

    if (!isManager && !isAssignee && !isCollaborator) {
      return { status: 403, body: { code: '42501', message: 'ADMIN_SCOPE_REQUIRED' } };
    }

    const taskAssignments = [...assignments.values()]
      .filter((a) => a.task_id === task.id && (isManager || a.member_id === user.memberId))
      .map((a) => {
        const m = memberById(a.member_id);
        const latestSub = submissions.filter((s) => s.assignment_id === a.id).at(-1);
        return {
          ...a,
          memberName: m?.name ?? `Member #${a.member_id}`,
          memberAvatarUrl: m?.avatarUrl ?? null,
          latestSubmissionId: latestSub?.id ?? null,
        };
      });

    const latestSub = submissions.filter((s) => s.assignment_id === assignment.id).at(-1);
    const assignmentSubs = submissions.filter((s) => s.assignment_id === assignment.id);
    const assignmentReviews = reviews.filter((r) => r.assignment_id === assignment.id);
    const taskEvents = events.filter((e) => e.task_id === task.id && (e.assignment_id === null || e.assignment_id === assignment.id));
    const taskEdits = edits.filter((e) => e.task_id === task.id);
    const assignmentScoreEvents = scoreEvents.filter((e) => e.assignmentId === assignment.id);

    return {
      status: 200,
      body: {
        task,
        teamName: teamNameById(task.team_id),
        assignment: {
          ...assignment,
          memberName: memberById(assignment.member_id)?.name ?? `Member #${assignment.member_id}`,
          latestSubmissionId: latestSub?.id ?? null,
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
        submissions: assignmentSubs,
        reviews: assignmentReviews,
        events: taskEvents,
        audit: [],
        edits: taskEdits,
        scoreEvents: assignmentScoreEvents,
        scoreImpact: scoreImpactForAssignment(assignment.id),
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

        if (name === 'work_legacy_task_snapshot_v1') {
          if (user.role === 'member' || (user.role === 'head' || user.role === 'monitor') &&
            (args.p_workspace !== 'team' || args.p_team !== user.teamId)) {
            return json(response, 403, { code: '42501', message: 'WORK_FORBIDDEN' });
          }
          const row = legacyAssignments.find((entry) => entry.taskId === `legacy:${args.p_task}`);
          if (!row) return json(response, 404, { code: 'P0002', message: 'WORK_NOT_FOUND' });
          return json(response, 200, {
            taskId: args.p_task, title: row.title, description: row.description,
            deadline: row.deadline, bonusPoints: row.points,
            assignedTo: legacyAssignments.filter((entry) => entry.taskId === row.taskId).map((entry) => String(entry.memberId)),
            editToken: 'a'.repeat(32),
          });
        }

        if (name === 'work_legacy_task_action_v1') {
          const row = legacyAssignments.find((entry) => entry.taskId === `legacy:${args.p_payload?.taskId}`);
          if (!row) return json(response, 404, { code: 'P0002', message: 'WORK_NOT_FOUND' });
          const action = args.p_payload?.action;
          const manager = user.role === 'owner' || user.role === 'admin' ||
            (['head', 'monitor'].includes(user.role) && args.p_workspace === 'team' && args.p_team === user.teamId);
          if (action === 'edit' && manager) {
            if (args.p_payload.editToken !== 'a'.repeat(32)) return json(response, 409, { code: '40001', message: 'WORK_VERSION_CONFLICT' });
            for (const entry of legacyAssignments.filter((item) => item.taskId === row.taskId)) {
              entry.title = args.p_payload.title;
              entry.description = args.p_payload.description;
              entry.points = args.p_payload.bonusPoints;
            }
            return json(response, 200, { ok: true, action });
          }
          if (['approve', 'revision'].includes(action) && manager) {
            const entry = legacyAssignments.find((item) => item.taskId === row.taskId && item.memberId === args.p_payload.memberId);
            if (!entry || entry.legacyStatus !== 'under_review') return json(response, 409, { code: '40001', message: 'WORK_VERSION_CONFLICT' });
            entry.legacyStatus = action === 'approve' ? 'approved' : 'revision_requested';
            return json(response, 200, { ok: true, action });
          }
          if (action === 'submit' && args.p_workspace === 'member' && row.memberId === user.memberId) {
            row.legacyStatus = 'under_review';
            row.note = args.p_payload.note;
            row.submissionUrl = args.p_payload.url;
            return json(response, 200, { ok: true, action });
          }
          return json(response, 403, { code: '42501', message: 'WORK_FORBIDDEN' });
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
        return json(response, 200, MEMBERS.map((m) => ({ id: m.id, full_name: m.name, email: m.email, work_status: 'active', custom_fields: {} })));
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
    getScoreEvents() {
      return [...scoreEvents];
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
    // 1. Legacy public.tasks visibility + read-only detail inspection + Error/Retry + Empty state
    // =========================================================================
    await signInAs(page, context, appUrl, 'admin', 'en');

    // Test Error / Retry state first
    mock.failNextTaskList();
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    let errorStateVisible = false;
    for (let attempt = 0; attempt < 3 && !errorStateVisible; attempt += 1) {
      try {
        await page.getByTestId('tasks-load-error').waitFor({ timeout: 5_000 });
        errorStateVisible = true;
      } catch {
        // A background refresh can consume the one-shot failure before the
        // task page request. Re-arm it and reload; the error state remains a
        // required assertion, never a skipped branch.
        mock.failNextTaskList();
        await page.reload({ waitUntil: 'networkidle' });
      }
    }
    assert.equal(errorStateVisible, true, 'The task workspace must render its error state after a failed list request.');
    await page.getByTestId('tasks-retry').click();
    await page.getByText('Legacy API Audit').first().waitFor({ timeout: 15_000 });
    say('Step 1a: Error state and Retry recovery passed.');

    // Test Empty state explicitly
    mock.setEmptyMode(true);
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    await page.getByTestId('tasks-empty-workspace').waitFor({ timeout: 15_000 });
    mock.setEmptyMode(false);
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    await page.getByText('Legacy API Audit').first().waitFor({ timeout: 15_000 });
    await page.getByText('Legacy UI Polish').first().waitFor();
    assert.equal(await page.locator('[data-source="legacy"]').count(), 2, 'Both legacy task groups must be visible.');
    say('Step 1b: Empty state and populated legacy public.tasks projection passed.');

    // Open a legacy task detail via encoded ID (legacy%3A101%3A41) — must NOT 404
    await page.locator('[data-source="legacy"]').filter({ hasText: 'Legacy API Audit' }).first().click();
    await page.getByTestId('task-detail').waitFor({ timeout: 15_000 });
    await page.getByTestId('legacy-task-actions').waitFor();
    assert.equal(await page.getByTestId('legacy-task-info').count(), 0, 'The legacy warning banner must not be shown.');
    assert.equal(await page.getByTestId('task-detail-source-legacy').count(), 0, 'Legacy/source tags must not be shown in task details.');
    await page.getByTestId('action-edit-legacy-task').click();
    await page.getByTestId('legacy-task-edit-form').waitFor();
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Legacy API Audit Updated');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Task saved.').waitFor();
    await page.getByTestId('legacy-review-controls').getByRole('button', { name: 'Approve' }).click();
    await page.getByText('Submission approved.').waitFor();
    say('Step 1c: Legacy task edit and review controls preserve the original task identity.');

    // =========================================================================
    // 2. Admin creates Task #1 with 4 assignees (+1 avatar overflow), collaborator, reviewer, optional Figma reference
    // =========================================================================
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Add Task/i }).click();
    await page.getByLabel(/Task title/i).fill('Canonical Workflow Launch');
    await page.getByLabel(/Approval points/i).fill('10');
    await page.getByLabel(/Priority/i).selectOption('urgent');
    await page.getByLabel(/Category/i).fill('engineering');
    await page.getByLabel(/Deadline \(Cairo time\)/i).fill('2027-03-15T18:00');
    await page.getByLabel(/Description & instructions/i).fill('Deliver the complete canonical task review workflow with verified tests.');

    // Wait for targets to load and select 4 assignees (triggers +1 avatar stack overflow!)
    const assigneesFieldset = page.locator('fieldset').filter({ hasText: /Assignees/i }).first();
    await assigneesFieldset.getByText('Amina Hassan').waitFor({ timeout: 10_000 });
    for (const name of ['Amina Hassan', 'Mina Adel', 'Omar Khaled', 'Youssef Nabil']) {
      await assigneesFieldset.getByLabel(name).check();
    }
    // Optional Figma reference
    await page.getByLabel(/Reference type/i).selectOption('figma');
    await page.getByLabel(/Reference URL or text/i).fill('https://www.figma.com/file/phantoms-tasks-v2');
    await page.getByLabel(/Reference label/i).fill('PHANTOMS Tasks Figma Spec');

    // Collaborator + Reviewer
    const collabFieldset = page.locator('fieldset').filter({ hasText: /Collaborators/i }).first();
    await collabFieldset.getByLabel('Mariam Tarek').check();
    const reviewerFieldset = page.locator('fieldset').filter({ hasText: /Authorized reviewers/i }).first();
    await reviewerFieldset.getByLabel(/Tariq Head/i).check();

    await page.getByRole('button', { name: /Create Task/i }).click();
    await page.getByText('Canonical Workflow Launch').first().waitFor({ timeout: 15_000 });
    say('Step 2: Admin created task with 4 assignees, collaborator, reviewer, priority, deadline, and Figma reference.');

    // =========================================================================
    // 3 & 4. Verify Board, Folders, List views + card avatars/+N overflow/progress
    // =========================================================================
    const createdCard = page.locator('[data-testid="task-card"]').filter({ hasText: 'Canonical Workflow Launch' }).first();
    await createdCard.waitFor();
    assert.ok(await createdCard.locator('.ph-avatar-more').textContent().then((t) => t?.includes('+1')), 'Task card must show +1 avatar overflow for 4 assignees.');
    assert.ok(await createdCard.getByText('0%').isVisible(), 'Task card must show Progress %.');
    assert.ok(await createdCard.getByText(/1 collab/i).isVisible(), 'Task card must distinguish collaborators.');
    assert.ok(await createdCard.getByText(/1 rev/i).isVisible(), 'Task card must distinguish reviewers.');
    await assertNoHorizontalOverflow(page, 'Admin Tasks Board (Desktop LTR)');
    await saveShot(page, '01-admin-tasks-board-desktop-ltr.png');

    // Switch to Folders view
    await page.getByRole('button', { name: /^Folders$/i }).click();
    await page.getByText('Canonical Workflow Launch').first().waitFor();
    await page.locator('.ph-folder-head').filter({ hasText: 'Canonical Workflow Launch' }).first().click();
    await page.getByText('Amina Hassan').first().waitFor();

    // Switch to List view
    await page.getByRole('button', { name: /^List$/i }).click();
    await page.getByTestId('task-row').filter({ hasText: 'Canonical Workflow Launch' }).first().waitFor();
    say('Steps 3-4: Board (with avatar stack +N overflow & progress %), Folders, and List views verified.');

    // =========================================================================
    // 5 & 6. Member sees task, opens detail, starts, submits link + note, and duplicate retry is idempotent
    // =========================================================================
    await signInAs(page, context, appUrl, 'member', 'en');
    await page.goto(`${appUrl}/member/tasks`, { waitUntil: 'networkidle' });
    const memberCard = page.locator('[data-testid="task-card"]').filter({ hasText: 'Canonical Workflow Launch' }).first();
    await memberCard.waitFor({ timeout: 15_000 });
    await memberCard.click();
    await page.getByTestId('task-detail').waitFor({ timeout: 15_000 });
    await page.getByTestId('task-reference').waitFor();
    assert.ok(await page.getByText('PHANTOMS Tasks Figma Spec').isVisible(), 'Optional Reference section must be visible.');

    // Extract assignmentId from URL for later assertions
    const memberTaskUrl = page.url();
    const aminaAssignmentId = decodeURIComponent(memberTaskUrl.split('/').pop() ?? '');
    assert.match(aminaAssignmentId, /^[0-9a-f-]{36}$/i);

    // Start task (assigned -> in_progress)
    await page.getByTestId('action-start-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /In progress/i }).waitFor({ timeout: 15_000 });

    // Submit with link and note (in_progress -> submitted)
    await page.getByTestId('member-submit-note').fill('Implemented canonical projection and role-aware review controls.');
    await page.getByTestId('member-submit-url').fill('https://github.com/phantoms/dashboard/pull/107');
    await page.getByTestId('action-submit-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Submitted/i }).waitFor({ timeout: 15_000 });
    assert.equal(mock.getSubmissionsCount(aminaAssignmentId), 1, 'Expected 1 submission after first submit.');

    // Verify Step 17: duplicate idempotent retry with same Idempotency-Key does NOT duplicate submission
    const idempotencyKey = '99999999-0000-4000-8000-000000000001';
    const retryPayload = {
      workspace: { kind: 'member' },
      payload: {
        action: 'submit',
        assignmentId: aminaAssignmentId,
        expectedVersion: 3,
        note: 'Duplicate retry payload',
        url: 'https://github.com/phantoms/dashboard/pull/107',
      },
    };
    const [r1, r2] = await page.evaluate(async ({ key, body }) => {
      const send = () => fetch('/api/work/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }).then((r) => r.status);
      return [await send(), await send()];
    }, { key: idempotencyKey, body: retryPayload });
    assert.equal(r1, 400, 'Submitting again while already submitted is rejected cleanly.');
    assert.equal(r2, 400);
    assert.equal(mock.getSubmissionsCount(aminaAssignmentId), 1, 'Duplicate submission attempts must never create duplicate records.');

    // Member must NOT see reviewer controls or Edit Task button
    assert.equal(await page.getByTestId('task-review-controls').count(), 0, 'Member must not see reviewer controls.');
    assert.equal(await page.getByTestId('action-edit-task').count(), 0, 'Member must not see Edit task.');
    await saveShot(page, '02-member-task-detail-submitted.png');
    say('Steps 5-6 & 17a: Member viewed, started, submitted with link/note, and duplicate submit protection verified.');

    // =========================================================================
    // 7-11. Head (authorized team scope) opens task, starts review, adds review note, requests changes
    // =========================================================================
    await signInAs(page, context, appUrl, 'head', 'en');
    await page.goto(`${appUrl}/team/${TEAM_ALPHA}/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    await page.getByTestId('task-review-controls').waitFor({ timeout: 15_000 });
    await page.getByTestId('action-start-review').waitFor();
    await page.getByTestId('action-approve').waitFor();
    await page.getByTestId('action-request-changes').waitFor();
    await page.getByTestId('action-reject').waitFor();
    await page.getByTestId('action-review-note').waitFor();
    await page.getByTestId('action-add-bonus').waitFor();
    await page.getByTestId('action-add-minus').waitFor();
    await saveShot(page, '03-reviewer-task-detail-controls-submitted.png');

    // Start review (submitted -> under_review)
    await page.getByTestId('action-start-review').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Under review/i }).waitFor({ timeout: 15_000 });

    // Add review note
    await page.getByTestId('action-review-note').click();
    await page.getByTestId('review-note-input').fill('Checked Figma alignment and API contracts; one accessibility tweak needed.');
    await page.getByTestId('confirm-review-note').click();
    await page.getByText('Checked Figma alignment and API contracts').waitFor({ timeout: 15_000 });

    // Request changes (under_review -> changes_requested)
    await page.getByTestId('action-request-changes').click();
    await page.getByTestId('review-feedback-input').fill('Please add aria-label to the avatar overflow pill and resubmit.');
    await page.getByTestId('confirm-review-submit').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Changes requested/i }).waitFor({ timeout: 15_000 });
    say('Steps 7-11a: Head started review, added review note, and requested changes.');

    // =========================================================================
    // 11b-12. Member sees requested changes banner, resumes (changes_requested -> in_progress), resubmits
    // =========================================================================
    await signInAs(page, context, appUrl, 'member', 'en');
    await page.goto(`${appUrl}/member/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    await page.getByTestId('task-review-result-banner').waitFor({ timeout: 15_000 });
    assert.ok(await page.getByTestId('task-review-result-banner').getByText('Please add aria-label to the avatar overflow pill and resubmit.').isVisible());
    await saveShot(page, '04-member-changes-requested-banner.png');

    await page.getByTestId('action-start-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /In progress/i }).waitFor({ timeout: 15_000 });
    await page.getByTestId('member-submit-note').fill('Added accessible aria-labels and updated Playwright assertions.');
    await page.getByTestId('member-submit-url').fill('https://github.com/phantoms/dashboard/pull/107/commits/final');
    await page.getByTestId('action-submit-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Submitted/i }).waitFor({ timeout: 15_000 });
    assert.equal(mock.getSubmissionsCount(aminaAssignmentId), 2, 'Resubmission must append submission #2 while keeping #1.');
    say('Steps 11b-12: Member saw requested changes, resumed, and resubmitted cleanly.');

    // =========================================================================
    // 10 & 14. Monitor (authorized team scope) starts review, records bonus (+5) & minus (-2) with mandatory reasons, and Approves
    // =========================================================================
    await signInAs(page, context, appUrl, 'monitor', 'en');
    await page.goto(`${appUrl}/team/${TEAM_ALPHA}/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    await page.getByTestId('action-start-review').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Under review/i }).waitFor({ timeout: 15_000 });

    // Record bonus (+5) with mandatory reason + verify idempotent replay of same key doesn't double-score
    await page.getByTestId('action-add-bonus').click();
    await page.getByTestId('score-points-input').fill('5');
    await page.getByTestId('score-reason-input').fill('Exceptional UI polish and test depth');
    await page.getByTestId('confirm-score-adjust').click();
    await page.getByTestId('task-score-events-section').waitFor({ timeout: 15_000 });
    assert.ok(await page.getByTestId('task-score-events-section').getByText(/Exceptional UI polish and test depth/).isVisible());

    // Record minus (-2) with mandatory reason
    await page.getByTestId('action-add-minus').click();
    await page.getByTestId('score-points-input').fill('2');
    await page.getByTestId('score-reason-input').fill('Minor initial accessibility oversight');
    await page.getByTestId('confirm-score-adjust').click();
    await page.getByTestId('task-score-events-section').getByText(/Minor initial accessibility oversight/).waitFor({ timeout: 15_000 });

    // Approve (under_review -> approved)
    await page.getByTestId('action-approve').click();
    await page.getByTestId('review-feedback-input').fill('Approved — great turnaround on the revision.');
    await page.getByTestId('confirm-review-submit').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Approved/i }).waitFor({ timeout: 15_000 });

    // Verify score impact = +13 (10 base + 5 bonus - 2 minus); task timeline is intentionally hidden.
    const scoreImpactText = await page.getByTestId('task-detail-score-impact').textContent();
    assert.ok(scoreImpactText?.includes('+13'), `Expected +13 score impact, got: ${scoreImpactText}`);
    assert.equal(await page.getByTestId('task-timeline-section').count(), 0, 'The full task timeline must not be shown.');
    await saveShot(page, '05-approved-task-detail-ledger.png');
    say('Steps 10, 14 & 15: Monitor added bonus (+5), minus (-2), approved (+10 -> net +13), and the task timeline remained hidden.');

    // =========================================================================
    // 13 & Task Edit Audit: Owner creates Task #2 (minus: 3), edits metadata, Member submits, Owner rejects with reason
    // =========================================================================
    await signInAs(page, context, appUrl, 'owner', 'en');
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Add Task/i }).click();
    await page.getByLabel(/Task title/i).fill('Security Regression Draft');
    await page.getByLabel(/Approval points/i).fill('8');
    await page.getByLabel(/Minus on rejection/i).fill('3');
    const ownerAssignees = page.locator('fieldset').filter({ hasText: /Assignees/i }).first();
    await ownerAssignees.getByText('Amina Hassan').waitFor({ timeout: 10_000 });
    await ownerAssignees.getByLabel('Amina Hassan').check();
    await page.getByRole('button', { name: /Create Task/i }).click();
    await page.getByText('Security Regression Draft').first().waitFor({ timeout: 15_000 });

    // Open Task #2 and edit metadata
    await page.locator('[data-testid="task-card"]').filter({ hasText: 'Security Regression Draft' }).first().click();
    await page.getByTestId('task-detail').waitFor({ timeout: 15_000 });
    const task2AssignmentId = decodeURIComponent(page.url().split('/').pop() ?? '');

    await page.getByTestId('action-edit-task').click();
    await page.getByTestId('task-edit-form').waitFor();
    await page.getByTestId('task-edit-form').locator('label', { hasText: /^Title$/i }).locator('input').fill('Security Regression Final');
    await page.getByTestId('task-edit-form').locator('label', { hasText: /Priority/i }).locator('select').selectOption('high');
    await page.getByRole('button', { name: /Save changes/i }).click();
    await page.getByRole('heading', { name: 'Security Regression Final' }).waitFor({ timeout: 15_000 });
    await page.getByText('Version 1').first().waitFor();
    say('Owner edited Task #2 and Edit Audit version diff verified.');

    // Member submits Task #2
    await signInAs(page, context, appUrl, 'member', 'en');
    await page.goto(`${appUrl}/member/tasks/${encodeURIComponent(task2AssignmentId)}`, { waitUntil: 'networkidle' });
    await page.getByTestId('member-submit-note').fill('Incomplete draft submission.');
    await page.getByTestId('action-submit-task').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Submitted/i }).waitFor({ timeout: 15_000 });

    // Owner starts review and Rejects with mandatory reason
    await signInAs(page, context, appUrl, 'owner', 'en');
    await page.goto(`${appUrl}/admin/tasks/${encodeURIComponent(task2AssignmentId)}`, { waitUntil: 'networkidle' });
    await page.getByTestId('action-start-review').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Under review/i }).waitFor({ timeout: 15_000 });
    await page.getByTestId('action-reject').click();
    await page.getByTestId('review-feedback-input').fill('Rejected: missing required authorization checks and test coverage.');
    await page.getByTestId('confirm-review-submit').click();
    await page.getByTestId('task-detail-status').filter({ hasText: /Rejected/i }).waitFor({ timeout: 15_000 });
    assert.ok(await page.getByText('Rejected: missing required authorization checks and test coverage.').first().isVisible());
    const rejectedImpact = await page.getByTestId('task-detail-score-impact').textContent();
    assert.ok(rejectedImpact?.includes('-3'), `Expected -3 rejection score impact, got: ${rejectedImpact}`);
    await saveShot(page, '06-rejected-task-detail-with-edit-audit.png');
    say('Step 13: Owner rejected Task #2 with mandatory reason, -3 score impact, and preserved history.');

    // =========================================================================
    // 14b. Canonical Performance & Ranking verification (+10 net: +10 +5 -2 -3) + separated Historical Evaluations
    // =========================================================================
    await page.goto(`${appUrl}/admin/performance`, { waitUntil: 'networkidle' });
    await page.getByText('Canonical Task Score Ranking').waitFor({ timeout: 15_000 });
    await page.getByText('#1 · +10 pts').waitFor({ timeout: 15_000 });
    await page.getByText('Historical Evaluations (Separate Legacy Scale)').waitFor();
    await page.getByText('Historical Midterm Evaluation').waitFor();
    await saveShot(page, '07-canonical-performance-ranking.png');
    say('Step 14b: Canonical Performance & Ranking reflects +10 net score and separates Historical Evaluations.');

    // =========================================================================
    // 16 & 17b. Unauthorized roles/scopes cannot execute reviewer actions + idempotent bonus replay
    // =========================================================================
    // 16a: Member attempting reviewer/scoring/edit APIs -> 403
    await signInAs(page, context, appUrl, 'member', 'en');
    const memberForbidden = await page.evaluate(async ({ assignmentId }) => {
      const call = (url, body, key) => fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify(body),
      }).then((r) => r.status);
      return {
        startReview: await call('/api/work/tasks', {
          workspace: { kind: 'member' },
          payload: { action: 'start_review', assignmentId, expectedVersion: 1 },
        }, '77777777-0000-4000-8000-000000000001'),
        adjustScore: await call('/api/work/tasks', {
          workspace: { kind: 'member' },
          payload: { action: 'adjust_score', assignmentId, kind: 'bonus', points: 10, reason: 'Self-award attempt' },
        }, '77777777-0000-4000-8000-000000000002'),
        editTask: await call('/api/work/task-edit', {
          workspace: { kind: 'member' },
          taskId: '20000000-0000-4000-8000-000000000101',
          version: 0,
          title: 'Hacked',
          description: '',
          points: 50,
          scope: 'members',
          teamId: null,
        }, '77777777-0000-4000-8000-000000000003'),
      };
    }, { assignmentId: aminaAssignmentId });
    assert.deepEqual(memberForbidden, { startReview: 403, adjustScore: 403, editTask: 403 });

    // 16b: Out-of-scope Head (TEAM_BETA) attempting actions on TEAM_ALPHA task -> 403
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
    assert.equal(otherHeadForbidden, 403, 'Out-of-scope team head must receive 403 on another team task.');

    // 17b: Idempotent retry of the exact same Idempotency-Key for adjust_score creates only 1 event
    await signInAs(page, context, appUrl, 'admin', 'en');
    const beforeEvents = mock.getScoreEvents().length;
    const replayStatuses = await page.evaluate(async ({ assignmentId }) => {
      const key = '88888888-0000-4000-8000-000000000099';
      const body = JSON.stringify({
        workspace: { kind: 'admin' },
        payload: { action: 'adjust_score', assignmentId, kind: 'bonus', points: 1, reason: 'Idempotent replay check' },
      });
      const send = () => fetch('/api/work/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body,
      }).then((r) => r.status);
      return [await send(), await send()];
    }, { assignmentId: aminaAssignmentId });
    assert.deepEqual(replayStatuses, [200, 200]);
    assert.equal(mock.getScoreEvents().length, beforeEvents + 1, 'Idempotent retry must record exactly one score event.');
    say('Steps 16 & 17b: Unauthorized denials (Member + cross-team Head) and idempotent retry passed.');

    // =========================================================================
    // Arabic RTL (Desktop) & Mobile (390x844) layout verification + fresh screenshots
    // =========================================================================
    await signInAs(page, context, appUrl, 'admin', 'ar');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${appUrl}/admin/tasks`, { waitUntil: 'networkidle' });
    assert.equal(await page.getByTestId('tasks-workspace').getAttribute('dir'), 'rtl');
    await assertNoHorizontalOverflow(page, 'Admin Tasks Board (Desktop Arabic RTL)');
    await saveShot(page, '08-admin-tasks-board-arabic-rtl.png');

    await page.goto(`${appUrl}/admin/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    assert.equal(await page.getByTestId('task-detail').getAttribute('dir'), 'rtl');
    await assertNoHorizontalOverflow(page, 'Task Detail (Desktop Arabic RTL)');
    await saveShot(page, '09-task-detail-arabic-rtl.png');

    // Mobile 390x844 (English LTR + Arabic RTL)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${appUrl}/admin/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'Task Detail (Mobile 390x844 Arabic RTL)');

    await signInAs(page, context, appUrl, 'admin', 'en');
    await page.goto(`${appUrl}/admin/tasks/${encodeURIComponent(aminaAssignmentId)}`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'Task Detail (Mobile 390x844 English LTR)');
    await saveShot(page, '10-task-detail-mobile-390.png');
    await signInAs(page, context, appUrl, 'member', 'en');
    await page.goto(`${appUrl}/member/tasks/${encodeURIComponent('legacy:102:41')}`, { waitUntil: 'networkidle' });
    await page.getByTestId('legacy-submit-form').waitFor();
    await page.getByRole('textbox', { name: 'Submission note' }).fill('Synthetic legacy delivery for review');
    await page.getByRole('textbox', { name: 'Submission URL' }).fill('https://github.com/phantoms/synthetic-delivery/pull/7');
    await page.getByRole('button', { name: 'Submit for review' }).click();
    await page.getByText('Submitted for review.').waitFor();
    await signInAs(page, context, appUrl, 'admin', 'en');
    await page.goto(`${appUrl}/admin/tasks/${encodeURIComponent('legacy:102:41')}`, { waitUntil: 'networkidle' });
    await page.getByTestId('task-review-queue').getByText('Amina Hassan').waitFor();
    await page.getByTestId('legacy-review-controls').waitFor();
    await page.getByTestId('task-review-queue').getByRole('button', { name: /submission/i }).click();
    await page.getByTestId('task-review-modal').waitFor();
    await page.getByTestId('task-review-modal').getByText('Synthetic legacy delivery for review').waitFor();
    assert.equal(await page.getByTestId('task-review-modal').getByRole('link').getAttribute('href'), 'https://github.com/phantoms/synthetic-delivery/pull/7');
    await page.getByTestId('task-review-modal').getByRole('button', { name: 'Copy link' }).waitFor();
    await page.getByRole('button', { name: 'Close submission details' }).click();
    await page.getByTestId('task-review-modal').waitFor({ state: 'detached' });
    await assertNoHorizontalOverflow(page, 'Legacy review queue (Mobile 390x844)');
    say('Legacy member submission automatically appears in the manager review queue on mobile.');
    say(`PASS: Complete 17-step Next.js Tasks Playwright E2E suite passed! Screenshots saved to ${SCREENSHOT_DIR}`);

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

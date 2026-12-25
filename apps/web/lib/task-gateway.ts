import 'server-only';
import { cookies } from 'next/headers';
import type { TaskDetailRecord } from '../../../packages/api/src/task-commands.ts';
import { asInstant } from '../../../packages/domain/src/date-time.ts';
import type { WorkspaceRef } from '../../../packages/domain/src/workspaces.ts';

export class GatewayError extends Error {
  constructor(public status: number) { super('Task request failed'); }
}
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function workspaceFromPath(kind: string, teamId?: string): WorkspaceRef {
  if (kind === 'member' || kind === 'admin') return { kind };
  if (kind === 'team' && teamId && uuid.test(teamId)) return { kind, teamId };
  throw new GatewayError(404);
}
export async function sessionToken(): Promise<string> {
  const token = (await cookies()).get('phantoms_access')?.value;
  if (!token) throw new GatewayError(401);
  const access = await rpc('get_member_password_access', {}, token) as {must_change_password?:boolean} | null;
  if (access?.must_change_password) throw new GatewayError(403);
  return token;
}
export async function rpc(name: string, args: object, token: string): Promise<unknown> {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!base || !key) throw new GatewayError(503);
  const response = await fetch(`${base.replace(/\/$/, '')}/rest/v1/rpc/${name}`, {
    method: 'POST', cache: 'no-store',
    headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({})) as { code?: string; message?: string };
    const status = error.message?.includes('MEMBER_SESSION_REQUIRED') ? 401
      : error.code === '42501' ? 403 : error.code === 'P0002' ? 404
      : ['40001', '23505'].includes(error.code ?? '') ? 409 : response.status === 401 ? 401 : 400;
    throw new GatewayError(status);
  }
  return response.json();
}
interface DetailRow {
  task: { id: string; team_id: string | null; title: string; description: string; deadline: string | null; points: number; edit_version: number };
  assignment: { id: string; task_id: string; member_id: number; state: TaskDetailRecord['assignment']['state']; version: number };
  submissions: Array<{ id: string; assignment_id: string; submitted_at: string; note: string; url: string | null }>;
  reviews: Array<{ id: string; submission_id: string; reviewer_id: string; decision: TaskDetailRecord['reviews'][number]['decision']; feedback: string; reviewed_at: string }>;
  events: Array<{ id: string; type: TaskDetailRecord['events'][number]['type']; task_id: string; assignment_id: string; member_id: number; occurred_at: string }>;
}
export async function taskDetail(id: string, workspace: WorkspaceRef): Promise<TaskDetailRecord & { editVersion: number }> {
  if (!uuid.test(id)) throw new GatewayError(404);
  const row = await rpc('work_task_detail', { p_assignment: id, p_workspace: workspace.kind, p_team: workspace.teamId ?? null }, await sessionToken()) as DetailRow;
  return {
    editVersion: row.task.edit_version,
    task: { id: row.task.id, teamId: row.task.team_id, title: row.task.title, description: row.task.description,
      deadline: row.task.deadline ? asInstant(new Date(row.task.deadline).toISOString()) : null, points: row.task.points },
    assignment: { id: row.assignment.id, taskId: row.assignment.task_id, memberId: row.assignment.member_id, state: row.assignment.state, version: row.assignment.version },
    submissions: row.submissions.map(s => ({ id: s.id, assignmentId: s.assignment_id, submittedAt: asInstant(new Date(s.submitted_at).toISOString()), note: s.note, url: s.url })),
    reviews: row.reviews.map(r => ({ id: r.id, submissionId: r.submission_id, reviewerId: r.reviewer_id, decision: r.decision, feedback: r.feedback, reviewedAt: asInstant(new Date(r.reviewed_at).toISOString()) })),
    events: row.events.map(e => ({ id: e.id, type: e.type, taskId: e.task_id, assignmentId: e.assignment_id, memberId: e.member_id, at: asInstant(new Date(e.occurred_at).toISOString()) })),
    latestSubmissionId: row.submissions.at(-1)?.id ?? null,
  };
}
export function requireSameOrigin(request: Request) {
  // Next may normalize its internal request URL behind a proxy. A configured
  // public origin is trusted server configuration, never a forwarded header.
  const expected = new URL(process.env.PHANTOMS_APP_ORIGIN ?? request.url).origin;
  if (request.headers.get('origin') !== expected) throw new GatewayError(403);
}
export function failure(error: unknown): Response {
  return Response.json({ error: 'Task request could not be completed.' }, { status: error instanceof GatewayError ? error.status : 500 });
}

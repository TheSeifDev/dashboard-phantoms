import { notFound } from 'next/navigation';
import { GatewayError, rpc, sessionToken, workspaceFromPath } from './task-gateway';
import { TaskCreate } from './task-create';
import { shellData } from './shell-data';

export async function TaskList({ kind, teamId }: { kind: string; teamId?: string }) {
  try {
    const workspace = workspaceFromPath(kind, teamId);
    const rows = await rpc('work_task_list', { p_workspace: workspace.kind, p_team: workspace.teamId ?? null }, await sessionToken()) as
      Array<{ assignmentId: string; title: string; state: string }>;
    const base = workspace.kind === 'team' ? `/team/${workspace.teamId}/tasks` : `/${workspace.kind}/tasks`;
    const access = await shellData();
    const teams = access?.workspaces.filter(w => w.kind === 'team' && w.teamId).map(w => ({id:w.teamId!,name:w.label})) ?? [];
    // Admins receive all active teams in the server's access projection.
    const adminAccess = workspace.kind === 'admin' ? await rpc('get_admin_access', {}, await sessionToken()) as
      {teams:Array<{team_id:string;name:string}>} : null;
    return <main className="work-page"><a href="/">Workspaces</a><h1>Tasks</h1>
      {workspace.kind !== 'member' && <TaskCreate kind={workspace.kind} teamId={workspace.teamId}
        teams={adminAccess?.teams.map(t => ({id:t.team_id,name:t.name})) ?? teams} />}
      {rows.length === 0 && <p>No tasks available.</p>}
      <ul>{rows.map(row => <li key={row.assignmentId}><a href={`${base}/${row.assignmentId}`}>{row.title}</a> · {row.state.replaceAll('_', ' ')}</li>)}</ul>
    </main>;
  } catch (error) {
    if (error instanceof GatewayError && error.status === 401) return <main><a href="/login">Sign in to view tasks</a></main>;
    if (error instanceof GatewayError && error.status === 403) return <main className="work-page">
      <h1>Access denied</h1><p>This workspace is unavailable for your account.</p><a href="/">Workspaces</a></main>;
    if (error instanceof GatewayError && error.status === 404) notFound();
    throw error;
  }
}

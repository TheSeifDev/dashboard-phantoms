import { notFound } from 'next/navigation';
import { GatewayError, rpc, sessionToken, workspaceFromPath } from './task-gateway';

export async function TaskList({ kind, teamId }: { kind: string; teamId?: string }) {
  try {
    const workspace = workspaceFromPath(kind, teamId);
    const rows = await rpc('work_task_list', { p_workspace: workspace.kind, p_team: workspace.teamId ?? null }, await sessionToken()) as
      Array<{ assignmentId: string; title: string; state: string }>;
    const base = workspace.kind === 'team' ? `/team/${workspace.teamId}/tasks` : `/${workspace.kind}/tasks`;
    return <main className="work-page"><a href="/">Workspaces</a><h1>Tasks</h1>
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

import { notFound } from 'next/navigation';
import { GatewayError, taskDetail, workspaceFromPath } from './task-gateway';
import { TaskDetailClient } from './task-detail-client';

export async function TaskPage({ kind, teamId, assignmentId }: { kind: string; teamId?: string; assignmentId: string }) {
  try {
    const workspace = workspaceFromPath(kind, teamId);
    const detail = await taskDetail(assignmentId, workspace);
    return <main className="work-page">
      <TaskDetailClient detail={detail} workspace={workspace} />
    </main>;
  } catch (error) {
    if (error instanceof GatewayError && error.status === 401) {
      const base = kind === 'team' ? `/team/${teamId}` : `/${kind}`;
      return <main className="work-page"><p>Sign in again if your session has expired.</p><a href={`/login?returnTo=${encodeURIComponent(`${base}/tasks/${assignmentId}`)}`}>Sign in</a></main>;
    }
    if (error instanceof GatewayError && error.status === 403) return <main className="work-page">
      <h1>Access denied</h1><p>This workspace is unavailable for your account.</p><a href="/">Workspaces</a></main>;
    if (error instanceof GatewayError && error.status === 404) notFound();
    throw error;
  }
}

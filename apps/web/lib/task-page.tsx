import { notFound } from 'next/navigation';
import { GatewayError, taskDetail, workspaceFromPath } from './task-gateway';
import { TaskDetailClient } from './task-detail-client';

export async function TaskPage({ kind, teamId, assignmentId }: { kind: string; teamId?: string; assignmentId: string }) {
  try {
    const workspace = workspaceFromPath(kind, teamId);
    const detail = await taskDetail(assignmentId, workspace);
    return <main style={{ maxWidth: 800, margin: '24px auto', padding: 16 }}>
      <TaskDetailClient detail={detail} workspace={workspace} />
    </main>;
  } catch (error) {
    if (error instanceof GatewayError && error.status === 401) {
      const base = kind === 'team' ? `/team/${teamId}` : `/${kind}`;
      return <main><p>Sign in to view this task.</p><a href={`/login?returnTo=${encodeURIComponent(`${base}/tasks/${assignmentId}`)}`}>Sign in</a></main>;
    }
    if (error instanceof GatewayError && [403, 404].includes(error.status)) notFound();
    throw error;
  }
}

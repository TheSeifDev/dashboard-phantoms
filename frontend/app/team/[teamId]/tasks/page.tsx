import { TasksWorkspaceView } from '../../../../src/next/components/TasksWorkspaceView';
import {
  assertNavAllowed,
  loadWorkspaceTasks,
  requireWorkspace,
} from '../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function TeamTasksPage({
  params,
}: {
  params: Promise<{ teamId: string }>;
}) {
  const { teamId } = await params;
  const { workspace } = await requireWorkspace('team', teamId);
  assertNavAllowed(workspace, `/team/${teamId}/tasks`);
  const items = await loadWorkspaceTasks({ kind: 'team', teamId });
  return (
    <TasksWorkspaceView
      kind="team"
      teamId={teamId}
      basePath={`/team/${teamId}`}
      items={items}
      canCreate={true}
    />
  );
}

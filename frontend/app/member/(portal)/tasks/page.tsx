import { TasksWorkspaceView } from '../../../../src/next/components/TasksWorkspaceView';
import { loadWorkspaceTasks, requireWorkspace } from '../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function MemberTasksPage() {
  await requireWorkspace('member');
  const items = await loadWorkspaceTasks({ kind: 'member' });
  return (
    <TasksWorkspaceView
      kind="member"
      basePath="/member"
      items={items}
      canCreate={false}
    />
  );
}

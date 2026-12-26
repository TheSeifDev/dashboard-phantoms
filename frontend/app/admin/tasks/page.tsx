import { TasksWorkspaceView } from '../../../src/next/components/TasksWorkspaceView';
import {
  assertNavAllowed,
  loadWorkspaceTasks,
  requireWorkspace,
} from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminTasksPage() {
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, '/admin/tasks');
  const items = await loadWorkspaceTasks({ kind: 'admin' });
  return (
    <TasksWorkspaceView
      kind="admin"
      basePath="/admin"
      items={items}
      canCreate={true}
    />
  );
}

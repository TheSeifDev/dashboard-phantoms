import { TasksWorkspaceView } from '../../../src/next/components/TasksWorkspaceView';
import { EMPTY_TASK_COUNTS, loadTasksPage } from '../../../src/next/server/tasks';
import {
  assertNavAllowed,
  requireWorkspace,
} from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminTasksPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string | string[]; member?: string | string[] }>;
}) {
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, '/admin/tasks');
  const { data, loadError, filter, memberId } = await loadTasksPage(workspace, '/admin/tasks', searchParams);
  return (
    <TasksWorkspaceView
      kind="admin"
      basePath="/admin"
      items={data?.items ?? []}
      counts={data?.counts ?? EMPTY_TASK_COUNTS}
      scope={data?.scope ?? { kind: 'admin', teamId: null, teamName: null, memberId: null, roleLabel: workspace.roleLabel, label: workspace.label, basePath: '/admin' }}
      initialFilter={filter}
      initialMemberId={memberId}
      loadError={loadError}
      canCreate={true}
    />
  );
}

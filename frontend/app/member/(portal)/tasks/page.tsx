import { TasksWorkspaceView } from '../../../../src/next/components/TasksWorkspaceView';
import { EMPTY_TASK_COUNTS, loadTasksPage } from '../../../../src/next/server/tasks';
import { requireWorkspace } from '../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function MemberTasksPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string | string[]; member?: string | string[] }>;
}) {
  const { workspace } = await requireWorkspace('member');
  const { data, loadError, filter, memberId } = await loadTasksPage(workspace, '/member/tasks', searchParams);
  return (
    <TasksWorkspaceView
      kind="member"
      basePath="/member"
      items={data?.items ?? []}
      counts={data?.counts ?? EMPTY_TASK_COUNTS}
      scope={data?.scope ?? { kind: 'member', teamId: null, teamName: null, memberId: null, roleLabel: workspace.roleLabel, label: workspace.label, basePath: '/member' }}
      initialFilter={filter}
      initialMemberId={memberId}
      loadError={loadError}
      canCreate={false}
    />
  );
}

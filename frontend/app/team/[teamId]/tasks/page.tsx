import { TasksWorkspaceView } from '../../../../src/next/components/TasksWorkspaceView';
import { EMPTY_TASK_COUNTS, loadTasksPage } from '../../../../src/next/server/tasks';
import {
  assertNavAllowed,
  requireWorkspace,
} from '../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function TeamTasksPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamId: string }>;
  searchParams: Promise<{ filter?: string | string[]; member?: string | string[] }>;
}) {
  const { teamId } = await params;
  const { workspace } = await requireWorkspace('team', teamId);
  assertNavAllowed(workspace, `/team/${teamId}/tasks`);
  const { data, loadError, filter, memberId } = await loadTasksPage(workspace, `/team/${teamId}/tasks`, searchParams);
  return (
    <TasksWorkspaceView
      kind="team"
      teamId={teamId}
      basePath={`/team/${teamId}`}
      items={data?.items ?? []}
      counts={data?.counts ?? EMPTY_TASK_COUNTS}
      scope={data?.scope ?? { kind: 'team', teamId, teamName: workspace.label, memberId: null, roleLabel: workspace.roleLabel, label: workspace.label, basePath: `/team/${teamId}` }}
      initialFilter={filter}
      initialMemberId={memberId}
      loadError={loadError}
      canCreate={true}
    />
  );
}

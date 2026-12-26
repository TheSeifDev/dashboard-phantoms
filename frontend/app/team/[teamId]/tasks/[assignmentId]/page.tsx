import { notFound } from 'next/navigation';
import { TaskDetailView } from '../../../../../src/next/components/TaskDetailView';
import { GatewayError, taskDetail } from '../../../../../src/next/server/gateway';
import { assertNavAllowed, requireWorkspace } from '../../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function TeamTaskDetailPage({
  params,
}: {
  params: Promise<{ teamId: string; assignmentId: string }>;
}) {
  const { teamId, assignmentId } = await params;
  const { workspace } = await requireWorkspace('team', teamId);
  assertNavAllowed(workspace, `/team/${teamId}/tasks`);
  const detail = await taskDetail(assignmentId, { kind: 'team', teamId }).catch((err) => {
    if (err instanceof GatewayError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  });
  return (
    <TaskDetailView
      kind="team"
      teamId={teamId}
      backHref={`/team/${teamId}/tasks`}
      detail={detail}
    />
  );
}

import { notFound } from 'next/navigation';
import { TaskDetailView } from '../../../../src/next/components/TaskDetailView';
import { GatewayError, taskDetail } from '../../../../src/next/server/gateway';
import { assertNavAllowed, requireWorkspace } from '../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminTaskDetailPage({
  params,
}: {
  params: Promise<{ assignmentId: string }>;
}) {
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, '/admin/tasks');
  const { assignmentId } = await params;
  const detail = await taskDetail(assignmentId, { kind: 'admin' }).catch((err) => {
    if (err instanceof GatewayError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  });
  return <TaskDetailView kind="admin" backHref="/admin/tasks" detail={detail} />;
}

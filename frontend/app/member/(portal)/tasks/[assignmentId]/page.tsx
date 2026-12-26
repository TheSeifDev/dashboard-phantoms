import { notFound } from 'next/navigation';
import { TaskDetailView } from '../../../../../src/next/components/TaskDetailView';
import { GatewayError, taskDetail } from '../../../../../src/next/server/gateway';
import { requireWorkspace } from '../../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function MemberTaskDetailPage({
  params,
}: {
  params: Promise<{ assignmentId: string }>;
}) {
  await requireWorkspace('member');
  const { assignmentId } = await params;
  const detail = await taskDetail(assignmentId, { kind: 'member' }).catch((err) => {
    if (err instanceof GatewayError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  });
  return <TaskDetailView kind="member" backHref="/member/tasks" detail={detail} />;
}

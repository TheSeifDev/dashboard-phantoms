import { TaskPage } from '../../../../lib/task-page';
import { notFound } from 'next/navigation';
export default async function Page({ params }: { params: Promise<{ workspace: string; assignmentId: string }> }) {
  const { workspace, assignmentId } = await params;
  if (workspace !== 'member' && workspace !== 'admin') notFound();
  return <TaskPage kind={workspace} assignmentId={assignmentId} />;
}

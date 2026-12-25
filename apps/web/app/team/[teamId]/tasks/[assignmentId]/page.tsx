import { TaskPage } from '../../../../../lib/task-page';
export default async function Page({ params }: { params: Promise<{ teamId: string; assignmentId: string }> }) {
  const { teamId, assignmentId } = await params;
  return <TaskPage kind="team" teamId={teamId} assignmentId={assignmentId} />;
}

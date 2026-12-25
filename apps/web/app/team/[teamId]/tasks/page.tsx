import { TaskList } from '../../../../lib/task-list';
export default async function Page({ params }: { params: Promise<{ teamId: string }> }) {
  return <TaskList kind="team" teamId={(await params).teamId} />;
}

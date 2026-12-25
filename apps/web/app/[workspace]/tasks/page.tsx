import { notFound } from 'next/navigation';
import { TaskList } from '../../../lib/task-list';
export default async function Page({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  if (workspace !== 'member' && workspace !== 'admin') notFound();
  return <TaskList kind={workspace} />;
}

import { ApprovedMainDashboard } from '../../../src/next/components/ApprovedMainDashboard';
import { loadMainDashboardData } from '../../../src/next/server/dashboard-data';
import { assertNavAllowed, requireWorkspace } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminMainDashboardPage() {
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, '/admin/dashboard');
  const data = await loadMainDashboardData();
  const isOwner = workspace.permissions.includes('owner');
  return (
    <ApprovedMainDashboard
      members={data.members}
      tasks={data.tasks}
      notes={data.notes}
      initialYear={data.initialYear}
      serverCairoDate={data.serverCairoDate}
      serverCairoHour={data.serverCairoHour}
      initialContributions={data.initialContributions}
      permissions={{
        tasks: isOwner || workspace.permissions.includes('tasks'),
        members: isOwner || workspace.permissions.includes('members'),
        ranking: isOwner || workspace.permissions.includes('ranking'),
        assistant: isOwner || workspace.permissions.includes('ai_assistant'),
      }}
    />
  );
}

import { ApprovedMainDashboard } from '../../../src/next/components/ApprovedMainDashboard';
import { loadMainDashboardData } from '../../../src/next/server/dashboard-data';
import { dashboardTaskStats, loadCanonicalTasks } from '../../../src/next/server/tasks';
import type { DashboardTaskStats } from '../../../src/next/server/tasks';
import { assertNavAllowed, requireWorkspace } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminMainDashboardPage() {
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, '/admin/dashboard');
  // Legacy `tasks` rows still feed activity/series/history; task *numbers*
  // come from the canonical service shared with /admin/tasks.
  const [data, taskStatsResult] = await Promise.all([
    loadMainDashboardData(),
    loadCanonicalTasks(workspace, { route: '/admin/dashboard' }).then(
      (tasks) => ({ stats: dashboardTaskStats(tasks) as DashboardTaskStats, error: null as string | null }),
      () => ({ stats: null, error: 'TASK_STATS_FAILED' }),
    ),
  ]);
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
      taskStats={taskStatsResult.stats}
      taskStatsError={taskStatsResult.error}
      permissions={{
        tasks: isOwner || workspace.permissions.includes('tasks'),
        members: isOwner || workspace.permissions.includes('members'),
        ranking: isOwner || workspace.permissions.includes('ranking'),
        assistant: isOwner || workspace.permissions.includes('ai_assistant'),
      }}
    />
  );
}

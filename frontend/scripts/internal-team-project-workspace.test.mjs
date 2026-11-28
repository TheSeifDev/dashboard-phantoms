import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const read = (path) => readFileSync(resolve(scriptDir, path), 'utf8');
const access = read('../src/features/teams/access.ts');
const teamPage = read('../src/features/teams/TeamPage.tsx');
const sidebar = read('../src/components/layout/AppSidebar.tsx');
const mainLayout = read('../src/components/layout/MainLayout.tsx');
const overview = read('../src/features/teams/console/OverviewPanel.tsx');
const projectPanels = read('../src/features/teams/console/TeamProjectWorkspacePanels.tsx');
const projectApi = read('../src/features/teams/console/projectApi.ts');
const databaseHelpers = read('../../backend/supabase/tests/database/_helpers.psql');
const workspaceMigration = read('../../backend/supabase/migrations/20261128215732_team_internal_project_workspace.sql');

function sectionTabs() {
  const match = sidebar.match(/const sections:[\s\S]*?= \[([\s\S]*?)\n\s*\];/);
  assert.ok(match, 'Sidebar defines a team section list');
  return [...match[1].matchAll(/tab:\s*'([^']+)'/g)].map((item) => item[1]);
}

test('Internal Team sidebar deep links are gated by the same tab policy as TeamPage', () => {
  const tabs = sectionTabs();
  for (const tab of ['overview', 'projects', 'plan', 'agile', 'tasks', 'evaluations', 'members', 'references']) {
    assert.ok(tabs.includes(tab), `Sidebar includes ${tab} deep link`);
  }
  assert.match(sidebar, /const canOpenTab = \(tab: TeamConsoleTab\) => canAccessTeamConsoleTab\(tab/);
  assert.match(sidebar, /if \(!canOpenTab\(section\.tab\)\) continue/);
  assert.match(sidebar, /\/admin\/teams\/\$\{team\.team_id\}\?tab=\$\{section\.tab\}/);
  assert.match(teamPage, /const tabs = allTabs\.filter\(\(entry\) => canAccessTeamConsoleTab\(entry\.key, teamAccess\)\)/);
  assert.match(access, /if \(tab === 'plan'\) return canAccessTeamFeature\('team_performance', access\)/);
  assert.match(access, /if \(tab === 'projects'\) return canAccessTeamFeature\('team_projects', access\)/);
  assert.match(access, /if \(tab === 'agile'\) return canAccessTeamFeature\('team_projects', access\)/);
  assert.doesNotMatch(access, /if \(tab === 'agile'\)[^\n]*canAccessTeamFeature\('tasks'/);
  assert.match(access, /team_projects: 'dashboard'[\s\S]*team_performance: 'dashboard'/);
  assert.match(mainLayout, /workspaceTeamEntries/);
});

test('team-only permissions stay outside the global permission fixture and global permission RPC allowlist', () => {
  assert.match(databaseHelpers, /unnest\(ARRAY\['dashboard','members','tasks','ranking','notes','announcements','whatsapp','ai_assistant'\]\)/);
  assert.match(databaseHelpers, /'team_projects', 'team_projects' = ANY \(p_enabled\)/);
  assert.match(databaseHelpers, /'team_performance', 'team_performance' = ANY \(p_enabled\)/);
  assert.match(workspaceMigration, /public\.has_team_permission\(p_team_id, 'team_projects'\)/);
  assert.match(workspaceMigration, /public\.has_team_permission\(p_team_id, 'team_performance'\)/);
  assert.doesNotMatch(workspaceMigration, /CREATE OR REPLACE FUNCTION public\.has_admin_permission/);
});

test('deep links remain unnormalized until trusted permissions have loaded', () => {
  assert.match(access, /if \(allowedTabs === null\) return null/);
  assert.match(teamPage, /const normalizedTab = access\.data[\s\S]*?resolveTeamConsoleTab\(requestedTab, accessibleTabKeys\)/);
  assert.match(teamPage, /if \(!access\.data\) return;[\s\S]*?if \(requestedTab === normalizedTab\) return/);
  assert.match(teamPage, /setSearchParams\(next, \{ replace: true \}\)/);
});

test('Overview hides all metrics when none of the viewer-approved data sections is available', () => {
  assert.match(overview, /if \(!data\.can_view_members && !data\.can_view_tasks && !data\.can_view_ranking && !data\.can_view_performance\)/);
  assert.match(overview, /No data sections are available in the overview/);
  assert.match(overview, /data\.can_view_performance \? <PanelShell/);
});

test('seat permissions constraint is expanded before existing assignments receive new keys', () => {
  const dropConstraint = workspaceMigration.indexOf('DROP CONSTRAINT IF EXISTS team_admin_permissions_valid');
  const updateAssignments = workspaceMigration.indexOf('UPDATE public.team_admin_assignments');
  const addConstraint = workspaceMigration.indexOf('ADD CONSTRAINT team_admin_permissions_valid');
  assert.ok(dropConstraint >= 0 && dropConstraint < updateAssignments && updateAssignments < addConstraint,
    'drop the old eight-key check before writes, then add the expanded check');
});

test('Agile and Timeline read the same authorized, team-scoped persisted task records', () => {
  assert.match(projectPanels, /const query = useTeamProjectWorkspace\(teamId, canManageProjects\)/);
  assert.equal((projectPanels.match(/useTeamProjectWorkspace\(teamId, canManageProjects\)/g) ?? []).length, 2,
    'Projects and Agile/Timeline panels share the same team workspace query');
  assert.match(projectPanels, /const tasks = \(query\.data\?\.tasks \?\? \[\]\)\.filter\(\(item\) => item\.project_id === activeProjectId\)/);
  assert.match(projectPanels, /tasks: tasks\.filter\(\(task\) => task\.status === status\)/);
  assert.match(projectPanels, /tasks\.filter\(\(item\) => item\.status !== 'cancelled'\)/);
  assert.match(projectPanels, /Status and dates come from the same task records shown on the Agile board/);
  assert.match(projectApi, /supabase\.rpc\('team_project_workspace_get', \{ p_team_id: teamId \}\)/);
  assert.match(projectApi, /queryKey: \[\.\.\.teamProjectWorkspaceKey\(teamId\), userId\]/);
});

test('internal project workspace cannot expose Web Project payloads through Team RPC', () => {
  for (const key of ['project_tasks', 'project_reports', 'resources']) {
    assert.ok(workspaceMigration.includes(`'${key}', '[]'::JSONB`), `${key} stays empty in the team-console projection`);
  }
  const projectRpcBodies = [];
  for (const name of ['team_project_workspace_get', 'team_project_save', 'team_project_milestone_save', 'team_project_task_save']) {
    const start = workspaceMigration.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
    assert.ok(start >= 0, `${name} exists as a first-class internal project RPC`);
    const end = workspaceMigration.indexOf('$$;', start);
    assert.ok(end > start, `${name} has a complete function body`);
    projectRpcBodies.push(workspaceMigration.slice(start, end));
  }
  assert.doesNotMatch(projectRpcBodies.join('\n'), /public\.(web_projects|web_project_tasks|web_project_members|tasks)\b/);
  assert.doesNotMatch(teamPage, /data\.(project_tasks|project_reports|resources)/);
  assert.match(teamPage, /activeTab === 'projects' && <TeamProjectsPanel/);
  assert.match(teamPage, /<TeamProjectAgileTimelinePanel/);
});

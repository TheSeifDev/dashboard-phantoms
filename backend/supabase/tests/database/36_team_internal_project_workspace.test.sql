BEGIN;
\ir _helpers.psql
SELECT no_plan();

SELECT ok(to_regclass('public.team_projects') IS NOT NULL, 'internal projects have a dedicated table');
SELECT ok(to_regclass('public.team_project_milestones') IS NOT NULL, 'project phases have a dedicated table');
SELECT ok(to_regclass('public.team_project_tasks') IS NOT NULL, 'project tasks have a dedicated table separate from public.tasks');
SELECT ok(NOT has_table_privilege('authenticated', 'public.team_project_tasks', 'SELECT'), 'project records cannot be read directly around the scoped RPC');

SELECT phantoms_test.create_user('iws-owner');
SELECT phantoms_test.grant_admin('iws-owner', 'owner');
SELECT phantoms_test.create_user('iws-project-head');
SELECT phantoms_test.create_user('iws-plan-monitor');
SELECT phantoms_test.create_user('iws-task-only-head');
SELECT phantoms_test.create_user('iws-outsider');
SELECT phantoms_test.create_member('iws-assignee');

INSERT INTO phantoms_test.vars(key,value) VALUES
  ('iws-software',(SELECT id::TEXT FROM public.teams WHERE slug='software')),
  ('iws-hardware',(SELECT id::TEXT FROM public.teams WHERE slug='hardware'));

SELECT phantoms_test.login_as('iws-owner');
SELECT lives_ok($$SELECT public.owner_assign_team_admin(
  phantoms_test.var('iws-software')::UUID, phantoms_test.uid('iws-project-head'), 'head',
  phantoms_test.team_perms('team_projects','tasks'))$$,
  'Owner can grant internal projects and project task permissions to a team Head');
SELECT lives_ok($$SELECT public.owner_assign_team_admin(
  phantoms_test.var('iws-software')::UUID, phantoms_test.uid('iws-plan-monitor'), 'monitor',
  phantoms_test.team_perms('team_performance'))$$,
  'Owner can grant the independent performance permission to a team Monitor');
SELECT lives_ok($$SELECT public.owner_assign_team_admin(
  phantoms_test.var('iws-hardware')::UUID, phantoms_test.uid('iws-task-only-head'), 'head',
  phantoms_test.team_perms('tasks'))$$,
  'Owner can grant task-only access without granting project workspace access');
SELECT lives_ok($$SELECT public.team_add_member(
  phantoms_test.var('iws-software')::UUID, phantoms_test.mid('iws-assignee'))$$,
  'Owner activates the project assignee within the target team');
SELECT lives_ok($$INSERT INTO phantoms_test.vars(key,value)
  SELECT 'iws-hardware-project', public.team_project_save(
    phantoms_test.var('iws-hardware')::UUID, NULL, 'IWS Hardware Project', '',
    'active', 'normal', NULL, NULL)->>'id'$$,
  'Owner creates a project in the second team for cross-scope checks');

RESET ROLE;
SELECT phantoms_test.login_as('iws-project-head');
SELECT is(public.can_manage_team_projects(phantoms_test.var('iws-software')::UUID), TRUE,
  'team_projects permission enables the assigned team workspace');
SELECT is(public.can_manage_team_console(phantoms_test.var('iws-software')::UUID), FALSE,
  'project permission alone does not grant performance-plan access');
SELECT is(public.can_manage_team_projects(phantoms_test.var('iws-hardware')::UUID), FALSE,
  'a project manager cannot access an unassigned team');
SELECT lives_ok($$INSERT INTO phantoms_test.vars(key,value)
  SELECT 'iws-software-project', public.team_project_save(
    phantoms_test.var('iws-software')::UUID, NULL, 'IWS Software Project', 'Isolated workspace',
    'active', 'high', DATE '2026-11-01', DATE '2026-12-15')->>'id'$$,
  'assigned Head creates a real internal project');
SELECT lives_ok($$INSERT INTO phantoms_test.vars(key,value)
  SELECT 'iws-milestone', public.team_project_milestone_save(
    phantoms_test.var('iws-software')::UUID, phantoms_test.var('iws-software-project')::UUID,
    NULL, 'IWS Phase One', 'First phase', 'active', DATE '2026-11-01', DATE '2026-11-20')->>'id'$$,
  'assigned Head creates a dated phase under the same team project');
SELECT throws_ok($$SELECT public.team_project_workspace_get(phantoms_test.var('iws-hardware')::UUID)$$,
  'P0001', 'TEAM_PROJECTS_PERMISSION_REQUIRED', 'project workspace RPC rejects a different team');
SELECT is((public.team_project_workspace_get(phantoms_test.var('iws-software')::UUID)->'projects'->0->>'id'),
  phantoms_test.var('iws-software-project'), 'workspace returns the project created by its authorized Head');

RESET ROLE;
SELECT phantoms_test.login_as('iws-plan-monitor');
SELECT is(public.can_manage_team_console(phantoms_test.var('iws-software')::UUID), TRUE,
  'team_performance permission enables performance management');
SELECT is(public.can_manage_team_projects(phantoms_test.var('iws-software')::UUID), FALSE,
  'performance permission does not grant project workspace access');
SELECT lives_ok($$SELECT public.team_plan_save(phantoms_test.var('iws-software')::UUID,
  'Ship the team plan in weekly increments.')$$,
  'performance Monitor can save the written team plan');
SELECT is(public.team_plan_get(phantoms_test.var('iws-software')::UUID)->>'plan',
  'Ship the team plan in weekly increments.', 'saved team plan is returned in its team scope');
SELECT lives_ok($$SELECT public.owner_team_goal_save(
  phantoms_test.var('iws-software')::UUID, NULL, 'IWS Delivery Goal', 'tasks shipped',
  10, 2, DATE '2026-12-31', 'active')$$,
  'performance Monitor can create a scoped performance goal');
SELECT throws_ok($$SELECT public.team_project_workspace_get(phantoms_test.var('iws-software')::UUID)$$,
  'P0001', 'TEAM_PROJECTS_PERMISSION_REQUIRED', 'performance-only assignment cannot read project data');

RESET ROLE;
SELECT phantoms_test.login_as('iws-task-only-head');
SELECT is(public.has_team_permission(phantoms_test.var('iws-hardware')::UUID, 'tasks'), TRUE,
  'task-only assignment retains its selected task permission');
SELECT is(public.can_manage_team_projects(phantoms_test.var('iws-hardware')::UUID), FALSE,
  'task permission by itself does not imply project permission');
SELECT is(public.can_manage_team_project_tasks(phantoms_test.var('iws-hardware')::UUID), FALSE,
  'project tasks require both project and task permissions');
SELECT throws_ok($$SELECT public.team_project_task_save(
  phantoms_test.var('iws-hardware')::UUID, phantoms_test.var('iws-hardware-project')::UUID,
  NULL, NULL, 'Denied task', '', NULL, 'todo', 'normal', NULL, NULL)$$,
  'P0001', 'TEAM_PROJECT_TASKS_PERMISSION_REQUIRED', 'task-only Head cannot create an internal project task');

RESET ROLE;
SELECT phantoms_test.login_as('iws-project-head');
SELECT lives_ok($$INSERT INTO phantoms_test.vars(key,value)
  SELECT 'iws-task', public.team_project_task_save(
    phantoms_test.var('iws-software')::UUID, phantoms_test.var('iws-software-project')::UUID,
    NULL, phantoms_test.var('iws-milestone')::UUID, 'IWS Shared Agile Timeline Task',
    'Canonical internal project task', phantoms_test.mid('iws-assignee'), 'in_progress', 'high',
    DATE '2026-11-02', DATE '2026-11-18')->>'id'$$,
  'authorized Head creates a project task assigned to an active team member');
SELECT is((public.team_project_workspace_get(phantoms_test.var('iws-software')::UUID)->'tasks'->0->>'id'),
  phantoms_test.var('iws-task'), 'workspace returns the single persisted task record consumed by both views');
SELECT is((public.team_project_workspace_get(phantoms_test.var('iws-software')::UUID)->'tasks'->0->>'status'),
  'in_progress', 'task status used by Agile and Timeline comes from persisted project task data');

RESET ROLE;
SELECT phantoms_test.login_as('iws-owner');
SELECT throws_ok($$SELECT public.team_project_milestone_save(
  phantoms_test.var('iws-hardware')::UUID, phantoms_test.var('iws-software-project')::UUID,
  NULL, 'Cross-team phase', '', 'planned', NULL, NULL)$$,
  'P0001', 'TEAM_PROJECT_NOT_FOUND', 'composite team/project scope rejects a phase attached across teams');
SELECT throws_ok($$SELECT public.team_project_task_save(
  phantoms_test.var('iws-hardware')::UUID, phantoms_test.var('iws-software-project')::UUID,
  NULL, NULL, 'Cross-team task', '', NULL, 'todo', 'normal', NULL, NULL)$$,
  'P0001', 'TEAM_PROJECT_NOT_FOUND', 'project task RPC rejects a project owned by another team');
SELECT is((SELECT count(*)::INTEGER FROM public.tasks WHERE title='IWS Shared Agile Timeline Task'), 0,
  'internal project tasks never enter the global public.tasks table');

SELECT * FROM finish();
ROLLBACK;

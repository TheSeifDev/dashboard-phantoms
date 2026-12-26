BEGIN;
\ir _helpers.psql
SELECT no_plan();
SELECT phantoms_test.create_user('edit-owner');
SELECT phantoms_test.grant_admin('edit-owner','owner');
SELECT phantoms_test.create_member(n,NULL,true) FROM unnest(ARRAY['edit-head','edit-monitor','edit-member','edit-other']) n;
INSERT INTO phantoms_test.vars SELECT 'red',id::text FROM public.teams WHERE slug='software';
INSERT INTO phantoms_test.vars SELECT 'blue',id::text FROM public.teams WHERE slug='hardware';
INSERT INTO public.team_memberships(team_id,member_id,status)
VALUES(phantoms_test.var('red')::uuid,phantoms_test.mid('edit-member'),'active');
INSERT INTO public.team_admin_assignments(team_id,user_id,role,permissions)
VALUES(phantoms_test.var('red')::uuid,phantoms_test.uid('edit-head'),'head',phantoms_test.perms('tasks')),
      (phantoms_test.var('red')::uuid,phantoms_test.uid('edit-monitor'),'monitor',phantoms_test.perms('dashboard'));
SELECT phantoms_test.login_as('edit-head');
INSERT INTO phantoms_test.vars VALUES ('created',public.work_task_command(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','title','Original','points',3,'memberIds',jsonb_build_array(phantoms_test.mid('edit-member'))))::text);
RESET ROLE;
INSERT INTO phantoms_test.vars SELECT 'task',phantoms_test.var('created')::jsonb ->> 'taskId';
SELECT phantoms_test.login_as('edit-member');
SELECT throws_like($$SELECT public.work_edit_task(gen_random_uuid(),'member',NULL,phantoms_test.var('task')::uuid,0,'Changed','',NULL,3)$$,
  '%WORK_FORBIDDEN%','member cannot edit');
RESET ROLE;
SELECT phantoms_test.login_as('edit-monitor');
SELECT throws_like($$SELECT public.work_edit_task(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,phantoms_test.var('task')::uuid,0,'Changed','',NULL,3)$$,
  '%WORK_FORBIDDEN%','monitor without grant cannot edit');
RESET ROLE;
SELECT phantoms_test.login_as('edit-head');
SELECT throws_like($$SELECT public.work_edit_task(gen_random_uuid(),'team',phantoms_test.var('blue')::uuid,phantoms_test.var('task')::uuid,0,'Changed','',NULL,3)$$,
  '%WORK_FORBIDDEN%','cross-team edit denied');
SELECT ok(public.work_edit_task('00000000-0000-4000-8000-000000000071','team',phantoms_test.var('red')::uuid,
  phantoms_test.var('task')::uuid,0,'Changed','Description',NULL,4) IS NOT NULL,'head edits task');
SELECT is((public.work_edit_task('00000000-0000-4000-8000-000000000071','team',phantoms_test.var('red')::uuid,
  phantoms_test.var('task')::uuid,0,'Changed','Description',NULL,4)->>'version')::int,1,'replay returns original version');
SELECT throws_like($$SELECT public.work_edit_task('00000000-0000-4000-8000-000000000071','team',phantoms_test.var('red')::uuid,
  phantoms_test.var('task')::uuid,0,'Different','Description',NULL,4)$$,'%WORK_IDEMPOTENCY_CONFLICT%','changed replay denied');
SELECT throws_like($$SELECT public.work_edit_task(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  phantoms_test.var('task')::uuid,0,'Stale','',NULL,4)$$,'%WORK_VERSION_CONFLICT%','stale edit denied');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.work_task_edits),1,'one immutable audit entry');
SELECT is((SELECT previous_values->>'title' FROM public.work_task_edits LIMIT 1),'Original','previous values preserved');
UPDATE public.team_admin_assignments SET permissions=phantoms_test.perms('dashboard') WHERE user_id=phantoms_test.uid('edit-head');
SELECT phantoms_test.login_as('edit-head');
SELECT throws_like($$SELECT public.work_edit_task('00000000-0000-4000-8000-000000000071','team',phantoms_test.var('red')::uuid,
  phantoms_test.var('task')::uuid,0,'Changed','Description',NULL,4)$$,'%WORK_FORBIDDEN%','revoked grant cannot replay');
RESET ROLE;
SELECT phantoms_test.login_as('edit-owner');
SELECT ok(public.work_edit_task(gen_random_uuid(),'admin',NULL,phantoms_test.var('task')::uuid,1,'Owner edit','',NULL,4)
  IS NOT NULL,'owner edits globally');
RESET ROLE;
SELECT ok(NOT has_function_privilege('anon','public.work_edit_task(uuid,text,uuid,uuid,integer,text,text,timestamptz,integer)','EXECUTE')
  AND NOT has_table_privilege('authenticated','public.work_task_edits','INSERT'),'direct access denied');
SELECT * FROM finish();
ROLLBACK;

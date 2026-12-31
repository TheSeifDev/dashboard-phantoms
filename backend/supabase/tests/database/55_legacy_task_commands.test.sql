-- Legacy compatibility is exercised only against transaction-local synthetic rows.
BEGIN;
\ir _helpers.psql
SELECT no_plan();

SELECT phantoms_test.create_user('legacy-owner');
SELECT phantoms_test.create_user('legacy-admin');
SELECT phantoms_test.create_member(n,NULL,true)
  FROM unnest(ARRAY['legacy-head','legacy-monitor','legacy-member','legacy-other']) n;
SELECT phantoms_test.grant_admin('legacy-owner','owner');
SELECT phantoms_test.grant_admin('legacy-admin','admin',phantoms_test.perms('tasks'));
INSERT INTO phantoms_test.vars SELECT 'red',id::text FROM public.teams WHERE slug='software';
INSERT INTO phantoms_test.vars SELECT 'blue',id::text FROM public.teams WHERE slug='hardware';
INSERT INTO public.team_memberships(team_id,member_id,status)
SELECT phantoms_test.var('red')::uuid,phantoms_test.mid(n),'active'
FROM unnest(ARRAY['legacy-head','legacy-monitor','legacy-member']) n;
INSERT INTO public.team_memberships(team_id,member_id,status)
VALUES (phantoms_test.var('blue')::uuid,phantoms_test.mid('legacy-other'),'active');
INSERT INTO public.team_admin_assignments(team_id,user_id,role,permissions)
VALUES (phantoms_test.var('red')::uuid,phantoms_test.uid('legacy-head'),'head',phantoms_test.perms('tasks')),
       (phantoms_test.var('red')::uuid,phantoms_test.uid('legacy-monitor'),'monitor',phantoms_test.perms('tasks'));
ALTER TABLE public.tasks DISABLE TRIGGER tasks_guard_team_task_mutation;
INSERT INTO public.tasks(title,description,assigned_to,tracking,bonus_points,team_id)
VALUES ('Legacy team command','fixture',jsonb_build_array(phantoms_test.mid('legacy-member')::text),'{}'::jsonb,2,
  phantoms_test.var('red')::uuid);
ALTER TABLE public.tasks ENABLE TRIGGER tasks_guard_team_task_mutation;
INSERT INTO public.tasks(title,description,assigned_to,tracking,bonus_points)
VALUES ('Legacy global command','fixture',jsonb_build_array(phantoms_test.mid('legacy-member')::text),'{}'::jsonb,3);
INSERT INTO phantoms_test.vars SELECT 'team_task',id::text FROM public.tasks WHERE title='Legacy team command';
INSERT INTO phantoms_test.vars SELECT 'global_task',id::text FROM public.tasks WHERE title='Legacy global command';

SELECT ok(has_function_privilege('authenticated','public.work_legacy_task_snapshot_v1(bigint,text,uuid)','EXECUTE')
  AND has_function_privilege('authenticated','public.work_legacy_task_action_v1(uuid,text,uuid,jsonb)','EXECUTE')
  AND NOT has_function_privilege('anon','public.work_legacy_task_snapshot_v1(bigint,text,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.work_legacy_task_action_v1(uuid,text,uuid,jsonb)','EXECUTE'),
  'only authenticated sessions can call legacy task RPCs');

SELECT phantoms_test.login_as('legacy-member');
SELECT throws_like($$SELECT public.work_legacy_task_snapshot_v1(phantoms_test.var('team_task')::bigint,'team',phantoms_test.var('red')::uuid)$$,
  '%WORK_FORBIDDEN%','member cannot open manager editor');
SELECT throws_like($$SELECT public.work_legacy_task_action_v1(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','submit','taskId',phantoms_test.var('team_task'),'note','done'))$$,
  '%WORK_FORBIDDEN%','member cannot submit a team task through wrong workspace');
SELECT is(public.work_legacy_task_action_v1('00000000-0000-4000-8000-000000000551','member',NULL,
  jsonb_build_object('action','submit','taskId',phantoms_test.var('team_task'),'note','synthetic delivery','url','https://example.org/delivery'))
  ->>'action','submit','assigned member can submit their team task');
SELECT is(public.work_legacy_task_action_v1('00000000-0000-4000-8000-000000000551','member',NULL,
  jsonb_build_object('action','submit','taskId',phantoms_test.var('team_task'),'note','synthetic delivery','url','https://example.org/delivery'))
  ->>'action','submit','duplicate submission returns the saved idempotent result');
SELECT throws_like($$SELECT public.work_legacy_task_action_v1(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','submit','taskId',phantoms_test.var('team_task'),'note','duplicate'))$$,
  '%WORK_VERSION_CONFLICT%','a distinct duplicate submission is denied');
RESET ROLE;
SELECT phantoms_test.login_as('legacy-other');
SELECT throws_like($$SELECT public.work_legacy_task_action_v1(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','submit','taskId',phantoms_test.var('global_task'),'memberId',phantoms_test.mid('legacy-member'),'note','forged'))$$,
  '%WORK_FORBIDDEN%','cross-member submission denied despite forged payload identity');
RESET ROLE;

SELECT phantoms_test.login_as('legacy-head');
SELECT ok((public.work_legacy_task_snapshot_v1(phantoms_test.var('team_task')::bigint,'team',phantoms_test.var('red')::uuid)->>'editToken') ~ '^[0-9a-f]{32}$',
  'head can load a scoped edit token');
SELECT throws_like($$SELECT public.work_legacy_task_snapshot_v1(phantoms_test.var('team_task')::bigint,'team',phantoms_test.var('blue')::uuid)$$,
  '%WORK_FORBIDDEN%','head cannot inspect another team');
SELECT throws_like($$SELECT public.work_legacy_task_action_v1(gen_random_uuid(),'team',phantoms_test.var('blue')::uuid,
  jsonb_build_object('action','approve','taskId',phantoms_test.var('team_task'),'memberId',phantoms_test.mid('legacy-member'),'feedback',''))$$,
  '%WORK_FORBIDDEN%','cross-team review denied');
SELECT is(public.work_legacy_task_action_v1(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','revision','taskId',phantoms_test.var('team_task'),'memberId',phantoms_test.mid('legacy-member'),'feedback','Add tests'))
  ->>'action','revision','head can request changes in the authorized team');
RESET ROLE;

SELECT phantoms_test.login_as('legacy-member');
SELECT is(public.work_legacy_task_action_v1(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','submit','taskId',phantoms_test.var('team_task'),'note','resubmitted with tests'))
  ->>'action','submit','member can resubmit after revision');
RESET ROLE;

SELECT phantoms_test.login_as('legacy-monitor');
SELECT is(public.work_legacy_task_action_v1(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','approve','taskId',phantoms_test.var('team_task'),'memberId',phantoms_test.mid('legacy-member'),'feedback',''))
  ->>'action','approve','monitor with tasks permission can approve a team submission');
SELECT throws_like($$SELECT public.work_legacy_task_action_v1(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','approve','taskId',phantoms_test.var('team_task'),'memberId',phantoms_test.mid('legacy-member'),'feedback',''))$$,
  '%WORK_VERSION_CONFLICT%','already reviewed submission cannot be approved twice');
RESET ROLE;

SELECT phantoms_test.login_as('legacy-member');
SELECT is(public.work_legacy_task_action_v1(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','submit','taskId',phantoms_test.var('global_task'),'note','global delivery'))
  ->>'action','submit','member can submit a global task');
RESET ROLE;
SELECT phantoms_test.login_as('legacy-admin');
SELECT is(public.work_legacy_task_action_v1(gen_random_uuid(),'admin',NULL,
  jsonb_build_object('action','approve','taskId',phantoms_test.var('global_task'),'memberId',phantoms_test.mid('legacy-member'),'feedback',''))
  ->>'action','approve','global admin can approve a submitted global task');
SELECT throws_like($$SELECT public.work_legacy_task_action_v1(gen_random_uuid(),'admin',NULL,
  jsonb_build_object('action','approve','taskId',phantoms_test.var('global_task'),'memberId',phantoms_test.mid('legacy-member'),'feedback',''))$$,
  '%WORK_VERSION_CONFLICT%','global approval cannot double-award score');
RESET ROLE;

SELECT phantoms_test.login_as('legacy-owner');
SELECT ok((public.work_legacy_task_snapshot_v1(phantoms_test.var('global_task')::bigint,'admin',NULL)->>'editToken') ~ '^[0-9a-f]{32}$',
  'owner can edit global legacy task');
INSERT INTO phantoms_test.vars VALUES ('edit_token',
  public.work_legacy_task_snapshot_v1(phantoms_test.var('global_task')::bigint,'admin',NULL)->>'editToken');
SELECT is(public.work_legacy_task_action_v1(gen_random_uuid(),'admin',NULL,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('global_task'),'editToken',phantoms_test.var('edit_token'),
    'title','Legacy global edited','description','preserved tracking','bonusPoints',3,
    'deadline',NULL,'assignedTo',jsonb_build_array(phantoms_test.mid('legacy-member'))))
  ->>'action','edit','owner edits metadata without clearing tracking');
SELECT is((SELECT tracking->(phantoms_test.mid('legacy-member')::text)->>'status' FROM public.tasks
  WHERE id=phantoms_test.var('global_task')::bigint),'approved','legacy edit preserves approval history');
SELECT throws_like($$SELECT public.work_legacy_task_action_v1(gen_random_uuid(),'admin',NULL,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('global_task'),'editToken',phantoms_test.var('edit_token'),
    'title','stale overwrite','description','fixture','bonusPoints',3,'deadline',NULL,
    'assignedTo',jsonb_build_array(phantoms_test.mid('legacy-member'))))$$,
  '%WORK_VERSION_CONFLICT%','stale edit cannot overwrite intervening changes');
RESET ROLE;

UPDATE public.team_admin_assignments SET permissions=phantoms_test.perms()
WHERE user_id=phantoms_test.uid('legacy-monitor');
SELECT phantoms_test.login_as('legacy-monitor');
SELECT throws_like($$SELECT public.work_legacy_task_action_v1(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('team_task'),'editToken','00000000000000000000000000000000'))$$,
  '%WORK_FORBIDDEN%','revoked monitor permission denied before edit token validation');
RESET ROLE;

INSERT INTO phantoms_test.vars
SELECT 'stale_session',id::text FROM auth.sessions WHERE user_id=phantoms_test.uid('legacy-member') LIMIT 1;
DELETE FROM auth.sessions WHERE user_id=phantoms_test.uid('legacy-member');
SELECT phantoms_test.login_as('legacy-member');
SELECT set_config('request.jwt.claim.session_id',phantoms_test.var('stale_session'),true);
SELECT set_config('request.jwt.claims',jsonb_set(current_setting('request.jwt.claims')::jsonb,
  '{session_id}',to_jsonb(phantoms_test.var('stale_session')))::text,true);
SELECT set_config('request.jwt.claim',current_setting('request.jwt.claims'),true);
SELECT throws_like($$SELECT public.work_legacy_task_action_v1(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','submit','taskId',phantoms_test.var('global_task'),'note','stale'))$$,
  '%MEMBER_SESSION_REQUIRED%','stale session cannot submit even with a previously assigned task');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;

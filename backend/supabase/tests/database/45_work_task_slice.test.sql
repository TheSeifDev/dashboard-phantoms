BEGIN;
\ir _helpers.psql
SELECT no_plan();
SELECT phantoms_test.create_user('work-owner');
SELECT phantoms_test.create_user('work-admin');
SELECT phantoms_test.grant_admin('work-owner','owner');
SELECT phantoms_test.grant_admin('work-admin','admin',phantoms_test.perms('tasks'));
SELECT phantoms_test.create_member(n,NULL,true) FROM unnest(ARRAY['work-head','work-monitor','work-member','work-other']) n;
INSERT INTO phantoms_test.vars SELECT 'red',id::text FROM public.teams WHERE slug='software';
INSERT INTO phantoms_test.vars SELECT 'blue',id::text FROM public.teams WHERE slug='hardware';
INSERT INTO public.team_memberships(team_id,member_id,status)
VALUES(phantoms_test.var('red')::uuid,phantoms_test.mid('work-member'),'active'),
      (phantoms_test.var('blue')::uuid,phantoms_test.mid('work-other'),'active');
INSERT INTO public.team_admin_assignments(team_id,user_id,role,permissions)
VALUES(phantoms_test.var('red')::uuid,phantoms_test.uid('work-head'),'head',phantoms_test.perms('tasks')),
      (phantoms_test.var('red')::uuid,phantoms_test.uid('work-monitor'),'monitor',phantoms_test.perms('dashboard'));

SELECT ok((SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN
  ('public.work_tasks'::regclass,'public.work_assignments'::regclass,'public.work_submissions'::regclass,
   'public.work_reviews'::regclass,'public.work_domain_events'::regclass,'public.work_performance_events'::regclass,
   'public.work_notification_outbox'::regclass,'public.work_command_receipts'::regclass,'public.work_in_app_notifications'::regclass)),
  'all new tables have RLS enabled');
SELECT ok(NOT has_table_privilege('authenticated','public.work_assignments','INSERT')
  AND NOT has_table_privilege('authenticated','public.work_notification_outbox','SELECT'), 'direct writes and outbox reads denied');
SELECT ok(NOT has_function_privilege('authenticated','public.work_outbox_claim(integer)','EXECUTE')
  AND has_function_privilege('service_role','public.work_outbox_claim(integer)','EXECUTE'), 'worker RPC is service-only');

SELECT phantoms_test.login_as('work-head');
INSERT INTO phantoms_test.vars VALUES ('create',public.work_task_command(
  '00000000-0000-4000-8000-000000000001','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','title','Fixture','points',3,'memberIds',jsonb_build_array(phantoms_test.mid('work-member'))))::text);
SELECT is(public.work_task_command('00000000-0000-4000-8000-000000000001','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','title','Fixture','points',3,'memberIds',jsonb_build_array(phantoms_test.mid('work-member'))))::text,
  phantoms_test.var('create'),'create replay returns the original response');
SELECT throws_like($$SELECT public.work_task_command('00000000-0000-4000-8000-000000000001','team',phantoms_test.var('red')::uuid,
  '{"action":"create","title":"changed","points":1,"memberIds":[1]}'::jsonb)$$,'%WORK_IDEMPOTENCY_CONFLICT%','key reuse with changed payload denied');
SELECT throws_like($$SELECT public.work_task_command(gen_random_uuid(),'team',phantoms_test.var('blue')::uuid,
  jsonb_build_object('action','create','title','Other','points',0,'memberIds',jsonb_build_array(phantoms_test.mid('work-other'))))$$,
  '%WORK_FORBIDDEN%','head cannot create in another team');
SELECT throws_like($$SELECT public.work_task_command(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','title','Invalid targets','points',0,
    'memberIds',jsonb_build_array(phantoms_test.mid('work-member'),phantoms_test.mid('work-other'))))$$,
  '%WORK_INVALID_TARGETS%','cross-team target rolls back the whole creation');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.work_tasks),1,'failed creation left no task');
INSERT INTO phantoms_test.vars SELECT 'assignment',id::text FROM public.work_assignments
  WHERE task_id=(phantoms_test.var('create')::jsonb ->> 'taskId')::uuid;
SELECT is((SELECT count(*)::int FROM public.work_notification_outbox),3,'creation emits three channel jobs once');
SELECT phantoms_test.login_as('work-other');
SELECT throws_like($$SELECT public.work_task_detail(phantoms_test.var('assignment')::uuid,'member',NULL)$$,
  '%WORK_FORBIDDEN%','cross-member read denied');
RESET ROLE;
SELECT phantoms_test.login_as('work-member');
SELECT ok(public.work_task_detail(phantoms_test.var('assignment')::uuid,'member',NULL) IS NOT NULL,'member reads own assignment');
INSERT INTO phantoms_test.vars VALUES ('submit',public.work_task_command('00000000-0000-4000-8000-000000000002','member',NULL,
  jsonb_build_object('action','submit','assignmentId',phantoms_test.var('assignment'),'expectedVersion',0,'note','Ready'))::text);
SELECT is(public.work_task_command('00000000-0000-4000-8000-000000000002','member',NULL,
  jsonb_build_object('action','submit','assignmentId',phantoms_test.var('assignment'),'expectedVersion',0,'note','Ready'))::text,
  phantoms_test.var('submit'),'duplicate submission returns original response');
SELECT throws_like($$SELECT public.work_task_command(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','submit','assignmentId',phantoms_test.var('assignment'),'expectedVersion',0,'note','Again'))$$,
  '%WORK_VERSION_CONFLICT%','stale submission denied');
RESET ROLE;
INSERT INTO phantoms_test.vars SELECT 'submission',id::text FROM public.work_submissions WHERE assignment_id=phantoms_test.var('assignment')::uuid;
SELECT phantoms_test.login_as('work-monitor');
SELECT throws_like($$SELECT public.work_task_detail(phantoms_test.var('assignment')::uuid,'team',phantoms_test.var('red')::uuid)$$,
  '%WORK_FORBIDDEN%','monitor without tasks grant denied team read');
RESET ROLE;
UPDATE public.team_admin_assignments SET permissions=phantoms_test.perms('tasks') WHERE user_id=phantoms_test.uid('work-monitor');
SELECT phantoms_test.login_as('work-monitor');
SELECT ok(public.work_task_detail(phantoms_test.var('assignment')::uuid,'team',phantoms_test.var('red')::uuid) IS NOT NULL,'monitor with grant reads team task');
SELECT ok(public.work_task_command(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','review','assignmentId',phantoms_test.var('assignment'),'expectedVersion',1,
    'submissionId',phantoms_test.var('submission'),'decision','revision_requested','feedback','Improve')) IS NOT NULL,'monitor requests revision');
RESET ROLE;
SELECT phantoms_test.login_as('work-member');
SELECT ok(public.work_task_command(gen_random_uuid(),'member',NULL,jsonb_build_object('action','submit',
  'assignmentId',phantoms_test.var('assignment'),'expectedVersion',2,'note','Updated')) IS NOT NULL,'member resubmits');
RESET ROLE;
INSERT INTO phantoms_test.vars SELECT 'latest',id::text FROM public.work_submissions
  WHERE assignment_id=phantoms_test.var('assignment')::uuid AND version=3;
SELECT phantoms_test.login_as('work-admin');
SELECT ok(public.work_task_command(gen_random_uuid(),'admin',NULL,jsonb_build_object('action','review',
  'assignmentId',phantoms_test.var('assignment'),'expectedVersion',3,'submissionId',phantoms_test.var('latest'),
  'decision','approved')) IS NOT NULL,'admin with tasks grant approves');
RESET ROLE;
SELECT phantoms_test.login_as('work-owner');
SELECT ok(public.work_task_detail(phantoms_test.var('assignment')::uuid,'admin',NULL) IS NOT NULL,'owner reads global task');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.work_submissions),2,'submission history retained');
SELECT is((SELECT count(*)::int FROM public.work_reviews),2,'review history retained');
SELECT is((SELECT count(*)::int FROM public.work_performance_events),1,'approval credited exactly once');
SELECT is((SELECT count(*)::int FROM public.work_domain_events),5,'all transitions emitted');
SELECT is((SELECT count(*)::int FROM public.work_notification_outbox),15,'outbox rows committed with events');
SELECT ok((SELECT count(*) FROM public.work_outbox_claim(100))=15,'worker claims jobs');
INSERT INTO phantoms_test.vars SELECT 'job',id::text FROM public.work_notification_outbox WHERE channel='in_app' LIMIT 1;
INSERT INTO phantoms_test.vars SELECT 'lease',lease_token::text FROM public.work_notification_outbox WHERE id=phantoms_test.var('job')::uuid;
SELECT ok(public.work_deliver_in_app(phantoms_test.var('job')::uuid,phantoms_test.var('lease')::uuid),'in-app delivery succeeds');
SELECT ok(public.work_deliver_in_app(phantoms_test.var('job')::uuid,phantoms_test.var('lease')::uuid),'in-app delivery is idempotent');
SELECT ok(public.work_outbox_finish(phantoms_test.var('job')::uuid,phantoms_test.var('lease')::uuid,'temporary failure'),'failure recorded independently');
SELECT is((SELECT count(*)::int FROM public.work_in_app_notifications),1,'no duplicate in-app notification');
SELECT is((SELECT status FROM public.work_notification_outbox WHERE id=phantoms_test.var('job')::uuid),'failed','failure status recorded');
UPDATE public.work_notification_outbox SET available_at=now() WHERE id=phantoms_test.var('job')::uuid;
SELECT ok((SELECT count(*) FROM public.work_outbox_claim(100))=1,'failed job can be retried');
SELECT is((SELECT attempts FROM public.work_notification_outbox WHERE id=phantoms_test.var('job')::uuid),2,'retry increments attempts');
UPDATE public.team_admin_assignments SET permissions=phantoms_test.perms() WHERE user_id=phantoms_test.uid('work-head');
SELECT phantoms_test.login_as('work-head');
SELECT throws_like($$SELECT public.work_task_detail(phantoms_test.var('assignment')::uuid,'team',phantoms_test.var('red')::uuid)$$,
  '%WORK_FORBIDDEN%','revoked grant denied');
RESET ROLE;
UPDATE public.team_memberships SET status='removed'
  WHERE team_id=phantoms_test.var('red')::uuid AND member_id=phantoms_test.mid('work-member');
SELECT phantoms_test.login_as('work-member');
SELECT throws_like($$SELECT public.work_task_detail(phantoms_test.var('assignment')::uuid,'member',NULL)$$,
  '%WORK_FORBIDDEN%','removed member cannot read the team assignment');
RESET ROLE;
SELECT phantoms_test.login_as('work-admin');
INSERT INTO phantoms_test.vars VALUES ('revoked_session',current_setting('request.jwt.claim.session_id'));
RESET ROLE;
DELETE FROM auth.sessions WHERE id=phantoms_test.var('revoked_session')::uuid;
SELECT phantoms_test.login_as('work-admin');
SELECT set_config('request.jwt.claim.session_id',phantoms_test.var('revoked_session'),true);
SELECT set_config('request.jwt.claims',jsonb_set(current_setting('request.jwt.claims')::jsonb,'{session_id}',
  to_jsonb(phantoms_test.var('revoked_session')))::text,true);
SELECT set_config('request.jwt.claim',current_setting('request.jwt.claims'),true);
SELECT throws_like($$SELECT public.work_task_detail(phantoms_test.var('assignment')::uuid,'admin',NULL)$$,
  '%MEMBER_SESSION_REQUIRED%','revoked admin session cannot read');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

BEGIN;
\ir _helpers.psql
SELECT no_plan();
SELECT phantoms_test.create_user('outbox-owner');
SELECT phantoms_test.grant_admin('outbox-owner','owner');
SELECT phantoms_test.create_member('outbox-member',NULL,true);
SELECT phantoms_test.login_as('outbox-owner');
INSERT INTO phantoms_test.vars VALUES ('task', public.work_task_command(
  gen_random_uuid(),'admin',NULL,jsonb_build_object('action','create','title','Outbox fixture',
    'points',5,'memberIds',jsonb_build_array(phantoms_test.mid('outbox-member'))))::text);
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.work_notification_outbox),3,'one job per channel created atomically');
SELECT is((SELECT count(DISTINCT dedup_key)::int FROM public.work_notification_outbox),3,'dedup keys unique');
INSERT INTO phantoms_test.vars SELECT 'initial',j::text FROM public.work_outbox_claim(100) j
  WHERE j->>'channel'='in_app';
SELECT ok(public.work_deliver_in_app((phantoms_test.var('initial')::jsonb->>'id')::uuid,
  (phantoms_test.var('initial')::jsonb->>'leaseToken')::uuid),'in-app delivery succeeds');
SELECT ok(public.work_deliver_in_app((phantoms_test.var('initial')::jsonb->>'id')::uuid,
  (phantoms_test.var('initial')::jsonb->>'leaseToken')::uuid),'in-app replay succeeds');
SELECT is((SELECT count(*)::int FROM public.work_in_app_notifications),1,'in-app replay does not duplicate');
UPDATE public.work_notification_outbox SET lease_until=now()-interval '1 second'
  WHERE id=(phantoms_test.var('initial')::jsonb->>'id')::uuid;
INSERT INTO phantoms_test.vars SELECT 'reclaimed',j::text FROM public.work_outbox_claim(100) j
  WHERE j->>'channel'='in_app';
SELECT is((phantoms_test.var('reclaimed')::jsonb->>'attempts')::int,2,'expired lease is reclaimed');
SELECT ok(NOT public.work_outbox_finish((phantoms_test.var('initial')::jsonb->>'id')::uuid,
  (phantoms_test.var('initial')::jsonb->>'leaseToken')::uuid,NULL),'old lease cannot finish');
SELECT ok(public.work_outbox_finish((phantoms_test.var('reclaimed')::jsonb->>'id')::uuid,
  (phantoms_test.var('reclaimed')::jsonb->>'leaseToken')::uuid,'IN_APP_DELIVERY_FAILED'),'failure recorded');
SELECT ok((SELECT status='failed' AND available_at>now() FROM public.work_notification_outbox
  WHERE id=(phantoms_test.var('initial')::jsonb->>'id')::uuid),'failure schedules backoff');
UPDATE public.work_notification_outbox SET attempts=4,available_at=now()
  WHERE id=(phantoms_test.var('initial')::jsonb->>'id')::uuid;
INSERT INTO phantoms_test.vars SELECT 'final',j::text FROM public.work_outbox_claim(100) j
  WHERE j->>'channel'='in_app';
SELECT ok(public.work_outbox_finish((phantoms_test.var('final')::jsonb->>'id')::uuid,
  (phantoms_test.var('final')::jsonb->>'leaseToken')::uuid,'IN_APP_DELIVERY_FAILED'),'final failure recorded');
UPDATE public.work_notification_outbox SET available_at=now()
  WHERE id=(phantoms_test.var('initial')::jsonb->>'id')::uuid;
SELECT is((SELECT count(*)::int FROM public.work_outbox_claim(100) j WHERE j->>'channel'='in_app'),0,
  'five failed attempts are terminal');
SELECT is((SELECT count(*)::int FROM public.work_tasks WHERE id=(phantoms_test.var('task')::jsonb->>'taskId')::uuid),1,
  'notification failures leave task committed within the transaction');
SELECT ok(NOT has_function_privilege('authenticated','public.work_outbox_finish(uuid,uuid,text)','EXECUTE'),
  'clients cannot acknowledge delivery');
SELECT * FROM finish();
ROLLBACK;

BEGIN;
\ir _helpers.psql
SELECT no_plan();

SELECT phantoms_test.create_user('v2-owner');
SELECT phantoms_test.grant_admin('v2-owner','owner');
SELECT phantoms_test.create_user('v2-admin');
SELECT phantoms_test.grant_admin('v2-admin','admin',phantoms_test.perms('tasks','ranking'));
SELECT phantoms_test.create_user('v2-head');
SELECT phantoms_test.create_user('v2-monitor');
SELECT phantoms_test.create_member(n,NULL,true)
  FROM unnest(ARRAY['v2-member-one','v2-member-two','v2-collaborator','v2-other-team']) n;
INSERT INTO phantoms_test.vars SELECT 'red',id::text FROM public.teams WHERE slug='software';
INSERT INTO phantoms_test.vars SELECT 'blue',id::text FROM public.teams WHERE slug='hardware';
INSERT INTO public.team_memberships(team_id,member_id,status)
VALUES (phantoms_test.var('red')::uuid,phantoms_test.mid('v2-member-one'),'active'),
       (phantoms_test.var('red')::uuid,phantoms_test.mid('v2-member-two'),'active'),
       (phantoms_test.var('red')::uuid,phantoms_test.mid('v2-collaborator'),'active'),
       (phantoms_test.var('blue')::uuid,phantoms_test.mid('v2-other-team'),'active');
-- This transaction-local legacy row models pre-RPC data; production guard behavior stays unchanged.
ALTER TABLE public.tasks DISABLE TRIGGER tasks_guard_team_task_mutation;
INSERT INTO public.tasks(title,team_id,assigned_to,tracking)
VALUES ('V2 legacy rejected fixture',phantoms_test.var('red')::uuid,
  jsonb_build_array(phantoms_test.mid('v2-member-one')),
  jsonb_build_object(phantoms_test.mid('v2-member-one')::text,jsonb_build_object('status','rejected')));
INSERT INTO public.tasks(title,team_id,assigned_to,tracking)
VALUES ('V2 legacy unknown fixture',phantoms_test.var('red')::uuid,
  jsonb_build_array(phantoms_test.mid('v2-member-one')),
  jsonb_build_object(phantoms_test.mid('v2-member-one')::text,jsonb_build_object('status','future_tracking_state')));
ALTER TABLE public.tasks ENABLE TRIGGER tasks_guard_team_task_mutation;
INSERT INTO phantoms_test.vars SELECT 'legacy_rejected_task',id::text FROM public.tasks
  WHERE title='V2 legacy rejected fixture';
INSERT INTO phantoms_test.vars SELECT 'legacy_unknown_task',id::text FROM public.tasks
  WHERE title='V2 legacy unknown fixture';
INSERT INTO public.team_admin_assignments(team_id,user_id,role,permissions)
VALUES (phantoms_test.var('red')::uuid,phantoms_test.uid('v2-head'),'head',phantoms_test.perms('tasks')),
       (phantoms_test.var('red')::uuid,phantoms_test.uid('v2-monitor'),'monitor',phantoms_test.perms('ranking'));

SELECT ok((SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN
  ('public.work_tasks'::regclass,'public.work_assignments'::regclass,'public.work_submissions'::regclass,
   'public.work_reviews'::regclass,'public.work_domain_events'::regclass,'public.work_performance_events'::regclass,
   'public.work_task_collaborators'::regclass,'public.work_task_reviewers'::regclass,'public.work_task_audit'::regclass,
   'public.work_legacy_command_receipts'::regclass,'public.work_command_receipts'::regclass)),
  'all work-task v2 data surfaces keep RLS enabled');
SELECT ok(NOT has_table_privilege('authenticated','public.work_tasks','UPDATE')
  AND NOT has_table_privilege('authenticated','public.work_task_collaborators','INSERT')
  AND NOT has_table_privilege('authenticated','public.work_task_reviewers','SELECT')
  AND NOT has_table_privilege('authenticated','public.work_task_audit','SELECT')
  AND NOT has_table_privilege('authenticated','public.work_legacy_command_receipts','SELECT')
  AND NOT has_table_privilege('authenticated','public.work_command_receipts','SELECT')
  AND NOT has_table_privilege('authenticated','public.work_command_receipts','INSERT')
  AND NOT has_table_privilege('authenticated','public.work_legacy_command_receipts','INSERT'),
  'direct table access remains revoked');
SELECT ok(has_function_privilege('authenticated','public.work_task_action_v2(uuid,text,uuid,jsonb)','EXECUTE')
  AND has_function_privilege('authenticated','public.work_task_targets_v2(text,uuid)','EXECUTE')
  AND has_function_privilege('authenticated','public.work_performance_ranking_v2(text,uuid)','EXECUTE')
  AND has_function_privilege('authenticated','public.work_canonical_task_assignments_v2(text,uuid)','EXECUTE')
  AND has_function_privilege('authenticated','public.work_task_detail_v2(uuid,text,uuid)','EXECUTE')
  AND has_function_privilege('authenticated','public.work_task_command(uuid,text,uuid,jsonb)','EXECUTE')
  AND has_function_privilege('authenticated','public.work_edit_task(uuid,text,uuid,uuid,integer,text,text,timestamptz,integer)','EXECUTE')
  AND NOT has_function_privilege('anon','public.work_task_action_v2(uuid,text,uuid,jsonb)','EXECUTE'),
  'only authenticated users execute the v2 RPC surface');
SELECT ok((SELECT count(*)::int FROM pg_trigger WHERE tgrelid='public.work_performance_events'::regclass
  AND NOT tgisinternal)>=2 AND (SELECT count(*)::int FROM pg_trigger WHERE tgrelid='public.work_task_audit'::regclass
  AND NOT tgisinternal)>=2 AND (SELECT count(*)::int FROM pg_trigger
  WHERE tgrelid='public.work_command_receipts'::regclass AND NOT tgisinternal)>=2,
  'command receipts, performance and task audit histories are append-only');
SELECT has_column('public','work_domain_events','actor_id',
  'new domain events have an actor attribution column while historic rows remain nullable');

-- A monitor without the tasks capability is not a task manager.
SELECT phantoms_test.login_as('v2-monitor');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','team','title','forbidden','points',1,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))$$,
  '%WORK_FORBIDDEN%','monitor without tasks permission cannot create');
SELECT ok((public.work_performance_ranking_v2('team',phantoms_test.var('red')::uuid)->'ranking') @>
  jsonb_build_array(jsonb_build_object('memberId',phantoms_test.mid('v2-member-one'))),
  'monitor with ranking-only permission can read team ranking');
RESET ROLE;

-- A team head creates a member-scoped task with several assignees, a collaborator,
-- a reviewer selected by Auth UUID, and a valid allow-listed reference.
SELECT phantoms_test.login_as('v2-head');
INSERT INTO phantoms_test.vars VALUES ('targets',public.work_task_targets_v2('team',phantoms_test.var('red')::uuid)::text);
SELECT ok((phantoms_test.var('targets')::jsonb->'members') @> jsonb_build_array(
  jsonb_build_object('id',phantoms_test.mid('v2-member-one'),'name','Test v2-member-one'))
  AND NOT (phantoms_test.var('targets')::jsonb->'members' @> jsonb_build_array(
  jsonb_build_object('id',phantoms_test.mid('v2-other-team'),'name','Test v2-other-team'))),
  'team targets contain only active members inside the selected team');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','team','title','bad reference','points',1,
   'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one')),
   'reference',jsonb_build_object('kind','url','url','javascript:alert(1)')))$$,
  '%WORK_INVALID_REFERENCE%','unsafe reference URLs are rejected server-side');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','team','title','missing kind','points',1,
   'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one')),
   'reference',jsonb_build_object('url','https://example.org/brief')))$$,
  '%WORK_INVALID_REFERENCE%','reference objects must explicitly include an allow-listed kind');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','members','title','tampered','points',1,
   'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'),phantoms_test.mid('v2-other-team'))))$$,
  '%WORK_INVALID_TARGETS%','cross-team member IDs are rejected and creation rolls back');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','members','title','bad reviewer','points',1,
   'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one')),
   'reviewerIds',jsonb_build_array(phantoms_test.uid('v2-monitor'))))$$,
  '%WORK_INVALID_REVIEWERS%','client cannot assign a reviewer outside the server-authorized target set');
INSERT INTO phantoms_test.vars VALUES ('created',public.work_task_action_v2(
  '00000000-0000-4000-8000-000000000541','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','members','title','V2 multi-target','description','task detail',
    'points',4,'priority','high','category','delivery','bonus',5,'minus',2,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'),phantoms_test.mid('v2-member-two')),
    'collaboratorIds',jsonb_build_array(phantoms_test.mid('v2-collaborator'),phantoms_test.mid('v2-member-two')),
    'reviewerIds',jsonb_build_array(phantoms_test.uid('v2-admin'),phantoms_test.uid('v2-owner')),
    'reference',jsonb_build_object('kind','github','url','https://github.com/example/project','label','source')))::text);
SELECT is(public.work_task_action_v2('00000000-0000-4000-8000-000000000541','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','members','title','V2 multi-target','description','task detail',
    'points',4,'priority','high','category','delivery','bonus',5,'minus',2,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'),phantoms_test.mid('v2-member-two')),
    'collaboratorIds',jsonb_build_array(phantoms_test.mid('v2-collaborator'),phantoms_test.mid('v2-member-two')),
    'reviewerIds',jsonb_build_array(phantoms_test.uid('v2-admin'),phantoms_test.uid('v2-owner')),
    'reference',jsonb_build_object('kind','github','url','https://github.com/example/project','label','source')))::text,
  phantoms_test.var('created'),'create replay returns the identical saved response');
SELECT throws_like($$SELECT public.work_task_action_v2('00000000-0000-4000-8000-000000000541','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','members','title','changed','points',4,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))$$,
  '%WORK_IDEMPOTENCY_CONFLICT%','request key cannot replay different data');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('blue')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('created')::jsonb->>'taskId','expectedVersion',0,'title','tamper'))$$,
  '%WORK_FORBIDDEN%','cross-team task edit denied');
RESET ROLE;
INSERT INTO phantoms_test.vars SELECT 'task',phantoms_test.var('created')::jsonb->>'taskId';
INSERT INTO phantoms_test.vars SELECT 'assignment_one',id::text FROM public.work_assignments
  WHERE task_id=phantoms_test.var('task')::uuid AND member_id=phantoms_test.mid('v2-member-one');
INSERT INTO phantoms_test.vars SELECT 'assignment_two',id::text FROM public.work_assignments
  WHERE task_id=phantoms_test.var('task')::uuid AND member_id=phantoms_test.mid('v2-member-two');
SELECT ok((SELECT updated_at IS NOT NULL AND updated_at=created_at FROM public.work_tasks
  WHERE id=phantoms_test.var('task')::uuid),
  'new canonical tasks receive a server-managed task timestamp');
SELECT phantoms_test.login_as('v2-head');
SELECT ok(EXISTS (SELECT 1 FROM public.work_canonical_task_assignments_v2('team',phantoms_test.var('red')::uuid) c
  WHERE c->>'taskId'=phantoms_test.var('task')
    AND (c->>'taskUpdatedAt')::timestamptz=(c->>'createdAt')::timestamptz),
  'canonical taskUpdatedAt reports task-level creation time rather than submission activity');
INSERT INTO phantoms_test.vars VALUES ('reassign_task',public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','members','title','Reassignment fixture','points',1,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'),phantoms_test.mid('v2-member-two'))))::text);
INSERT INTO phantoms_test.vars SELECT 'reassign_task_id',phantoms_test.var('reassign_task')::jsonb->>'taskId';
SELECT ok(public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('reassign_task_id'),'expectedVersion',0,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one')))) IS NOT NULL,
  'task edit removes an assignee by preserving a cancelled assignment row');
RESET ROLE;
SELECT ok((SELECT updated_at>created_at FROM public.work_tasks WHERE id=phantoms_test.var('reassign_task_id')::uuid),
  'task edits advance the server-managed task timestamp');
SELECT phantoms_test.login_as('v2-head');
SELECT ok(EXISTS (SELECT 1 FROM public.work_canonical_task_assignments_v2('team',phantoms_test.var('red')::uuid) c
  WHERE c->>'taskId'=phantoms_test.var('reassign_task_id')
    AND (c->>'taskUpdatedAt')::timestamptz>(c->>'createdAt')::timestamptz),
  'authorized canonical projection exposes the edited task timestamp');
SELECT ok(EXISTS (SELECT 1 FROM public.work_canonical_task_assignments_v2('team',phantoms_test.var('red')::uuid) c
  WHERE c->>'taskId'=phantoms_test.var('reassign_task_id') AND c->>'state'='cancelled'
    AND (c->>'memberId')::bigint=phantoms_test.mid('v2-member-two')),
  'authorized canonical projection retains cancelled assignments');
RESET ROLE;
SELECT is((SELECT state FROM public.work_assignments WHERE task_id=phantoms_test.var('reassign_task_id')::uuid
  AND member_id=phantoms_test.mid('v2-member-two')),'cancelled','removed assignment remains in the history as cancelled');
SELECT phantoms_test.login_as('v2-head');
SELECT ok(public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('reassign_task_id'),'expectedVersion',1,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'),phantoms_test.mid('v2-collaborator')))) IS NOT NULL,
  'task edit can add a new assignee before a submission exists');
SELECT ok(public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('reassign_task_id'),'expectedVersion',2,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'),phantoms_test.mid('v2-member-two')))) IS NOT NULL,
  'task edit can reactivate a cancelled assignee without deleting prior events');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.work_assignments WHERE task_id=phantoms_test.var('reassign_task_id')::uuid
  AND state<>'cancelled'),2,'reassignment ends with exactly the requested active assignees');
SELECT is((SELECT count(*)::int FROM public.work_domain_events e JOIN public.work_assignments a ON a.id=e.assignment_id
  WHERE a.task_id=phantoms_test.var('reassign_task_id')::uuid AND a.member_id=phantoms_test.mid('v2-member-two')
    AND e.type IN ('task_assigned','task_reassigned')),3,'remove/reactivate transitions are retained as append-only assignment events');
SELECT ok(EXISTS (SELECT 1 FROM public.work_domain_events e JOIN public.work_assignments a ON a.id=e.assignment_id
  WHERE a.task_id=phantoms_test.var('reassign_task_id')::uuid AND e.actor_id=phantoms_test.uid('v2-head')),
  'new immutable domain events record the authenticated actor without fabricating old attribution');
SELECT phantoms_test.login_as('v2-head');
INSERT INTO phantoms_test.vars VALUES ('started_task',public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','team','title','Started assignment fixture','points',1,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))::text);
INSERT INTO phantoms_test.vars SELECT 'started_task_id',phantoms_test.var('started_task')::jsonb->>'taskId';
RESET ROLE;
INSERT INTO phantoms_test.vars SELECT 'started_assignment_id',id::text FROM public.work_assignments
  WHERE task_id=phantoms_test.var('started_task_id')::uuid AND member_id=phantoms_test.mid('v2-member-one');
SELECT phantoms_test.login_as('v2-member-one');
SELECT ok(public.work_task_action_v2(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','start','assignmentId',phantoms_test.var('started_assignment_id'),'expectedVersion',0)) IS NOT NULL,
  'assignee starts work before the roster freeze');
RESET ROLE;
SELECT phantoms_test.login_as('v2-head');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('started_task_id'),'expectedVersion',0,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-two'))))$$,
  '%WORK_ASSIGNMENTS_FROZEN%','roster cannot be rewritten after task_started even before first submission');
INSERT INTO phantoms_test.vars VALUES ('move_task',public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','team','title','Movable fixture','points',1,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))::text);
INSERT INTO phantoms_test.vars SELECT 'move_task_id',phantoms_test.var('move_task')::jsonb->>'taskId';
RESET ROLE;
SELECT phantoms_test.login_as('v2-admin');
SELECT ok(public.work_task_action_v2(gen_random_uuid(),'admin',NULL,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('move_task_id'),'expectedVersion',0,
    'teamId',phantoms_test.var('blue')::uuid,'scope','team',
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-other-team')),'collaboratorIds','[]'::jsonb,'reviewerIds','[]'::jsonb)) IS NOT NULL,
  'global task admin can move a task and reassign it to an active member of the destination team');
RESET ROLE;
SELECT is((SELECT team_id FROM public.work_tasks WHERE id=phantoms_test.var('move_task_id')::uuid),phantoms_test.var('blue')::uuid,
  'teamId edit changes the task scope after destination authorization');
SELECT is((SELECT state FROM public.work_assignments WHERE task_id=phantoms_test.var('move_task_id')::uuid
  AND member_id=phantoms_test.mid('v2-member-one')),'cancelled','previous-team assignment is retained as cancelled');
SELECT is((SELECT count(*)::int FROM public.work_assignments WHERE task_id=phantoms_test.var('move_task_id')::uuid
  AND member_id=phantoms_test.mid('v2-other-team') AND state='assigned'),1,'destination team assignment is validated and inserted');
SELECT is((SELECT count(*)::int FROM public.work_assignments WHERE task_id=phantoms_test.var('task')::uuid),2,
  'multiple assignments are created atomically');
SELECT is((SELECT count(*)::int FROM public.work_task_collaborators WHERE task_id=phantoms_test.var('task')::uuid),2,
  'collaborator IDs are persisted in their own scoped relation');
SELECT is((SELECT count(*)::int FROM public.work_task_reviewers WHERE task_id=phantoms_test.var('task')::uuid),2,
  'multiple reviewer UUIDs are persisted only after server-side eligibility validation');
SELECT ok(NOT (phantoms_test.var('targets')::jsonb::text ILIKE '%@%'),
  'reviewer target response contains no email or Auth metadata');
SELECT phantoms_test.login_as('v2-member-one');
SELECT is((SELECT c->>'state' FROM public.work_canonical_task_assignments_v2('member',NULL) c
  WHERE c->>'taskId'='legacy:'||phantoms_test.var('legacy_rejected_task')),'rejected',
  'legacy rejected tracking status remains terminal rejected in canonical assignments');
SELECT is((SELECT c->>'state' FROM public.work_canonical_task_assignments_v2('member',NULL) c
  WHERE c->>'taskId'='legacy:'||phantoms_test.var('legacy_unknown_task')),'unknown',
  'unknown legacy tracking states remain visible as unknown rather than being rewritten as assigned');
SELECT throws_like($$SELECT public.work_canonical_task_assignments_v2('team',phantoms_test.var('red')::uuid)$$,
  '%WORK_FORBIDDEN%','unrelated member cannot enumerate another team canonical task projection');
RESET ROLE;

-- Team-head edit is versioned and audited; stale edit and unsafe reference fail.
SELECT phantoms_test.login_as('v2-head');
INSERT INTO phantoms_test.vars VALUES ('edit1',public.work_task_action_v2(
  '00000000-0000-4000-8000-000000000542','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('task'),'expectedVersion',0,'description','edited details',
    'reference',jsonb_build_object('kind','url','url','https://docs.example.org/brief')))::text);
SELECT is(public.work_task_action_v2('00000000-0000-4000-8000-000000000542','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('task'),'expectedVersion',0,'description','edited details',
    'reference',jsonb_build_object('kind','url','url','https://docs.example.org/brief')))::text,
  phantoms_test.var('edit1'),'edit replay returns the original response');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('task'),'expectedVersion',0,'title','stale'))$$,
  '%WORK_VERSION_CONFLICT%','stale task edit is rejected');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('task'),'expectedVersion',1,
    'reference',jsonb_build_object('kind','figma','url','https://evil.example/design')))$$,
  '%WORK_INVALID_REFERENCE%','Figma references are pinned to the official host');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.work_task_edits WHERE task_id=phantoms_test.var('task')::uuid),1,
  'one append-only edit row records the metadata change');
SELECT is((SELECT previous_values->>'bonus' FROM public.work_task_edits WHERE task_id=phantoms_test.var('task')::uuid), '5',
  'edit history preserves previous score configuration');

-- Member workspace can start/submit only its own assignment, never an ID supplied
-- for another member; collaborator visibility exposes task scope but not another
-- member's submission stream.
SELECT phantoms_test.login_as('v2-member-one');
INSERT INTO phantoms_test.vars VALUES ('start1',public.work_task_action_v2(
  '00000000-0000-4000-8000-000000000543','member',NULL,jsonb_build_object('action','start',
    'assignmentId',phantoms_test.var('assignment_one'),'expectedVersion',0))::text);
INSERT INTO phantoms_test.vars VALUES ('submit1',public.work_task_action_v2(
  '00000000-0000-4000-8000-000000000544','member',NULL,jsonb_build_object('action','submit',
    'assignmentId',phantoms_test.var('assignment_one'),'expectedVersion',1,'note','Ready for review'))::text);
SELECT is(public.work_task_action_v2('00000000-0000-4000-8000-000000000544','member',NULL,
  jsonb_build_object('action','submit','assignmentId',phantoms_test.var('assignment_one'),'expectedVersion',1,'note','Ready for review'))::text,
  phantoms_test.var('submit1'),'submission replay is idempotent');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','submit','assignmentId',phantoms_test.var('assignment_one'),'expectedVersion',1,'note','stale version'))$$,
  '%WORK_VERSION_CONFLICT%','stale assignment versions are rejected');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','submit','assignmentId',phantoms_test.var('assignment_two'),'expectedVersion',0,'note','tampered'))$$,
  '%WORK_FORBIDDEN%','member cannot tamper another assignment ID');
SELECT ok((public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'scope'->>'isAssignee')::boolean,
  'assigned member sees explicit own-member scope');
SELECT is(jsonb_array_length(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'assignments'),1,
  'member status/history payload contains only the current member assignment');
SELECT is(jsonb_array_length(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'people'),1,
  'assignee sees only the person entry for their own visible assignment');
SELECT ok(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'people' @>
    jsonb_build_array(jsonb_build_object('memberId',phantoms_test.mid('v2-member-one'),'name','Test v2-member-one'))
  AND NOT (public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'people' @>
    jsonb_build_array(jsonb_build_object('memberId',phantoms_test.mid('v2-member-two'),'name','Test v2-member-two'))),
  'assignee retains their own visible identity while other assignee identity is hidden');
SELECT is(jsonb_array_length(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'edits'),0,
  'assignee detail does not expose task-wide edit history');
SELECT is(jsonb_array_length(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'audit'),0,
  'assignee detail does not expose task-wide audit details');
SELECT is(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'creator'->>'id',
  phantoms_test.uid('v2-head')::text,'task detail provides the creator identity safely');
RESET ROLE;

SELECT phantoms_test.login_as('v2-collaborator');
SELECT ok((public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'scope'->>'isCollaborator')::boolean,
  'task collaborator can open the task detail under collaborator scope');
SELECT is(jsonb_array_length(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'submissions'),0,
  'collaborator without an assignment does not receive another member submission');
SELECT is(jsonb_array_length(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'assignments'),0,
  'collaborator detail omits other assignees and their states');
SELECT ok(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'collaborators' @>
    jsonb_build_array(jsonb_build_object('id',phantoms_test.mid('v2-collaborator'),'name','Test v2-collaborator'))
  AND NOT (public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'collaborators' @>
    jsonb_build_array(jsonb_build_object('id',phantoms_test.mid('v2-member-two'),'name','Test v2-member-two'))),
  'collaborator detail keeps its own identity but hides another active assignee in collaborators');
SELECT is(jsonb_array_length(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'people'),0,
  'unassigned collaborator cannot see names or IDs of other assignees in people');
SELECT is(jsonb_array_length(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'edits'),0,
  'collaborator detail does not expose task-wide edit history');
SELECT is(jsonb_array_length(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'audit'),0,
  'collaborator detail does not expose task-wide audit details');
SELECT is(jsonb_array_length(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->'scoreEvents'),0,
  'collaborator detail does not expose another member performance events');
SELECT is((public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)->>'scoreImpact')::int,0,
  'collaborator detail does not expose another member signed score');
SELECT is((SELECT count(*)::int FROM public.work_canonical_task_assignments_v2('member',NULL) c
  WHERE c->>'taskId'=phantoms_test.var('task')),1,
  'collaborator sees one safe task card, not one card per assignee');
SELECT ok((SELECT c->>'state'='assigned' AND c->>'memberId' IS NULL AND c->>'memberName' IS NULL
    AND c->>'submissionUrl' IS NULL AND c->>'note' IS NULL AND c->>'latestSubmissionId' IS NULL
    AND c->>'version' IS NULL AND (c->>'scoreImpact')::int=0
    FROM public.work_canonical_task_assignments_v2('member',NULL) c WHERE c->>'taskId'=phantoms_test.var('task')),
  'collaborator canonical projection withholds other assignees status, identity, submission, and score');
SELECT ok((SELECT c->'collaborators' @> jsonb_build_array(
      jsonb_build_object('id',phantoms_test.mid('v2-collaborator'),'name','Test v2-collaborator'))
    AND NOT (c->'collaborators' @> jsonb_build_array(
      jsonb_build_object('id',phantoms_test.mid('v2-member-two'),'name','Test v2-member-two')))
    FROM public.work_canonical_task_assignments_v2('member',NULL) c WHERE c->>'taskId'=phantoms_test.var('task')),
  'collaborator canonical card keeps its own identity but hides another active assignee in collaborators');
RESET ROLE;

-- A team monitor without task permission cannot read/review; after a live
-- permission grant they may review as the task's explicit reviewer.
SELECT phantoms_test.login_as('v2-monitor');
SELECT throws_like($$SELECT public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'team',phantoms_test.var('red')::uuid)$$,
  '%WORK_FORBIDDEN%','monitor not listed as task reviewer and without tasks permission cannot read team details');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','review','assignmentId',phantoms_test.var('assignment_one'),'expectedVersion',2,
   'submissionId',phantoms_test.var('submit1')::jsonb->>'submissionId','decision','approved'))$$,
  '%WORK_FORBIDDEN%','monitor not listed as task reviewer cannot review without permission');
RESET ROLE;
UPDATE public.team_admin_assignments SET permissions=phantoms_test.perms('tasks')
  WHERE user_id=phantoms_test.uid('v2-monitor');
SELECT phantoms_test.login_as('v2-monitor');
SELECT ok(public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'team',phantoms_test.var('red')::uuid) IS NOT NULL,
  'task-enabled monitor can read scoped details');
RESET ROLE;
-- Restore ranking-only access for the later ranking projection assertion.
UPDATE public.team_admin_assignments SET permissions=phantoms_test.perms('ranking')
  WHERE user_id=phantoms_test.uid('v2-monitor');
SELECT phantoms_test.login_as('v2-admin');
INSERT INTO phantoms_test.vars VALUES ('approve1',public.work_task_action_v2(
  '00000000-0000-4000-8000-000000000545','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','review','assignmentId',phantoms_test.var('assignment_one'),'expectedVersion',2,
    'submissionId',(phantoms_test.var('submit1')::jsonb->>'submissionId'),'decision','approved','feedback','Accepted'))::text);
SELECT is(public.work_task_action_v2('00000000-0000-4000-8000-000000000545','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','review','assignmentId',phantoms_test.var('assignment_one'),'expectedVersion',2,
    'submissionId',(phantoms_test.var('submit1')::jsonb->>'submissionId'),'decision','approved','feedback','Accepted'))::text,
  phantoms_test.var('approve1'),'review replay is idempotent');
RESET ROLE;

-- Second assignee is asked to revise, resubmits, then is rejected. Rejection
-- creates a negative performance event; approval and later edit adjustment are
-- signed performance events on the same unified table.
SELECT phantoms_test.login_as('v2-member-two');
INSERT INTO phantoms_test.vars VALUES ('submit2a',public.work_task_action_v2(
  '00000000-0000-4000-8000-000000000546','member',NULL,jsonb_build_object('action','submit',
    'assignmentId',phantoms_test.var('assignment_two'),'expectedVersion',0,'note','First pass'))::text);
RESET ROLE;
SELECT phantoms_test.login_as('v2-admin');
INSERT INTO phantoms_test.vars VALUES ('revise2',public.work_task_action_v2(
  '00000000-0000-4000-8000-000000000547','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','review','assignmentId',phantoms_test.var('assignment_two'),'expectedVersion',1,
    'submissionId',phantoms_test.var('submit2a')::jsonb->>'submissionId','decision','revision_requested','feedback','Please add evidence'))::text);
RESET ROLE;
SELECT phantoms_test.login_as('v2-member-two');
INSERT INTO phantoms_test.vars VALUES ('submit2b',public.work_task_action_v2(
  '00000000-0000-4000-8000-000000000548','member',NULL,jsonb_build_object('action','submit',
    'assignmentId',phantoms_test.var('assignment_two'),'expectedVersion',2,'note','Evidence added'))::text);
RESET ROLE;
SELECT phantoms_test.login_as('v2-admin');
INSERT INTO phantoms_test.vars VALUES ('reject2',public.work_task_action_v2(
  '00000000-0000-4000-8000-000000000549','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','reject','assignmentId',phantoms_test.var('assignment_two'),'expectedVersion',3,
    'submissionId',phantoms_test.var('submit2b')::jsonb->>'submissionId','feedback','Rejected with penalty'))::text);
RESET ROLE;
SELECT phantoms_test.login_as('v2-head');
SELECT ok(public.work_task_action_v2('00000000-0000-4000-8000-000000000550','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('task'),'expectedVersion',1,'bonus',8)) IS NOT NULL,
  'post-approval task score edit appends an adjustment rather than mutating old events');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','edit','taskId',phantoms_test.var('task'),'expectedVersion',2,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))$$,
  '%WORK_ASSIGNMENTS_FROZEN%','assignment membership cannot be rewritten after submission/review history exists');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.work_task_edits WHERE task_id=phantoms_test.var('task')::uuid),2,
  'both metadata edits are preserved in immutable edit history');
SELECT is((SELECT count(*)::int FROM public.work_submissions WHERE assignment_id=phantoms_test.var('assignment_two')::uuid),2,
  'submission and resubmission histories are both retained');
SELECT is((SELECT count(*)::int FROM public.work_reviews),3,
  'revision, approval, and rejection decisions are retained');
SELECT is((SELECT sum(points)::int FROM public.work_performance_events WHERE task_id=phantoms_test.var('task')::uuid
  AND assignment_id=phantoms_test.var('assignment_one')::uuid),10,
  'approval +3 edit adjustment produce signed score impact 10 for the first assignment');
SELECT is((SELECT sum(points)::int FROM public.work_performance_events WHERE task_id=phantoms_test.var('task')::uuid
  AND assignment_id=phantoms_test.var('assignment_two')::uuid),-2,
  'rejection records the configured negative score impact');
SELECT is((SELECT count(*)::int FROM public.work_performance_events WHERE task_id=phantoms_test.var('task')::uuid
  AND event_type='adjustment'),1,'only the approved assignment with a nonzero score delta receives an adjustment event');
INSERT INTO public.work_performance_events(submission_id,member_id,points,task_id,assignment_id,team_id,scope,event_type,source_key)
VALUES (NULL,phantoms_test.mid('v2-member-one'),50,phantoms_test.var('task')::uuid,
  phantoms_test.var('assignment_one')::uuid,phantoms_test.var('red')::uuid,'members','approval','legacy:synthetic-not-rebooked');
INSERT INTO public.work_performance_events(submission_id,member_id,points,task_id,assignment_id,team_id,scope,event_type,source_key)
VALUES (NULL,phantoms_test.mid('v2-member-two'),5,phantoms_test.var('task')::uuid,
  phantoms_test.var('assignment_two')::uuid,phantoms_test.var('red')::uuid,'members','approval','work:backfill:synthetic-approval');
SELECT is((SELECT completion_rank FROM public.members WHERE id=phantoms_test.mid('v2-member-one')),0,
  'v2 events do not directly mutate the legacy global completion rank');
SELECT is((SELECT count(*)::int FROM public.team_member_metrics WHERE team_id=phantoms_test.var('red')::uuid),0,
  'v2 events do not directly mutate team metrics');

-- Detail and canonical projections expose only scoped safe reviewer/member fields
-- plus the signed event total; legacy rows retain neutral v2 defaults.
SELECT phantoms_test.login_as('v2-head');
INSERT INTO phantoms_test.vars VALUES ('detail',public.work_task_detail_v2(
  phantoms_test.var('assignment_one')::uuid,'team',phantoms_test.var('red')::uuid)::text);
SELECT is((phantoms_test.var('detail')::jsonb->>'scoreImpact')::int,13,'team task detail reads the signed task-wide performance projection including backfill');
SELECT ok(EXISTS (SELECT 1 FROM jsonb_array_elements(phantoms_test.var('detail')::jsonb->'events') e
  WHERE e->>'actor_id'=phantoms_test.uid('v2-head')::text AND nullif(e->>'actorName','') IS NOT NULL
    AND e->>'memberName'='Test v2-member-one' AND e->>'actorName' NOT ILIKE '%@%'),
  'authorized timeline identifies the authenticated actor and affected member using names, not emails');
SELECT ok(EXISTS (SELECT 1 FROM jsonb_array_elements(phantoms_test.var('detail')::jsonb->'audit') e
  WHERE e->>'action'='edited' AND e->>'detail'='Task fields updated'),
  'authorized audit history returns human-readable edit detail');
SELECT ok(jsonb_array_length(phantoms_test.var('detail')::jsonb->'people')=2
  AND phantoms_test.var('detail')::jsonb->'people' @> jsonb_build_array(
    jsonb_build_object('memberId',phantoms_test.mid('v2-member-one'),'name','Test v2-member-one'),
    jsonb_build_object('memberId',phantoms_test.mid('v2-member-two'),'name','Test v2-member-two')),
  'authorized team manager retains the full assignee people list');
SELECT ok(phantoms_test.var('detail')::jsonb->'collaborators' @> jsonb_build_array(
    jsonb_build_object('id',phantoms_test.mid('v2-collaborator'),'name','Test v2-collaborator'),
    jsonb_build_object('id',phantoms_test.mid('v2-member-two'),'name','Test v2-member-two')),
  'authorized team manager retains the full collaborator list in detail');
RESET ROLE;
SELECT phantoms_test.login_as('v2-monitor');
INSERT INTO phantoms_test.vars VALUES ('work_ranking',public.work_performance_ranking_v2('team',phantoms_test.var('red')::uuid)::text);
SELECT is((phantoms_test.var('work_ranking')::jsonb->>'source'),'work_performance_events_v2',
  'ranking reader identifies the single new performance-event source');
SELECT ok((phantoms_test.var('work_ranking')::jsonb->'ranking'->0->>'memberId')::bigint=phantoms_test.mid('v2-member-one')
  AND (phantoms_test.var('work_ranking')::jsonb->'ranking'->0->>'score')::int=10,
  'team ranking applies points + bonus - minus and excludes legacy source-key rows');
SELECT ok((phantoms_test.var('work_ranking')::jsonb->'ranking'->1->>'memberId')::bigint=phantoms_test.mid('v2-member-two')
  AND (phantoms_test.var('work_ranking')::jsonb->'ranking'->1->>'score')::int=3,
  'historical work:backfill: approvals join the same ranking without double-counting legacy metrics');
SELECT is(jsonb_array_length(phantoms_test.var('work_ranking')::jsonb->'scoreHistory'),0,
  'ranking-only team access does not expose task titles, score reasons, or member history');
SELECT is(jsonb_array_length(phantoms_test.var('work_ranking')::jsonb->'streaks'),0,
  'ranking-only team access does not expose approval activity streaks');
RESET ROLE;
UPDATE public.team_admin_assignments SET permissions=phantoms_test.perms('tasks','ranking')
  WHERE user_id=phantoms_test.uid('v2-monitor');
SELECT phantoms_test.login_as('v2-monitor');
INSERT INTO phantoms_test.vars VALUES ('authorized_work_ranking',public.work_performance_ranking_v2('team',phantoms_test.var('red')::uuid)::text);
SELECT ok(jsonb_array_length(phantoms_test.var('authorized_work_ranking')::jsonb->'scoreHistory')>0
  AND phantoms_test.var('authorized_work_ranking')::jsonb->'scoreHistory' @> jsonb_build_array(
    jsonb_build_object('memberId',phantoms_test.mid('v2-member-one'),'memberName','Test v2-member-one')),
  'task-authorized team Performance receives member-named score history');
SELECT ok(EXISTS (SELECT 1 FROM jsonb_array_elements(phantoms_test.var('authorized_work_ranking')::jsonb->'streaks') s
  WHERE (s->>'memberId')::bigint=phantoms_test.mid('v2-member-one') AND (s->>'bestStreak')::int>=1),
  'task-authorized team Performance receives approval streak projections');
RESET ROLE;
UPDATE public.team_admin_assignments SET permissions=phantoms_test.perms('ranking')
  WHERE user_id=phantoms_test.uid('v2-monitor');
SELECT phantoms_test.login_as('v2-collaborator');
INSERT INTO phantoms_test.vars VALUES ('collaborator_detail',public.work_task_detail_v2(
  phantoms_test.var('assignment_one')::uuid,'member',NULL)::text);
SELECT is(phantoms_test.var('collaborator_detail')::jsonb->'assignment','null'::jsonb,
  'collaborator detail never returns another member’s assignment row');
SELECT is(jsonb_array_length(phantoms_test.var('collaborator_detail')::jsonb->'assignments'),0,
  'collaborator detail does not reveal assignee roster states');
SELECT ok(phantoms_test.var('collaborator_detail')::jsonb->'scope'->>'isCollaborator'='true'
  AND phantoms_test.var('collaborator_detail')::jsonb->'scope'->>'isAssignee'='false',
  'collaborator permission is explicit and distinct from assignment permission');
SELECT is(jsonb_array_length(phantoms_test.var('collaborator_detail')::jsonb->'submissions'),0,
  'collaborator cannot read another member’s submission history');
SELECT is(jsonb_array_length(phantoms_test.var('collaborator_detail')::jsonb->'events'),0,
  'collaborator cannot read another member’s assignment timeline');
SELECT is(jsonb_array_length(phantoms_test.var('collaborator_detail')::jsonb->'scoreEvents'),0,
  'collaborator cannot read another member’s score events');
SELECT is((phantoms_test.var('collaborator_detail')::jsonb->>'scoreImpact')::int,0,
  'collaborator detail redacts another member’s score impact');
RESET ROLE;
INSERT INTO phantoms_test.vars VALUES ('red_roster_count',
  (SELECT count(*)::text FROM public.team_memberships tm JOIN public.members m ON m.id=tm.member_id
   WHERE tm.team_id=phantoms_test.var('red')::uuid AND tm.status='active' AND m.work_status='active'));
SELECT phantoms_test.login_as('v2-member-one');
INSERT INTO phantoms_test.vars VALUES ('member_ranking',public.work_performance_ranking_v2('member',phantoms_test.var('red')::uuid)::text);
SELECT is(jsonb_array_length(phantoms_test.var('member_ranking')::jsonb->'ranking'),1,
  'member-scoped ranking returns no other members’ score rows');
SELECT ok((phantoms_test.var('member_ranking')::jsonb->'ranking'->0->>'memberId')::bigint=phantoms_test.mid('v2-member-one')
  AND (phantoms_test.var('member_ranking')::jsonb->'ranking'->0->>'score')::int=10,
  'member ranking exposes only the current member’s own signed total');
SELECT is((phantoms_test.var('member_ranking')::jsonb->>'totalRanked')::int,
  phantoms_test.var('red_roster_count')::int,
  'member ranking preserves the original full team roster count while returning only the member row');
RESET ROLE;
SELECT phantoms_test.login_as('v2-admin');
SELECT ok((public.work_performance_ranking_v2('admin',NULL)->'ranking' @> jsonb_build_array(
  jsonb_build_object('memberId',phantoms_test.mid('v2-member-one'),'score',0))),
  'global ranking excludes team-scoped ledger rows instead of mixing scopes');
RESET ROLE;
SELECT phantoms_test.login_as('v2-other-team');
SELECT throws_like($$SELECT public.work_performance_ranking_v2('team',phantoms_test.var('red')::uuid)$$,
  '%WORK_FORBIDDEN%','unrelated member cannot enumerate another team’s task ranking');
RESET ROLE;
SELECT phantoms_test.login_as('v2-head');
SELECT ok((phantoms_test.var('detail')::jsonb->'reviewers' @> jsonb_build_array(
  jsonb_build_object('id',phantoms_test.uid('v2-admin'),'role','admin')))
  AND NOT ((phantoms_test.var('detail')::jsonb->'reviewers')::text ILIKE '%@%'),
  'detail returns safe reviewer name/role fields without email');
SELECT ok(EXISTS (SELECT 1 FROM public.work_canonical_task_assignments_v2('team',phantoms_test.var('red')::uuid) c
  WHERE c->>'assignmentId'=phantoms_test.var('assignment_one') AND c->>'priority'='high'
    AND c->>'category'='delivery' AND c->>'assignmentScope'='members'
    AND c->>'createdById'=phantoms_test.uid('v2-head')::text AND (c->>'scoreImpact')::int=10
    AND c->>'latestSubmissionId'=(phantoms_test.var('submit1')::jsonb->>'submissionId')
    AND c->'collaborators' @> jsonb_build_array(jsonb_build_object('id',phantoms_test.mid('v2-collaborator'),'name','Test v2-collaborator'))),
  'canonical v2 projection includes board metadata, collaborator and signed score impact');
RESET ROLE;
UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id=phantoms_test.uid('v2-head');
SELECT phantoms_test.login_as('v2-head');
SELECT throws_like($$SELECT public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'team',phantoms_test.var('red')::uuid)$$,
  '%WORK_FORBIDDEN%','banned managers cannot read task detail through a surviving Auth session');
RESET ROLE;
UPDATE auth.users SET banned_until=NULL WHERE id=phantoms_test.uid('v2-head');
SELECT phantoms_test.login_as('v2-head');
INSERT INTO phantoms_test.vars VALUES ('legacy_command_task',public.work_task_command(
  '00000000-0000-4000-8000-000000000551','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','title','Legacy RPC compatibility','points',3,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))::text);
INSERT INTO phantoms_test.vars SELECT 'legacy_command_task_id',phantoms_test.var('legacy_command_task')::jsonb->>'taskId';
RESET ROLE;
INSERT INTO phantoms_test.vars SELECT 'legacy_command_assignment',id::text FROM public.work_assignments
  WHERE task_id=phantoms_test.var('legacy_command_task_id')::uuid AND member_id=phantoms_test.mid('v2-member-one');
SELECT is((SELECT count(*)::int FROM public.work_task_audit WHERE task_id=phantoms_test.var('legacy_command_task_id')::uuid
  AND action='created'),1,'legacy create RPC is wrapped by the v2 audit path');
RESET ROLE;
SELECT phantoms_test.login_as('v2-member-one');
INSERT INTO phantoms_test.vars VALUES ('legacy_command_submit',public.work_task_command(
  '00000000-0000-4000-8000-000000000552','member',NULL,
  jsonb_build_object('action','submit','assignmentId',phantoms_test.var('legacy_command_assignment'),'expectedVersion',0,'note','Legacy client submission'))::text);
RESET ROLE;
SELECT phantoms_test.login_as('v2-head');
INSERT INTO phantoms_test.vars VALUES ('legacy_command_approve',public.work_task_command(
  '00000000-0000-4000-8000-000000000553','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','approve','assignmentId',phantoms_test.var('legacy_command_assignment'),'expectedVersion',1,
    'submissionId',phantoms_test.var('legacy_command_submit')::jsonb->>'submissionId','feedback','Approved through compatibility wrapper'))::text);
SELECT is(public.work_task_command('00000000-0000-4000-8000-000000000553','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','approve','assignmentId',phantoms_test.var('legacy_command_assignment'),'expectedVersion',1,
    'submissionId',phantoms_test.var('legacy_command_submit')::jsonb->>'submissionId','feedback','Approved through compatibility wrapper'))::text,
  phantoms_test.var('legacy_command_approve'),'legacy approval replay returns its saved result after state changes');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.work_task_audit WHERE task_id=phantoms_test.var('legacy_command_task_id')::uuid
  AND action IN ('created','assignment_reviewed')),2,'legacy create and approval both append v2 audit rows');
SELECT is((SELECT sum(points)::int FROM public.work_performance_events WHERE task_id=phantoms_test.var('legacy_command_task_id')::uuid
  AND source_key LIKE 'work:%'),3,'legacy approval wrapper writes the unified v2 performance ledger');
SELECT is((SELECT count(*)::int FROM public.work_notification_outbox o JOIN public.work_domain_events e ON e.id=o.event_id
  WHERE e.task_id=phantoms_test.var('legacy_command_task_id')::uuid),9,
  'legacy create/submit/approve wrapper preserves all transactional outbox jobs');
SELECT is((SELECT count(*)::int FROM public.work_legacy_command_receipts
  WHERE request_id IN ('00000000-0000-4000-8000-000000000551','00000000-0000-4000-8000-000000000552',
    '00000000-0000-4000-8000-000000000553')),3,'legacy request idempotency receipts are stored independently from normalized v2 receipts');
RESET ROLE;
UPDATE public.team_admin_assignments SET permissions=phantoms_test.perms()
  WHERE user_id=phantoms_test.uid('v2-head');
SELECT phantoms_test.login_as('v2-head');
SELECT throws_like($$SELECT public.work_task_command('00000000-0000-4000-8000-000000000553','team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','approve','assignmentId',phantoms_test.var('legacy_command_assignment'),'expectedVersion',1,
    'submissionId',phantoms_test.var('legacy_command_submit')::jsonb->>'submissionId','feedback','Approved through compatibility wrapper'))$$,
  '%WORK_FORBIDDEN%','legacy command idempotent replay still rechecks live team authorization');
RESET ROLE;
UPDATE public.team_admin_assignments SET permissions=phantoms_test.perms('tasks')
  WHERE user_id=phantoms_test.uid('v2-head');

-- Admin and owner scopes are independent from team grants; global and team scopes
-- are both creatable only in their valid workspace. Cross-team/ID probing fails.
SELECT phantoms_test.login_as('v2-head');
INSERT INTO phantoms_test.vars VALUES ('team_task',public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','team','title','Team scope','points',2,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))::text);
RESET ROLE;
SELECT phantoms_test.login_as('v2-admin');
INSERT INTO phantoms_test.vars VALUES ('admin_task',public.work_task_action_v2(gen_random_uuid(),'admin',NULL,
  jsonb_build_object('action','create','scope','global','title','Admin global','points',2,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))::text);
RESET ROLE;
SELECT phantoms_test.login_as('v2-owner');
INSERT INTO phantoms_test.vars VALUES ('owner_task',public.work_task_action_v2(gen_random_uuid(),'admin',NULL,
  jsonb_build_object('action','create','scope','global','title','Owner global','points',2,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))::text);
SELECT ok(phantoms_test.var('team_task') IS NOT NULL AND phantoms_test.var('admin_task') IS NOT NULL
  AND phantoms_test.var('owner_task') IS NOT NULL,'team head, global task admin, and owner can act only in authorized scopes');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','create','scope','global','title','member create','points',1,
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))$$,
  '%WORK_FORBIDDEN%','member workspace cannot create tasks');
RESET ROLE;

-- Full canonical lifecycle with explicit start_review, changes_requested -> in_progress -> submitted -> under_review -> approved,
-- review notes, immutable bonus/minus scoring events with mandatory reason, and Africa/Cairo transition audit metadata.
SELECT phantoms_test.login_as('v2-head');
INSERT INTO phantoms_test.vars VALUES ('lifecycle_task',public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','create','scope','team','title','Full Lifecycle Verification','description','Lifecycle audit test',
    'points',6,'priority','urgent','category','review','deadline','2027-06-01T15:00:00Z',
    'memberIds',jsonb_build_array(phantoms_test.mid('v2-member-one'))))::text);
INSERT INTO phantoms_test.vars SELECT 'lifecycle_task_id',phantoms_test.var('lifecycle_task')::jsonb->>'taskId';
RESET ROLE;
INSERT INTO phantoms_test.vars SELECT 'lifecycle_assignment_id',id::text FROM public.work_assignments
  WHERE task_id=phantoms_test.var('lifecycle_task_id')::uuid AND member_id=phantoms_test.mid('v2-member-one');
SELECT phantoms_test.login_as('v2-member-one');
SELECT is(public.work_task_action_v2(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','start','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',0))->>'state',
  'in_progress','member moves task from assigned to in_progress');
INSERT INTO phantoms_test.vars VALUES ('lc_sub1',public.work_task_action_v2(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','submit','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',1,
    'note','Initial delivery','url','https://github.com/example/pr/1'))::text);
SELECT is(phantoms_test.var('lc_sub1')::jsonb->>'state','submitted','member submission transitions to distinct submitted state');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','adjust_score','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',2,
    'kind','bonus','points',5,'reason','self bonus'))$$,
  '%WORK_FORBIDDEN%','member cannot add bonus or minus score events');
RESET ROLE;
SELECT phantoms_test.login_as('v2-monitor');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','start_review','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',2))$$,
  '%WORK_FORBIDDEN%','unauthorized monitor cannot start review');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','adjust_score','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',2,
    'kind','bonus','points',3,'reason','unauthorized bonus'))$$,
  '%WORK_FORBIDDEN%','unauthorized monitor cannot adjust task score');
RESET ROLE;
SELECT phantoms_test.login_as('v2-head');
SELECT is(public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','start_review','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',2,
    'note','Checking implementation details'))->>'state',
  'under_review','authorized reviewer starts review transitioning submitted to under_review');
SELECT is(public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','review_note','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',3,
    'note','Verified edge case handling'))->>'state',
  'under_review','reviewer can append an auditable review note without altering status');
SELECT is(public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','review','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',4,
    'submissionId',phantoms_test.var('lc_sub1')::jsonb->>'submissionId','decision','changes_requested',
    'feedback','Please add mobile layout screenshot'))->>'state',
  'changes_requested','reviewer can request changes transitioning under_review to changes_requested');
RESET ROLE;
SELECT phantoms_test.login_as('v2-member-one');
SELECT is(public.work_task_action_v2(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','start','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',5))->>'state',
  'in_progress','member can resume in_progress after changes_requested');
INSERT INTO phantoms_test.vars VALUES ('lc_sub2',public.work_task_action_v2(gen_random_uuid(),'member',NULL,
  jsonb_build_object('action','submit','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',6,
    'note','Added mobile screenshot','url','https://github.com/example/pr/2'))::text);
SELECT is(phantoms_test.var('lc_sub2')::jsonb->>'state','submitted','member resubmission transitions back to submitted');
RESET ROLE;
SELECT phantoms_test.login_as('v2-head');
SELECT is(public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','start_review','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',7))->>'state',
  'under_review','reviewer starts second review pass');
SELECT throws_like($$SELECT public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','adjust_score','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',8,
    'kind','bonus','points',4,'reason','   '))$$,
  '%WORK_INVALID_SCORE_ADJUSTMENT%','bonus score adjustment requires a non-empty reason');
SELECT is((public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','adjust_score','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',8,
    'kind','bonus','points',4,'reason','Clean responsive implementation'))->>'scoreDelta')::int,
  4,'authorized reviewer records an immutable positive bonus score event');
SELECT is((public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','adjust_score','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',9,
    'kind','minus','points',1,'reason','Late commit formatting fix'))->>'scoreDelta')::int,
  -1,'authorized reviewer records an immutable negative minus score event');
SELECT is(public.work_task_action_v2(gen_random_uuid(),'team',phantoms_test.var('red')::uuid,
  jsonb_build_object('action','review','assignmentId',phantoms_test.var('lifecycle_assignment_id'),'expectedVersion',10,
    'submissionId',phantoms_test.var('lc_sub2')::jsonb->>'submissionId','decision','approved',
    'feedback','Approved after fixes'))->>'state',
  'approved','reviewer approves resubmission from under_review');
INSERT INTO phantoms_test.vars VALUES ('lc_detail',public.work_task_detail_v2(
  phantoms_test.var('lifecycle_assignment_id')::uuid,'team',phantoms_test.var('red')::uuid)::text);
SELECT is((phantoms_test.var('lc_detail')::jsonb->>'scoreImpact')::int,9,
  'canonical task score impact equals approval points (6) + bonus (4) - minus (1)');
SELECT ok(EXISTS (SELECT 1 FROM jsonb_array_elements(phantoms_test.var('lc_detail')::jsonb->'events') e
  WHERE e->>'type'='task_review_started'
    AND e->'metadata'->>'actorRole'='head'
    AND e->'metadata'->>'previousStatus'='submitted'
    AND e->'metadata'->>'nextStatus'='under_review'
    AND e->'metadata'->>'deadlineState' IN ('on_time','overdue','no_deadline','completed')
    AND nullif(e->'metadata'->>'occurredAtCairo','') IS NOT NULL),
  'lifecycle events record actor role, previous/next status, deadline state, and Africa/Cairo timestamp');
SELECT ok(EXISTS (SELECT 1 FROM jsonb_array_elements(phantoms_test.var('lc_detail')::jsonb->'scoreEvents') s
  WHERE s->>'type'='bonus' AND (s->>'points')::int=4 AND s->>'reason'='Clean responsive implementation')
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(phantoms_test.var('lc_detail')::jsonb->'scoreEvents') s
  WHERE s->>'type'='minus' AND (s->>'points')::int=-1 AND s->>'reason'='Late commit formatting fix'),
  'bonus and minus score events appear with mandatory reasons in detail projection');
RESET ROLE;

SELECT phantoms_test.login_as('v2-head');
SELECT ok(EXISTS (SELECT 1 FROM jsonb_array_elements(phantoms_test.var('detail')::jsonb->'assignments') a
  WHERE a->>'id'=phantoms_test.var('assignment_one')
    AND (a->>'scoreImpact')::int=10
    AND a->>'latestSubmissionId'=(phantoms_test.var('submit1')::jsonb->>'submissionId')
    AND nullif(a->>'memberRole','') IS NOT NULL),
  'task detail assignments expose per-person scoreImpact, latest submission metadata, and memberRole');
RESET ROLE;

SELECT phantoms_test.login_as('v2-other-team');
SELECT throws_like($$SELECT public.work_task_detail_v2(phantoms_test.var('assignment_one')::uuid,'member',NULL)$$,
  '%WORK_FORBIDDEN%','unrelated cross-team member cannot read by assignment UUID');
RESET ROLE;

-- Append-only triggers reject destructive edits, independently of client grants.
SELECT throws_like($$DELETE FROM public.work_task_edits WHERE task_id=phantoms_test.var('task')::uuid$$,
  '%WORK_HISTORY_APPEND_ONLY%','task edit history cannot be deleted');
SELECT throws_like($$UPDATE public.work_task_audit SET action='edited' WHERE task_id=phantoms_test.var('task')::uuid$$,
  '%WORK_HISTORY_APPEND_ONLY%','task audit history cannot be updated');
SELECT throws_like($$DELETE FROM public.work_performance_events WHERE task_id=phantoms_test.var('task')::uuid$$,
  '%WORK_HISTORY_APPEND_ONLY%','performance event ledger cannot be deleted');
SELECT * FROM finish();
ROLLBACK;

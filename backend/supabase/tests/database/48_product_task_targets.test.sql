BEGIN;
\ir _helpers.psql
SELECT no_plan();
SELECT phantoms_test.create_member(n,NULL,true) FROM unnest(ARRAY['picker-head','picker-member']) n;
SELECT phantoms_test.login_as('picker-member');
SELECT throws_ok($$SELECT public.product_task_targets('admin',NULL)$$,'42501',NULL,'member cannot enumerate task targets');
SELECT throws_ok($$SELECT public.product_task_targets('team',gen_random_uuid())$$,'42501',NULL,'member cannot enumerate team targets');
RESET ROLE;
INSERT INTO public.team_admin_assignments(team_id,user_id,role,permissions)
SELECT id,phantoms_test.uid('picker-head'),'head',phantoms_test.perms('tasks') FROM public.teams WHERE slug='software';
INSERT INTO public.team_memberships(team_id,member_id,status)
SELECT id,phantoms_test.mid('picker-member'),'active' FROM public.teams WHERE slug='software';
INSERT INTO phantoms_test.vars SELECT 'team',id::text FROM public.teams WHERE slug='software';
SELECT phantoms_test.login_as('picker-head');
SELECT ok(public.product_task_targets('team',phantoms_test.var('team')::uuid) @>
  jsonb_build_array(jsonb_build_object('id',phantoms_test.mid('picker-member'))),'authorized picker includes active team member');
SELECT throws_ok($$SELECT public.product_task_targets('team',gen_random_uuid())$$,'42501',NULL,'head cannot enumerate another team');
RESET ROLE;
SELECT ok(NOT has_function_privilege('anon','public.product_task_targets(text,uuid)','EXECUTE'),
  'anonymous cannot enumerate targets');
SELECT * FROM finish();
ROLLBACK;

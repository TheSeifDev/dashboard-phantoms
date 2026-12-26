BEGIN;
\ir _helpers.psql
SELECT no_plan();
SELECT phantoms_test.create_member(n,NULL,true) FROM unnest(ARRAY['eval-owner','eval-member','eval-other']) n;
SELECT phantoms_test.grant_admin('eval-owner','owner',phantoms_test.perms('ranking'));
SELECT phantoms_test.login_as('eval-owner');
INSERT INTO phantoms_test.vars VALUES ('evaluation',public.product_create_evaluation(
  phantoms_test.mid('eval-member'),'Review','good',3,'Helpful work')::text);
RESET ROLE;
SELECT is((SELECT points FROM public.member_evaluations WHERE id=phantoms_test.var('evaluation')::bigint),3,'evaluation saved');
SELECT is((SELECT count(*)::int FROM public.notes WHERE id=(SELECT bonus_note_id FROM public.member_evaluations
  WHERE id=phantoms_test.var('evaluation')::bigint) AND target_member_id=phantoms_test.mid('eval-member')),1,'ranking note linked once');
SELECT phantoms_test.login_as('eval-member');
SELECT throws_like($$SELECT public.product_create_evaluation(phantoms_test.mid('eval-other'),'Review','good',3,'No')$$,
  '%RANKING_PERMISSION_REQUIRED%','member cannot create evaluations');
RESET ROLE;
SELECT phantoms_test.login_as('eval-owner');
SELECT throws_like($$SELECT public.product_create_evaluation(phantoms_test.mid('eval-member'),'Review','good',6,'No')$$,
  '%INVALID_EVALUATION%','out of range points rejected');
SELECT throws_like($$SELECT public.product_create_evaluation(phantoms_test.mid('eval-member'),'[B:+99]','good',3,'No')$$,
  '%INVALID_EVALUATION%','injected ranking tags rejected');
RESET ROLE;
SELECT ok(NOT has_function_privilege('anon','public.product_create_evaluation(bigint,text,text,integer,text)','EXECUTE'),
  'anonymous execution denied');
SELECT * FROM finish();
ROLLBACK;

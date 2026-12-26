BEGIN;
\ir _helpers.psql
SELECT no_plan();
SELECT phantoms_test.create_member(n,NULL,true) FROM unnest(ARRAY['target-alice','target-bob']) n;
SELECT phantoms_test.create_user('target-admin');
SELECT phantoms_test.grant_admin('target-admin','admin',phantoms_test.perms('announcements'));
SELECT phantoms_test.login_as('target-alice');
SELECT throws_ok($$SELECT public.product_publish_targeted_announcement('Title','Body','normal',ARRAY[1]::bigint[])$$,
  '42501',NULL,'member cannot publish');
RESET ROLE;
SELECT phantoms_test.login_as('target-admin');
SELECT lives_ok(format($$SELECT public.product_publish_targeted_announcement('Targeted test','Body','normal',ARRAY[%s]::bigint[])$$,
  phantoms_test.mid('target-alice')),'admin can target an active member');
SELECT throws_ok($$SELECT public.product_publish_targeted_announcement('Title','Body','normal',ARRAY[]::bigint[])$$,
  '22023',NULL,'empty audience rejected');
RESET ROLE;
SELECT phantoms_test.login_as('target-alice');
SELECT ok(public.product_my_announcements()::text LIKE '%Targeted test%','target sees announcement');
RESET ROLE;
SELECT phantoms_test.login_as('target-bob');
SELECT ok(public.product_my_announcements()::text NOT LIKE '%Targeted test%','other member cannot see announcement');
RESET ROLE;
SELECT ok(NOT has_function_privilege('anon','public.product_publish_targeted_announcement(text,text,text,bigint[])','EXECUTE'),
  'anonymous execution denied');
SELECT * FROM finish();
ROLLBACK;

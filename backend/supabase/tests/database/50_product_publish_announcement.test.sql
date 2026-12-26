BEGIN;
\ir _helpers.psql
SELECT no_plan();
SELECT phantoms_test.create_member('publish-member',NULL,true);
SELECT phantoms_test.create_user('publish-admin');
SELECT phantoms_test.grant_admin('publish-admin','admin',phantoms_test.perms('announcements'));
SELECT phantoms_test.login_as('publish-member');
SELECT throws_ok($$SELECT public.product_publish_announcement('Test','Content','normal')$$,'42501',NULL,'member cannot publish');
RESET ROLE;
SELECT phantoms_test.login_as('publish-admin');
SELECT lives_ok($$SELECT public.product_publish_announcement('Test','Content','normal')$$,'authorized admin publishes locally');
SELECT throws_ok($$SELECT public.product_publish_announcement('','Content','normal')$$,'22023',NULL,'invalid content rejected');
RESET ROLE;
SELECT ok(NOT has_function_privilege('anon','public.product_publish_announcement(text,text,text)','EXECUTE'),
  'anonymous publishing denied');
SELECT * FROM finish();
ROLLBACK;

BEGIN;
\ir _helpers.psql
SELECT no_plan();
SELECT phantoms_test.create_member(n,NULL,true) FROM unnest(ARRAY['inbox-alice','inbox-bob']) n;
INSERT INTO public.announcements(title,content,target_audience)
VALUES ('Private inbox','Private content',jsonb_build_object('type','specific','member_ids',jsonb_build_array(phantoms_test.mid('inbox-bob'))));
INSERT INTO phantoms_test.vars SELECT 'announcement',id::text FROM public.announcements WHERE title='Private inbox';
SELECT phantoms_test.login_as('inbox-alice');
SELECT ok(NOT (public.product_my_announcements() @> jsonb_build_array(jsonb_build_object('id',phantoms_test.var('announcement')::bigint))),
  'other member announcement is hidden');
SELECT is(public.product_mark_inbox_read('announcement',phantoms_test.var('announcement')),false,'cannot mark another member announcement');
RESET ROLE;
SELECT phantoms_test.login_as('inbox-bob');
SELECT ok(public.product_my_announcements() @> jsonb_build_array(jsonb_build_object('id',phantoms_test.var('announcement')::bigint,'read',false)),
  'recipient sees announcement');
SELECT is(public.product_mark_inbox_read('announcement',phantoms_test.var('announcement')),true,'recipient can mark read');
SELECT ok(public.product_my_announcements() @> jsonb_build_array(jsonb_build_object('id',phantoms_test.var('announcement')::bigint,'read',true)),
  'read receipt is returned');
RESET ROLE;
SELECT ok(NOT has_function_privilege('anon','public.product_my_announcements()','EXECUTE') AND
  NOT has_function_privilege('anon','public.product_mark_inbox_read(text,text)','EXECUTE'),'anonymous inbox access denied');
SELECT * FROM finish();
ROLLBACK;

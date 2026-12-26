BEGIN;
\ir _helpers.psql
SELECT no_plan();
SELECT phantoms_test.create_member(n,NULL,true) FROM unnest(ARRAY['product-alice','product-bob']) n;
INSERT INTO public.notes(text,target_member_id) VALUES ('Private administrative note',phantoms_test.mid('product-bob'));
SELECT phantoms_test.login_as('product-alice');
INSERT INTO phantoms_test.vars VALUES ('snapshot',public.product_member_snapshot()::text);
SELECT is((phantoms_test.var('snapshot')::jsonb->'profile'->>'member_id')::bigint,
  phantoms_test.mid('product-alice'),'profile belongs to the verified member');
SELECT is(jsonb_array_length(phantoms_test.var('snapshot')::jsonb->'notes'),0,'unlinked administrative notes are private');
SELECT ok((phantoms_test.var('snapshot')::jsonb->'ranking') @>
  jsonb_build_array(jsonb_build_object('id',phantoms_test.mid('product-alice'),'is_me',true)), 'ranking identifies current member');
SELECT throws_like($$SELECT public.product_update_member_profile('{}'::jsonb)$$,'%INVALID_INPUT%','invalid profile rejected');
RESET ROLE;
INSERT INTO phantoms_test.vars VALUES ('session',current_setting('request.jwt.claim.session_id'));
DELETE FROM auth.sessions WHERE id=phantoms_test.var('session')::uuid;
SELECT set_config('role','authenticated',true);
SELECT throws_like($$SELECT public.product_member_snapshot()$$,'%MEMBER_SESSION_REQUIRED%','revoked session denied');
SELECT throws_like($$SELECT public.product_update_member_profile('{}'::jsonb)$$,'%MEMBER_SESSION_REQUIRED%','revoked update denied');
RESET ROLE;
SELECT ok(NOT has_function_privilege('anon','public.product_member_snapshot()','EXECUTE')
  AND NOT has_function_privilege('anon','public.product_update_member_profile(jsonb)','EXECUTE'),
  'anonymous clients cannot execute product RPCs');
SELECT * FROM finish();
ROLLBACK;

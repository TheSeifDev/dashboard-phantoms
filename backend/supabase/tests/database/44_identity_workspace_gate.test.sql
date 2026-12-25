-- Phase 3 disposable database gate. Run with `supabase test db --workdir backend`.
-- Uses only transaction-local fixtures and rolls back every mutation.
BEGIN;
\ir _helpers.psql
SELECT plan(13);

SELECT phantoms_test.create_user('gate-owner');
SELECT phantoms_test.create_user('gate-admin');
SELECT phantoms_test.create_member('gate-head', NULL, true);
SELECT phantoms_test.create_member('gate-monitor', NULL, true);
SELECT phantoms_test.create_member('gate-member', NULL, true);
SELECT phantoms_test.create_member('gate-other', NULL, true);
SELECT phantoms_test.grant_admin('gate-owner', 'owner');
SELECT phantoms_test.grant_admin('gate-admin', 'admin', phantoms_test.perms('tasks'));
INSERT INTO phantoms_test.vars(key, value)
SELECT 'gate_software', id::text FROM public.teams WHERE slug = 'software';
INSERT INTO phantoms_test.vars(key, value)
SELECT 'gate_hardware', id::text FROM public.teams WHERE slug = 'hardware';
INSERT INTO public.team_admin_assignments(team_id, user_id, role, permissions)
SELECT t.id, phantoms_test.uid('gate-head'), 'head', phantoms_test.perms('tasks')
FROM public.teams t WHERE t.slug = 'software';
INSERT INTO public.team_admin_assignments(team_id, user_id, role, permissions)
SELECT t.id, phantoms_test.uid('gate-monitor'), 'monitor', phantoms_test.perms('dashboard')
FROM public.teams t WHERE t.slug = 'software';

SELECT phantoms_test.login_as('gate-owner');
SELECT ok(public.is_owner() AND public.has_admin_permission('tasks'), 'Owner has global tasks authority');
RESET ROLE;
SELECT phantoms_test.login_as('gate-admin');
SELECT ok(public.has_admin_permission('tasks') AND NOT public.is_owner(), 'Admin is permission scoped');
RESET ROLE;
SELECT phantoms_test.login_as('gate-head');
SELECT ok(public.has_team_permission(phantoms_test.var('gate_software')::uuid, 'tasks'), 'Head has assigned team task permission');
SELECT ok(NOT public.has_team_permission(phantoms_test.var('gate_hardware')::uuid, 'tasks'), 'Head denied across teams');
SELECT ok((public.get_member_password_access() ->> 'member_id')::bigint = phantoms_test.mid('gate-head'), 'Head retains linked Member identity');
RESET ROLE;
SELECT phantoms_test.login_as('gate-monitor');
SELECT ok(public.has_team_permission(phantoms_test.var('gate_software')::uuid, 'dashboard') AND NOT public.has_team_permission(phantoms_test.var('gate_software')::uuid, 'tasks'), 'Monitor has only granted team permission');
SELECT ok((public.get_member_password_access() ->> 'member_id')::bigint = phantoms_test.mid('gate-monitor'), 'Monitor retains linked Member identity');
RESET ROLE;
SELECT phantoms_test.login_as('gate-member');
SELECT ok(NOT public.is_admin() AND (public.get_member_password_access() ->> 'member_id')::bigint = phantoms_test.mid('gate-member'), 'Member has own portal identity only');
SELECT ok((public.get_member_password_access() ->> 'member_id')::bigint <> phantoms_test.mid('gate-other'), 'Member binding excludes another member');
RESET ROLE;

UPDATE public.team_admin_assignments SET permissions = phantoms_test.perms()
WHERE user_id = phantoms_test.uid('gate-head');
SELECT phantoms_test.login_as('gate-head');
SELECT ok(NOT public.has_team_permission(phantoms_test.var('gate_software')::uuid, 'tasks'), 'revoked Head permission is denied on next database check');
RESET ROLE;

SELECT phantoms_test.login_as('gate-member');
SELECT ok(NULLIF(current_setting('request.jwt.claim.session_id'), '') IS NOT NULL, 'session fixture has a session claim');
RESET ROLE;
INSERT INTO phantoms_test.vars(key, value)
SELECT 'revoked_session', id::text FROM auth.sessions WHERE user_id = phantoms_test.uid('gate-member') LIMIT 1;
DELETE FROM auth.sessions WHERE user_id = phantoms_test.uid('gate-member');
SELECT phantoms_test.login_as('gate-member');
SELECT set_config('request.jwt.claim.session_id', phantoms_test.var('revoked_session'), true);
SELECT set_config('request.jwt.claims', jsonb_set(current_setting('request.jwt.claims')::jsonb, '{session_id}', to_jsonb(phantoms_test.var('revoked_session')))::text, true);
SELECT set_config('request.jwt.claim', current_setting('request.jwt.claims'), true);
SELECT throws_like($$SELECT public.get_member_password_access()$$, '%MEMBER_SESSION_REQUIRED%', 'revoked session is denied');
RESET ROLE;
SELECT phantoms_test.login_as('gate-member');
SELECT ok((public.get_member_password_access() ->> 'member_id')::bigint = phantoms_test.mid('gate-member'), 'recovery with a new live session restores own Member access');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;

# Phase 3 Integration Gate

## Server boundary

`SupabaseIdentityResolver` takes the request bearer token, calls Supabase Auth `getUser(token)`, checks the signed token's `session_id` against a trusted server query of `auth.sessions`, then reads `get_admin_access` and `get_member_password_access` with that same bearer token. It translates current grants into the canonical `Principal`. Any verification or read failure returns no principal and `authorizeCommand` returns `UNAUTHENTICATED`.

`createSupabaseIdentityGateway` is the server-only Supabase adapter. `createSessionQuery` supplies the parameterized Postgres query for session/user binding, expiry, deletion, and ban checks. The embedding server must provide its own trusted SQL executor and hold its database credentials server-side. None of these modules is imported by the Vite entry point.

`projectLegacyAccess` remains a browser navigation projection. A forged projection cannot be supplied to `authorizeCommand`, which invokes the trusted resolver for every command.

## Evidence and execution

- Local contract suite: `cd frontend && npx tsx --test ../tests/foundation/*.test.ts`.
- Disposable database suite: `npx --yes supabase@3.8.0 test db --workdir backend`. The new `44_identity_workspace_gate.test.sql` creates fixtures inside a transaction and ends with `ROLLBACK`.
- [Disposable database run](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51802821800) passed all 1,693 assertions in 45 files, including all 13 assertions in Test 44. The migration list reached `20261206160000`. The first two runs exposed stale migration counts and a JWT fixture issue, which were corrected in tests.
- [Repeat run using npx](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51803441378) also passed all 1,693 assertions in 45 files.
- Database gate verified against the disposable stack. Live server wiring and Supabase Auth integration remain separate runtime work.

## Database/RLS assumptions

- `get_admin_access` returns current global and active team grants for the verified bearer token.
- `get_member_password_access` returns an active member binding for a linked member and rejects invalid member sessions.
- `auth.sessions` can be read only by the trusted server SQL connection, not by the browser. The session query uses both session ID and user ID.
- Existing RLS and SECURITY DEFINER RPCs remain authoritative for current Vite features. The new resolver is not yet wired to production commands.
- The SQL suite relies on the existing pgTAP helper and current migrations. No migration was created or applied.

## Remaining risks

- A trusted SQL executor and command endpoint must be bound in the eventual server runtime before this authorization path protects production mutations.
- Legacy grants are translated to broader target categories (for example, `ranking` to `performance`). New domain permissions need explicit server contracts before use.
- Existing Vite dual-client login and member-to-admin handoff remain unchanged.
- Real bearer token integration with the new server resolver still requires an end-to-end server test.

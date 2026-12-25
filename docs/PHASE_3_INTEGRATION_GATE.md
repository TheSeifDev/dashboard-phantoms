# Phase 3 Integration Gate

## Server boundary

`SupabaseIdentityResolver` takes the request bearer token, calls Supabase Auth `getUser(token)`, checks the signed token's `session_id` against a trusted server query of `auth.sessions`, then reads `get_admin_access` and `get_member_password_access` with that same bearer token. It translates current grants into the canonical `Principal`. Any verification or read failure returns no principal and `authorizeCommand` returns `UNAUTHENTICATED`.

`createSupabaseIdentityGateway` is the server-only Supabase adapter. `createSessionQuery` supplies the parameterized Postgres query for session/user binding, expiry, deletion, and ban checks. The embedding server must provide its own trusted SQL executor and hold its database credentials server-side. None of these modules is imported by the Vite entry point.

`projectLegacyAccess` remains a browser navigation projection. A forged projection cannot be supplied to `authorizeCommand`, which invokes the trusted resolver for every command.

## Evidence and execution

- Local contract suite: `cd frontend && npx tsx --test ../tests/foundation/*.test.ts`.
- Disposable database suite: `supabase test db --workdir backend`. The new `44_identity_workspace_gate.test.sql` creates fixtures inside a transaction and ends with `ROLLBACK`.
- This machine has no `docker`, `psql`, or `supabase` executable, so the database suite was not executed here. Its result is pending, and the integration gate is not fully verified until it passes against a disposable Supabase stack.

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
- Database suite execution and real Supabase Auth token/RPC integration remain outstanding on this workstation.

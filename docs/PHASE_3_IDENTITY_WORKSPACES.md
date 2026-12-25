# Phase 3 Identity and Workspaces

## Decisions

- A `Principal` is a server verified Auth user plus optional member link, global role, and active team seats. A Head or Monitor with a member link receives both Member and assigned Team options. A linked Admin receives Member and Admin options.
- `availableWorkspaces` and `selectWorkspace` drive navigation. Switching does not change the Auth principal or grant permissions. `SessionOwner` accepts a verified session, rejects stale epochs and identity mismatch, and clears workspace selection after recovery or a new session.
- `authorizeCommand` resolves the principal through `TrustedIdentityResolver` at command time and validates workspace, resource team/member scope, and permission. Browser projections are never passed to this boundary.
- The Vite adapter projects existing `get_admin_access` data for navigation only. Current login, member device checks, session handoff, routes, and feature pages remain operational until a separately approved cutover.

## Security limitations

- This phase supplies the trusted resolver interface and authorization logic, not a live Supabase resolver or deployed server endpoint. Production continues to rely on existing RLS/RPC enforcement.
- `projectLegacyAccess` translates old permission names approximately; it is not an authorization source. ICPC, calendar, and governance need dedicated grants and database contracts before activation.
- The target `SessionOwner` is a pure coordinator. It does not replace the two current Vite Supabase clients in this phase.
- No database migration was created or applied.

## Next gate

Before feature migration, implement a trusted server resolver backed by verified Supabase Auth plus current role/team membership reads, and run integration tests against a disposable database. Preserve the current Member Portal and Team Console access for Heads and Monitors during the cutover.

# Phase 3 — Identity and Workspaces Plan

## Scope and safety

Build canonical identity, workspace, session ownership, and authorization contracts in the foundation packages. Add a read-only adapter for the current Vite access projection. Preserve current routes, feature pages, Supabase clients, and database behavior. No migration will be applied or added in this phase.

The twelve pre-existing tracked deletions and all other working-tree changes remain untouched. No staging, commit, deployment, push, or production action is planned.

## Design

1. Represent one authenticated user with an optional linked member, explicit global role, and active team seats. A Head or Monitor with a linked member has both Member and assigned Team workspaces. An Admin with a linked member also has Member access.
2. Make the target session owner an abstraction that accepts one verified session identity and rejects stale or mismatched epochs. Keep the current two-client Vite auth implementation behind a compatibility seam until a later cutover.
3. Enumerate available workspaces and model a switch request as a selection of an already granted workspace. A switch never creates permissions or changes the authenticated principal.
4. Define server authorization around a trusted identity resolver and command resource scope. Client projections can drive navigation but cannot authorize a mutation.
5. Project the existing `get_admin_access` and member binding into target workspace choices without changing the legacy session or routes. Document unmapped capabilities.

## Verification

- Unit tests for all five roles, linked Member access, cross-team and cross-role denial, session expiry/revocation/identity mismatch, recovery, and workspace switching.
- Typecheck foundation packages and the existing Vite app; run foundation tests, lint, and Vite build.
- Inspect the final worktree for changes outside the Phase 3 foundation and plan.

## Acceptance boundary

Phase 3 ends with contracts, adapters, tests, and documentation. Tasks and feature page migration require separate approval.

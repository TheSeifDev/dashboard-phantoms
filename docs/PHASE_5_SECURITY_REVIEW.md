# Phase 5 security review

## Scope

Review covers the Next.js task workspace, session endpoints, notification page, worker and the task RPCs. The existing Vite application remains in place. This review does not establish the configuration of a hosted deployment.

| Surface | Enforcement |
| --- | --- |
| Login and logout | Same-origin checks precede mutation. Passwords go to Supabase Auth on the server. The access cookie is HttpOnly, SameSite Strict, scoped to the root and Secure in production. Logout requests local-session revocation before clearing the cookie. |
| Member, team and admin task pages | Workspace paths and assignment UUIDs are validated. Detail and list RPCs derive identity from the signed token. Access is checked against the live session, current role grants and member or team scope. A Head or Monitor retains a separate member workspace when bound to an active member. |
| Task command endpoint | Requires same origin and a UUID idempotency key. The database checks the current session and scope on every command and replay. Version conflicts and reused keys with different payloads are rejected. Frontend access hints do not grant authority. |
| Notifications | The member RPC filters by verified member identity. Worker RPCs are restricted to the service role. Delivery occurs outside the task transaction, using leases and deduplication. No browser code receives the worker credential. |
| Links and errors | Submission links rendered by the UI and accepted by the Next endpoint must be absolute HTTP(S) URLs without credentials or whitespace. The database independently restricts schemes and length. Endpoint failures expose a generic message. Login return paths are restricted to task routes. |

## Regression coverage

The disposable browser suite exercises login, logout, revoked token replay, role and scope access, forged client state, invalid UUIDs, origin rejection, lifecycle transitions and responsive layouts. Database tests cover RLS, RPC grants, revoked access, atomic writes and outbox leases. Foundation tests cover URL validation, authorization and controlled delivery adapters.

The direct task RPC applies the database URL scheme and length constraints, which are less strict than the web endpoint's URL parser. A separately reviewed additive database constraint would be needed to enforce the full URL policy for all direct clients. The worker's service-role key and VAPID secrets must remain server-side. Production cookie transport, origin/proxy configuration and secret placement require deployment review.

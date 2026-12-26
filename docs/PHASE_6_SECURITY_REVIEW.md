# Phase 6 security review

## Boundaries

- The Next server obtains the Supabase access token from the HTTP-only, SameSite Strict cookie. The cookie is Secure in production. No service-role credential is used by the browser or the product routes.
- Session creation, sign-out, product commands, inbox writes and assistant requests enforce the request Origin against the configured public origin. Production must set PHANTOMS_APP_ORIGIN to the exact HTTPS origin.
- Workspace navigation is derived from live server RPCs. Client selections and permission projections cannot grant access. Task commands and product commands call authenticated database RPCs that independently check current grants and resource scope.
- Dynamic route IDs are validated as UUIDs before resource access. Command fields and enum values are allowlisted, input sizes are bounded, and external URLs pass the shared HTTP URL validator. Database validation remains authoritative.
- Project milestone, dependency, task, assignment, resource and integration writes use the user token, a live project-lead check, scoped row identifiers and existing RLS. Database constraints reject dependency cycles and enforce project membership. Deliverable submissions are bound to the authenticated contributor. No service-role key is used.
- ICPC edits use the existing manager or author authorization in the database. Existing record selection is scoped to the current role and URL fields use the shared validator.
- Project agreement acceptance is bound to the authenticated member and current agreement version. Team actions are bound to the selected authorized workspace. Administrative access changes require owner permission and database enforcement.
- Notification writes use database RPCs and the existing outbox. Global announcement updates use a user-token PATCH restricted to global rows and existing RLS. Team visibility changes use the scoped RPC. The assistant proxy requires live admin capability and keeps provider access server-side. Its response is treated as text.
- Error responses omit SQL details and credentials. Supabase calls use the user token and the public key. Direct table reads rely on existing RLS and return selected columns.
- Member recovery uses a short-lived HTTP-only PKCE verifier cookie, a one-time code exchange and the existing recovery authorization RPC. The recovery token is restricted to the recovery API path. Temporary-password sessions cannot enter the Next workspace.

## Database and migration review

Seven additive migrations introduce member projections, task target lookup, inbox support, announcement publishing, atomic performance evaluations and versioned task editing. Task edits independently check live workspace access, retain prior values and use idempotency receipts. Functions revoke public and anonymous execution and grant authenticated execution. Existing migrations and legacy data are preserved. The migration manifest and disposable database suite verify the chain.

## Regression coverage

Foundation tests cover all roles, cross-team and cross-member denial, revoked sessions, forged projections and password validation. Browser tests cover origin denial, invalid identifiers, workspace denial, session revocation, temporary-password denial and scoped command access. SQL tests 47–53 cover the new RPCs and their grants. The task edit test covers cross-team denial, revoked grants, stale versions and replay. The project invitation test checks denial for a different member.

## Remaining risks

- Existing global ledger RPCs permit broader access for team leadership. The Next server filters team records to the independently authorized roster before returning them. A future narrow database RPC would reduce the trusted server's exposure.
- Legacy table RLS and existing RPCs remain part of the trust boundary. Their behavior depends on the deployed migration chain and live Auth session checks.
- The assistant invokes an existing Edge Function only on an explicit authorized request. Provider behavior and external delivery need separate controlled verification before cutover.
- Invitation onboarding and join review use the guarded existing Edge Function. Join review checks the live members capability before calling the service, which independently authorizes the actor. Full account administration parity remains open. The password and recovery forms call the guarded existing Edge Function. Successful provider paths and the configured callback origin still need controlled verification. Keep legacy entry points until reviewed.
- No production environment, database, credentials or deployment was accessed for this review.

## GitHub vertical slice review

- GitHub calendar and event fetches run on the Next server. The browser receives normalized contribution and event projections only; no GitHub token or service-role key is exposed.
- GitHub handles, contribution RPC responses, public calendars, actor identities, repositories, timestamps and URLs are validated before rendering. Calendar requests are bounded to the approved public endpoint, and the disposable endpoint is accepted only on loopback in disposable CI mode.
- Member scope is resolved on the server through the existing `get_task_contributions` RPC. Team workspaces do not render the global GitHub roster. Invalid member identifiers and unlinked members return safe denial responses.
- GitHub day details use the authenticated session and a bounded Cairo date window. Remote event URLs are reduced to HTTPS `github.com` URLs without credentials. Malformed or forged event actors are discarded.
- Synthetic browser fixtures cover success, empty, disconnected, unavailable, retry, keyboard, mobile, tablet, invalid identifier and forged member requests. No production connection or migration was used.

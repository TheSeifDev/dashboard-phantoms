# Phase 7 — Rollback and Kill-Switch Plan

Rollback is designed before cutover and is never improvised against production. This phase does not execute any rollback or production change.

## Application rollback

1. Announce the incident and freeze further deploys, migrations, workers, and notification changes.
2. Disable the new release using the hosting platform's deployment rollback or feature flag/kill switch.
3. Route traffic back to the last known-good release only after its health check passes.
4. Preserve logs, request IDs, release SHA, database migration state, and notification outbox state.
5. Confirm login, session revocation, Member Portal, Team Workspace, and the protected Main Dashboard/GitHub experience.
6. Keep the failed artifact available for forensic comparison; do not delete evidence.

## Database rollback boundary

- Prefer an application rollback when the schema is backward-compatible.
- Do not down-migrate production automatically.
- Additive migrations must be left in place unless the database owner approves a tested corrective migration.
- For a failed data operation, stop the worker, quarantine the affected idempotency key/event, restore from the approved recovery point only through the database runbook, and validate RLS afterward.
- Never delete legacy tables or historical task/performance/notification data as part of rollback.

## Notification kill switches

1. Stop the notification worker/outbox consumer.
2. Set Telegram delivery to disabled and revoke the sandbox/production delivery route if unauthorized messages were attempted.
3. Disable Push delivery at the adapter boundary; preserve outbox rows and error/attempt timestamps.
4. Keep in-app notifications available only if they are safe and read-only; otherwise disable the notification command path.
5. Record deduplication keys and dead-lettered events so replay cannot duplicate messages.

## Auth and access kill switches

- Disable the new workspace/session route or feature flag if authorization, revocation, or stale-session checks fail.
- Revoke affected staging or production sessions through the approved auth operator path if compromise is suspected.
- Rotate only the affected secret after incident approval; never rotate secrets speculatively during a user-facing outage.
- Confirm service-role credentials are not present in browser bundles or client logs.

## DNS and PWA/APK rollback

- DNS rollback uses the pre-recorded previous target and TTL; do not improvise records.
- Roll back Vercel alias/deployment before changing DNS when possible.
- Bump or invalidate the service-worker cache only through a tested release; do not leave clients pinned to a broken cache.
- Remove or quarantine a bad APK artifact from the release channel; existing installed clients must fail safely and retain the last working origin.

## Recovery validation

Rollback is complete only when the prior release passes health, authentication, role/workspace denial, task read path, notification safety, and protected dashboard/GitHub visual checks. Write the incident result, exact SHAs, database state, outbox state, and remaining user impact into the phase verification record.

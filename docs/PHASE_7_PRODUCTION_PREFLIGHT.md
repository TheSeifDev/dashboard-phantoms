# Phase 7 — Production Preflight (Review Only)

This document is a checklist for a future, explicitly approved production preflight. It has not been executed. No production connection, migration, deployment, DNS change, webhook change, or notification delivery is authorized by this document.

## Approval and change control

- [ ] Named approver and change window recorded.
- [ ] Commit SHA and release artifact hash recorded.
- [ ] PR checks are green and the exact artifact has passed staging.
- [ ] Rollback owner, incident owner, and communications owner assigned.
- [ ] Kill-switch owner has access and has rehearsed the action.
- [ ] Production migration approval is separate from application cutover approval.

## Repository and artifact checks

- [ ] `main` contains only the approved changes for the release.
- [ ] No `.env`, credentials, service-role keys, production exports, or generated secrets are in the artifact.
- [ ] The 12 pre-existing deleted files remain untouched.
- [ ] Vite Main Dashboard and GitHub protected screenshots and source checks pass.
- [ ] Next.js build, Vite build, APK artifact, and PWA assets are identified by hash.
- [ ] Source maps and logs do not contain tokens or personal data.

## Environment and secret checks

- [ ] `SUPABASE_URL` and `PHANTOMS_APP_ORIGIN` are exact production values only in the hosting secret store.
- [ ] Browser receives only anon/public values; service-role keys exist only in server/worker/Edge Function secrets.
- [ ] Cookie flags are `HttpOnly`, `Secure`, and `SameSite` as required by the deployment topology.
- [ ] CSRF/origin allowlists contain only approved production origins.
- [ ] VAPID keys, Telegram credentials, webhook secrets, and any integration keys are present, rotated according to policy, and not printed.
- [ ] Telegram allowlist and delivery kill switch are enabled before any notification worker starts.
- [ ] No staging or preview origin can access production data.

## Database and data checks

- [ ] Backup/restore point and retention are confirmed by the database owner.
- [ ] Current migration manifest is compared with the target database; no migration is applied during this checklist.
- [ ] Pending migrations are reviewed for additive/destructive behavior and separately approved.
- [ ] RLS, RPC grants, session revocation, workspace scope, and service-role boundaries are verified against the release SHA.
- [ ] Legacy dry-run report has zero unreviewed conflicts and no production writes.
- [ ] Read-only smoke queries for Owner/Admin/Head/Monitor/Member are prepared but not run without approval.
- [ ] Production data mutation, backfill, and cutover commands are held behind a separate approved change.

## Routing and hosting checks

- [ ] Vercel project, environment, branch, domains, and deployment protection are reviewed.
- [ ] DNS TTL and rollback records are recorded before any DNS action.
- [ ] Preview/staging and production domains are distinct and explicitly tested.
- [ ] Cache, ISR, service worker, and CDN invalidation behavior is understood.
- [ ] Health endpoint, readiness checks, and error monitoring are configured.
- [ ] No deploy command is run as part of preflight.

## Runtime smoke plan (not executed)

Prepare, but do not execute, read-only or synthetic checks for:

- login/logout, recovery, stale/revoked session, and safe error behavior;
- Member Portal and Team Workspace access for all roles;
- Head and Monitor access to both authorized portals;
- task assignment, submission, review, approval, revision, idempotency, and stale-version denial;
- GitHub disconnected, linked, empty, error, and contribution rendering;
- projects, ICPC, ledger, scheduling, meetings, and notification inbox;
- Cairo timezone formatting and Telegram dry-run formatting;
- PWA manifest/service worker, responsive mobile web, and APK launch/health.

## Stop conditions

Stop and revert to staging-only review if any of the following occurs: a production URL appears in a staging artifact; a secret appears in browser output or logs; a database test requires production access; RLS or workspace denial fails; an uncontrolled Telegram/Push message is attempted; a protected dashboard/GitHub visual changes materially; a migration is not additive and explicitly approved; or rollback cannot be demonstrated.

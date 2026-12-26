# Phase 7 — Staging Verification

Status: not yet verified; this is the execution record template for the dedicated staging/cutover branch. No production verification has been performed.

## Run metadata

- Branch: `rebuild/phase-7-staging-and-cutover-readiness`
- Base main: `3950517df0d890af64e3c95648b3af9d7553e2d7`
- Staging Supabase project: _to be provisioned; do not enter production identifiers_
- Staging application origin: _to be provisioned_
- Migration manifest/hash: _pending_
- Fixture dataset version: _pending_
- CI run links: _pending_

## Acceptance matrix

| Area | Required evidence | Status |
| --- | --- | --- |
| Current migration chain | Disposable Supabase reset, manifest match, no production connection | Pending |
| RLS/RPC/auth | Owner, Admin, Head, Monitor, Member; revoked/stale sessions; forged projection denial | Pending |
| Workspaces | Member Portal and authorized Team Workspace; cross-team/member denial | Pending |
| Tasks | Assignment, start, submit, review, approval, revision, resubmit, idempotency, stale version | Pending |
| GitHub | Linked/disconnected/empty/error states, heatmap, stats, toggle, Cairo dates | Pending |
| Teams/projects | Team details, member scope, Web Projects, project detail and authorization | Pending |
| ICPC | Problem listing/edit authorization and metadata preservation | Pending |
| Ledger/performance | Ledger entries, notes/evaluations/ranking/performance consistency | Pending |
| Scheduling | Meeting/time display, Cairo timezone, mobile states | Pending |
| Notifications | In-app, Push sink, Telegram dry-run, deduplication, retry, lease, dead-letter | Pending |
| Legacy dry-run | Mapping, duplicate/conflict report, validation counts, no writes | Pending |
| Security | URL/input validation, CSRF/origin, safe errors, service-role isolation | Pending |
| Responsive/PWA/APK | Desktop/tablet/mobile, manifest/service worker, APK against staging | Pending |
| Protected design | Main Dashboard and GitHub screenshots match approved references | Pending |
| Rollback | Application rollback and notification kill switch rehearsed | Pending |

## Required exact commands

Use disposable CI or an explicitly provisioned staging project. Never substitute production credentials.

```text
npx supabase@latest test db --workdir backend
npm --prefix frontend run build
npm --prefix frontend run lint
npx --prefix frontend tsx --test tests/foundation/*.test.ts
npm --prefix apps/web run typecheck
npm --prefix apps/web run lint
npm --prefix apps/web run build
npm --prefix apps/web exec playwright test
npm --prefix frontend run apk
```

The browser command must use synthetic fixtures and a staging/disposable Supabase URL. The APK must be a QA artifact pointed at staging, not a production release.

## Evidence requirements

Attach CI links, migration logs, database assertion counts, browser test counts, runtime/Auth logs with secrets redacted, notification sink payloads, Cairo timezone examples, APK artifact metadata, and four protected visual screenshots: Main Dashboard desktop/mobile and GitHub desktop/mobile.

## Approval gate

Phase 7 remains open until every acceptance row is verified, the staging environment is disposable or explicitly isolated, rollback/kill-switch rehearsal passes, production preflight is reviewed without execution, and the user explicitly approves cutover. No merge, production deploy, production migration, DNS switch, or real Telegram delivery is permitted before that approval.

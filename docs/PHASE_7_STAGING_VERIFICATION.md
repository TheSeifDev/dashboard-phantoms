# Phase 7 — Staging Execution Verification

Status: execution started; final staging approval is pending.  
Base main: `a08b975c61163036c17b4ac62743968eddd601f4` (merged PR #87)  
Branch: `rebuild/phase-7-staging-execution`

## Safety boundary

This execution uses the repository's disposable GitHub Actions Supabase stack and synthetic fixtures. It does not use production URLs, production credentials, production data, production migrations, DNS, or real Telegram delivery. The approved Vite Main Dashboard and GitHub experience are protected verification surfaces; this phase makes no design changes. The 12 pre-existing deleted files remain untouched.

## Execution evidence

| Check | Environment/evidence | Result |
| --- | --- | --- |
| Branch and source | `rebuild/phase-7-staging-execution` from merged `main` | Passed at `f7ccfd86f41bf7325d72320430fe45d8e3f72b98` |
| Disposable Supabase | `Rebuild Verification Gate` local Supabase on `ubuntu-latest`, generated `phantoms-disposable-*` project id | Passed |
| Migration chain and RLS/RPC | 54 database files, 1,787 assertions; `44_identity_workspace_gate` and task/notification/product tests passed | Passed |
| Auth/runtime | `Database Runtime Validation` with local Auth/API/Postgres/Edge Function | Passed |
| Browser workspace acceptance | Disposable synthetic fixture runner and Playwright | 43 passed |
| Vite/Next checks | Full typecheck, lint, and build gates | Passed |
| APK | QA/debug/release artifact workflow; no production release | Passed; QA artifact produced |
| Visual protection | Main Dashboard and GitHub screenshots compared with Phase 6 approved evidence | Protected source retained; fresh hosted staging capture pending |

## Required role and workspace checks

The disposable fixture must prove each row independently:

| Identity | Member Portal | Authorized Team Workspace | Cross-team/member denial |
| --- | --- | --- | --- |
| Owner | allowed | allowed | denied outside scope |
| Admin | allowed | allowed | denied outside scope |
| Head with linked Member identity | allowed | allowed for authorized team | denied outside scope |
| Monitor with linked Member identity | allowed | allowed for authorized team | denied outside scope |
| Member | allowed | only explicitly authorized member scope | denied outside scope |

Also verify login/logout, recovery, stale and revoked sessions, workspace switching, forged frontend projection denial, invalid UUID denial, HTTP-only SameSite cookies, safe errors, and server-authoritative commands.

## Product acceptance checks

- Tasks: assignment, start, submission, review, approval, revision request, resubmission, duplicate/idempotency, stale-version conflict, and history.
- GitHub: linked, disconnected, empty, unavailable, and error states; contribution heatmap; statistics; toggle; keyboard controls; Cairo-safe dates; desktop/tablet/mobile layouts. Compare against `audit/phase6-evidence/main-dashboard-1440.png` and `audit/phase6-evidence/github-experience-1440.png`.
- Web Projects: listing, details, member/team scope, and unauthorized denial.
- ICPC: problem listing/edit scope, metadata preservation, and member denial.
- Ledger/performance: read/write scope, notes/evaluations/ranking consistency, and historical records.
- Meetings/scheduling: create/read scope, Cairo display, empty/loading/error states, and mobile layout.
- Notifications: in-app delivery, Push collector, Telegram dry-run payload, deduplication, retry, lease expiration, error/dead-letter behavior, and no external delivery.

## Mobile and delivery checks

- PWA manifest, service worker, offline-safe shell, responsive desktop/tablet/mobile layouts, and mobile navigation.
- QA/debug APK built from the staging/disposable configuration only; verify install, launch, shell loading, authentication boundary, and safe failure when staging is unavailable.
- No signed production APK release or GitHub release publication is permitted from this branch.

## Rollback and kill-switch rehearsal

The rehearsal must be performed against the disposable environment only:

1. Stop the outbox/notification worker.
2. Set Telegram and Push adapters to disabled/dry-run and verify no external request is made.
3. Disable the staging new-workspace/task command path or route to the prior known-good build.
4. Confirm existing sessions fail safely when revoked and that no queued notification is duplicated after recovery.
5. Restore the disposable stack or prior staging build and rerun the role/workspace smoke tests.

Production rollback instructions are documented in `docs/PHASE_7_ROLLBACK_PLAN.md`; they are not executed here.

## Exact disposable commands

The CI gate runs the following equivalent operations on clean Ubuntu runners:

```text
npx --yes supabase@3.8.0 start --workdir backend
npx --yes supabase@3.8.0 migration list --local --workdir backend
npx --yes supabase@3.8.0 test db --workdir backend
node apps/web/scripts/run-disposable-work-e2e.mjs
npm run typecheck --prefix apps/web
npm run lint --prefix apps/web
npm run build --prefix apps/web
npm run lint --prefix frontend
npm run build --prefix frontend
```

The APK check is a QA artifact workflow and must not be interpreted as a production deployment.

## Blockers before production cutover

Production cutover remains blocked until all of the following are true:

- CI disposable database/Auth/browser/APK runs pass with exact counts recorded below.
- A separately provisioned staging Supabase/Vercel environment, if required for hosted rehearsal, is isolated and uses only synthetic data.
- Telegram and Push sinks prove formatting, retry, deduplication, and dead-letter behavior without real delivery.
- Main Dashboard and GitHub visual comparisons show no material protected-design change.
- Rollback and kill-switch rehearsal passes.
- Production preflight is reviewed but not executed until explicitly approved.

## Final run record

- Rebuild Verification Gate: [run 51948383103](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51948383103) — passed.
- Database Runtime Validation: [run 51948809421](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51948809421) — passed.
- APK workflow: [run 51948813671](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51948813671) — passed.
- Database assertion count: 1,787 across 54 files; result `PASS`.
- Browser test count: 43 passed; result `PASS`.
- Foundation/typecheck/lint/build results: passed in the Rebuild Verification Gate. Vite typecheck is covered by its build `tsc -b` step because the Vite package has no standalone `typecheck` script.
- Runtime Auth evidence: passed; real member-password migration, isolated sessions, invitations, recovery, wrong-password, non-member rejection, public-signup-disabled, and cleanup checks passed in the disposable runtime artifact.
- APK evidence: QA APK workflow passed and produced an artifact; this is not a production release.
- Database/browser logs: artifacts `phase-3-database-logs` and `phase-6-next-github-evidence` are attached to run `51948383103`.
- Remaining blockers: no hosted staging Supabase/Vercel environment has been provisioned, no device-level APK/PWA rehearsal has been performed, no real staging notification sink has been exercised, no fresh hosted-staging responsive screenshot set exists, and rollback/kill-switch has only been documented—not rehearsed. No production cutover is authorized.

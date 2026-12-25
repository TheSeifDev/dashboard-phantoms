# Phase 5 verification

## Status

The Phase 2–4 recovery was merged in [PR 84](https://github.com/TheSeifDev/dashboard-phantoms/pull/84) as `5abcec9c38f476cc479af197653807556e2b632e`. See [the recovery audit](MAIN_REBUILD_RECOVERY_AUDIT.md). Phase 5 was based on that commit on `rebuild/phase-5-verification-and-communications`.

The [full gate on a4c7d32](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51820258753) passed. The report-only commit and PR must also pass their checks before merge.

## Verification evidence

| Check | Result |
| --- | --- |
| Shared package typechecks | Domain, API, UI and config passed |
| Foundation tests | 25 passed, 0 failed |
| Migration manifest and forward migration tests | 28 passed, 0 failed |
| Next.js typecheck, lint and build | Passed |
| Vite lint and build | Passed, including TypeScript build |
| Disposable migration chain and database suite | 47 files, 1,741 assertions, PASS |
| Playwright Chromium | 7 passed, 0 failed |

The workflow runs `npx tsx --test ../tests/foundation/*.test.ts` from frontend, package `tsc --noEmit` checks, web typecheck/lint/build, Vite lint/build, migration inventory checks, `npx --yes supabase@3.8.0 test db --workdir backend` and `node apps/web/scripts/run-disposable-work-e2e.mjs`. The browser runner creates synthetic local Auth users and uses a loopback-only Supabase stack. It does not receive hosted credentials.

The [earlier run](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51819661825) failed all seven browser tests at login. The subsequent change configured the trusted public origin for the disposable Next server and added login response diagnostics. [Run 51820080415](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51820080415) passed, followed by the full gate above.

## Coverage

Browser checks cover login/logout, all five roles, dual Member and Team access for Heads and Monitors, cross-team and cross-member denial, revoked token replay, invalid UUIDs, forged browser state, origin rejection, both task lifecycles, idempotent submission, stale versions and mobile/tablet/desktop layouts.

Database tests 44–46 cover identity, task authorization, RLS and grants, atomic task events, notification deduplication, in-app replay, lease expiration, retry backoff and terminal failure after five attempts. Controlled adapter tests cover assignment, submission, approval and revision notifications, Push payloads, Telegram handoff, failure redaction and Cairo time formatting. No external notification provider was contacted.

The [legacy migration plan](PHASE_5_LEGACY_DATA_MIGRATION_PLAN.md) and [security review](PHASE_5_SECURITY_REVIEW.md) record the mapping and security decisions.

## Boundaries and remaining risks

- No production database, deployment or production migration was touched. Existing migrations and Vite production routes remain unchanged.
- Hosted Auth settings, proxy origin and cookie behavior need deployment review. Configure the trusted server-side `PHANTOMS_APP_ORIGIN` when the public origin differs from the Next request URL.
- Push and Telegram were tested with controlled adapters and local database handoff. Real provider delivery, operating-system notification permissions and device behavior remain unverified.
- Direct task RPC URL constraints are less strict than the web URL parser. A separately reviewed additive constraint can enforce the full policy for direct clients.
- Legacy identity conflicts, historical ranking gaps and cutover require separate approval and reconciliation. No legacy data was migrated.

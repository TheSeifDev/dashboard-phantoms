# Phase 4 verification

Phase 4 remains open pending approval. No production database was contacted or migrated.

## Scope

The new migration creates isolated work tables and scoped RPCs. Legacy task data and existing migrations are unchanged. Commands lock assignments, verify current access, and record idempotency receipts, history, performance events and outbox jobs transactionally.

The target Next.js task routes use the user bearer token. The Vite routes remain unchanged. The worker delivers in-app notifications, sends Web Push, and hands Telegram messages to the existing deduplicated queue.

## Verification

[GitHub Actions run 51805627694](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51805627694)
passed on commit `4e399a7`. Both the checks and database jobs succeeded.

- Shared domain, API, UI and config typechecks passed.
- `npx tsx --test ../tests/foundation/*.test.ts` passed 21 tests with 0 failures.
- Next.js typecheck, lint and build passed. Lint reported 0 warnings.
- Vite lint and build passed. Vite lint reported 2 existing warnings.
- `npx --yes supabase@3.8.0 test db --workdir backend` passed 1,728 assertions in 46 files.
- Tests 44 and 45 passed. The migration chain ended at `20261225120000`.
- The first run failed the exact schema inventory assertion. Its expected
  table list was updated and the full suite was rerun successfully.

The workflow uses an isolated local Supabase stack on the GitHub runner.
No production credentials are used.

## Remaining risks

- No production cutover or legacy task backfill has been performed.
- External push delivery is at least once. A worker crash after sending can cause a repeat. The existing Vite service worker uses timestamp notification tags.
- Telegram delivery status in the new outbox records handoff to the existing Telegram queue. The downstream queue owns actual delivery.
- Worker scheduling, VAPID configuration and live channel delivery require an approved environment.
- Foreign keys on the new tables may affect existing member erasure after new work data exists. Review the retention and erasure policy before cutover.
- The target login requires signing in again after cookie expiry. Browser-level end-to-end testing remains outstanding.

## Changed files

The following paths are the complete changes relative to the Phase 3 gate commit.

- `.github/workflows/phase-3-database-gate.yml`
- `.gitignore`
- `apps/web/README.md`
- `apps/web/app/[workspace]/tasks/[assignmentId]/page.tsx`
- `apps/web/app/[workspace]/tasks/page.tsx`
- `apps/web/app/api/work/session/route.ts`
- `apps/web/app/api/work/tasks/route.ts`
- `apps/web/app/layout.tsx`
- `apps/web/app/login/page.tsx`
- `apps/web/app/page.tsx`
- `apps/web/app/team/[teamId]/tasks/[assignmentId]/page.tsx`
- `apps/web/app/team/[teamId]/tasks/page.tsx`
- `apps/web/lib/task-detail-client.tsx`
- `apps/web/lib/task-gateway.ts`
- `apps/web/lib/task-list.tsx`
- `apps/web/lib/task-page.tsx`
- `apps/web/next.config.ts`
- `apps/web/package-lock.json`
- `apps/web/package.json`
- `apps/web/tsconfig.json`
- `apps/web/worker/run-outbox.ts`
- `backend/supabase/migrations/20261225120000_work_task_slice.sql`
- `backend/supabase/tests/database/01_schema_and_posture.test.sql`
- `backend/supabase/tests/database/07_admin_member_projection.test.sql`
- `backend/supabase/tests/database/25_member_app_usage.test.sql`
- `backend/supabase/tests/database/45_work_task_slice.test.sql`
- `docs/PHASE_3_INTEGRATION_GATE.md`
- `packages/api/src/index.ts`
- `packages/api/src/notification-outbox.ts`
- `packages/api/src/task-commands.ts`
- `packages/domain/src/index.ts`
- `packages/domain/src/task-workflow.ts`
- `packages/ui/src/TaskDetail.tsx`
- `packages/ui/src/index.ts`
- `packages/ui/src/tokens.css`
- `tests/foundation/notification-outbox.test.ts`
- `tests/foundation/task-workflow.test.ts`
- `docs/PHASE_4_VERIFICATION.md` (local report)

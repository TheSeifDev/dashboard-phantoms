# Main rebuild recovery audit

## Ref verification

- Main 4d51a26f5ab8dfe463eda9e3fe36a4ef8b1c9f95
- Integration 439978acabb0c3ad5f49b85c978238d47ed5d065
- Main is an ancestor of integration. Integration is 10 commits ahead and 0 behind.
- PR 81 is present as the integration merge commit. Closed PRs 82 and 83 were not treated as merged.
- Safety branch audit/main-before-rebuild-recovery points to the original main SHA.

## Findings

Phase 2 is already in main. The integration commit contains the Phase 3 identity and workspace contracts, database gate and Phase 4 task slice. The graph and file inventory below establish the exact difference.

The [integration push gate](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51812950005) passed. The separate runtime-validation PR run 51816463008 failed because the forward manifest omitted two existing migration files. Recovery registers their Git blob checksums and updates inventory tests. Their production status remains unreconciled. No SQL was rewritten.

No tracked deletions appear in the main-to-integration diff. The working tree was clean before checkout and no deleted paths were staged. The 12 historical paths were not supplied for independent per-file confirmation.

No frontend application files differ from main. A frontend inventory test needed an assertion update. The deployment and APK workflow path filters now exclude that test and workflow-only edits to prevent an automatic release during recovery. No production database, credentials, deployment or migration application was used.

## Verification

- Integration gate 51812950005 passed 1,728 database assertions across 46 files, including tests 44 and 45.
- Local shared package typechecks and 21 foundation tests passed.
- Local Vite and Next.js typechecks, lint and builds passed.
- The local manifest validation and 28 manifest tests passed against a Git archive with original LF bytes. Windows working-tree CRLF changes cause raw checksum differences.
- Local Docker is unavailable. Database validation uses the disposable GitHub Actions stack.

## Merge decision

The original integration branch was not ready to merge because of the manifest failure. The recovery branch includes the metadata correction and a gate for pull requests and main. Merge is conditional on all recovery PR checks passing and a final diff review. Production migration application remains a separate operation.

## Commits in integration missing from main

- 439978acabb0c3ad5f49b85c978238d47ed5d065 Merge pull request #81 from TheSeifDev/rebuild/phase-4-tasks
- b4c4d80aa0fca24e0385c2f0ca263118c2a68f84 ci: run verification on all rebuild branches
- 87f08d0a65a54b81dff231c38cca9df903164b32 docs: record Phase 4 verification results
- 4e399a74eb18bd4c1657f9af989a1d9681e546a0 Connect workspace navigation and strengthen task gate coverage
- 49a0cbb1f79d2cf7be4bb2b305d8ed3d5b94617a Update exact schema inventory for additive task tables
- 2a58cc2f93b8aff9c90d3d7b9a26726c798cbd60 Implement additive task workspace slice and notification outbox
- f11e201408e337745c5003174d113a79db988f7f Use npx for disposable Supabase CLI invocations
- 5f48e8e9a288751abf524927d2c7108afec3196c Align both JWT claim settings in revoked session fixture
- f839e01df1b61275e7f428dbfd5276b2cd7dd98b Fix database gate assertions for current migrations and public RPC
- 27f4f586591c83627d8980cd0100646e4e92acf1 Add disposable Phase 3 database gate workflow

## Files differing between main and integration

- A .github/workflows/phase-3-database-gate.yml
- M .gitignore
- M apps/web/README.md
- A apps/web/app/[workspace]/tasks/[assignmentId]/page.tsx
- A apps/web/app/[workspace]/tasks/page.tsx
- A apps/web/app/api/work/session/route.ts
- A apps/web/app/api/work/tasks/route.ts
- A apps/web/app/layout.tsx
- A apps/web/app/login/page.tsx
- A apps/web/app/page.tsx
- A apps/web/app/team/[teamId]/tasks/[assignmentId]/page.tsx
- A apps/web/app/team/[teamId]/tasks/page.tsx
- A apps/web/lib/task-detail-client.tsx
- A apps/web/lib/task-gateway.ts
- A apps/web/lib/task-list.tsx
- A apps/web/lib/task-page.tsx
- A apps/web/next.config.ts
- A apps/web/package-lock.json
- A apps/web/package.json
- A apps/web/tsconfig.json
- A apps/web/worker/run-outbox.ts
- A backend/supabase/migrations/20261225120000_work_task_slice.sql
- M backend/supabase/tests/database/01_schema_and_posture.test.sql
- M backend/supabase/tests/database/07_admin_member_projection.test.sql
- M backend/supabase/tests/database/25_member_app_usage.test.sql
- M backend/supabase/tests/database/44_identity_workspace_gate.test.sql
- A backend/supabase/tests/database/45_work_task_slice.test.sql
- M docs/PHASE_3_INTEGRATION_GATE.md
- A docs/PHASE_4_VERIFICATION.md
- M packages/api/src/index.ts
- A packages/api/src/notification-outbox.ts
- A packages/api/src/task-commands.ts
- M packages/domain/src/index.ts
- A packages/domain/src/task-workflow.ts
- A packages/ui/src/TaskDetail.tsx
- M packages/ui/src/index.ts
- M packages/ui/src/tokens.css
- A tests/foundation/notification-outbox.test.ts
- A tests/foundation/task-workflow.test.ts

## Recovery-only changes

- Forward migration manifest and its inventory tests register the two missing files.
- Rebuild verification workflow now checks migration inventory and runs on main and PRs to main.
- This audit records the recovery decision.
- The frontend inventory test reflects the four pending forward entries.
- Deployment and APK trigger filters exclude the inventory-only test and workflow edits. A regression test checks these guards.

# Phase 6 verification

## Status

Phase 6 is in progress. The rebuild branch contains the shared shell and scoped feature implementations. Full cutover parity and manual visual review remain outstanding. Do not remove legacy routes or merge until the outstanding work is verified.

## Verification commands

- Shared package TypeScript checks for domain, api, ui and config
- `cd frontend; npx tsx --test ../tests/foundation/*.test.ts`
- `npm run typecheck --prefix apps/web`
- `npm run lint --prefix apps/web`
- `npm run build --prefix apps/web`
- `npm run lint --prefix frontend`
- `npm run build --prefix frontend`
- `node backend/scripts/migration-manifest.mjs`
- `node --test backend/scripts/migration-manifest.test.mjs backend/scripts/forward-migrations.test.mjs backend/scripts/product-migration-dry-run.test.mjs`
- CI starts disposable local Supabase, checks migration history, runs the database suite and runs Playwright against synthetic accounts.

The local shared suite passed 32 tests. Package typechecks, both application builds, Next typecheck and lint, and Vite lint passed. The migration inventory and dry-run suite passed 31 tests on a Git archive snapshot. Vite reports existing lint and bundle-size warnings. Migration checksum verification is run on the Git archive snapshot because Windows checkout line endings can change working-tree checksums.

## Scope and limitations

See the migration map for route coverage and the UI and security reports for verification boundaries. The dry-run tool produces mappings, conflicts, ranking reconciliation and rollback keys without writes or deliveries. It requires a reviewed local snapshot and cannot perform a cutover.

No production database, production credentials or deployment was used. The Vite feature code and existing migration files remain unchanged. No production migration was applied.

## CI

The [successful disposable gate](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51828294321) verified commit `7b3750221ae8d44079b86d39a785feeccece19bb`. The [evaluation gate](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51829815838) passed migration and SQL tests. Browser runs 51829268120 and 51829444223 failed on a payment form selector. Run 51830297943 also found ambiguous alert and decision selectors. The form labels and test selectors were subsequently corrected. The current head requires its own completed gate.

The PR remains a draft until the remaining feature parity and visual review work is complete. Do not merge while these items or CI checks remain open.

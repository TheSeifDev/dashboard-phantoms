# Migration Integrity Review

Date: 2026-12-26
Branch: `rebuild/phase-8-production-onboarding`
Base `main`: `246665ae3ffc205450956caff948e01ecf730ec7`
Supabase project: PHANTOMS, ref `wxwoaputugxwysuhcebv` (eu-west-2, Postgres 17.11, Free plan)

This review is read-only against production. No SQL was executed with commit semantics, no migration file was edited, no migration history row was changed, and no table, policy, function or data row was modified.

## 1. Summary of the previous failure report

The previous handoff reported 4 failing manifest tests, 4 failing forward-migration tests and SHA-256 mismatches. None of these reproduce on a clean LF checkout of `main`:

| Check | Command | Result |
| --- | --- | --- |
| Repository manifest validation | `node backend/scripts/migration-manifest.mjs` | `valid` (before this branch: 11 pending / 73 applied; after: 10 pending / 74 applied) |
| Manifest tests | `node --test backend/scripts/migration-manifest.test.mjs` | 15 passed, 0 failed |
| Forward migration tests | `node --test backend/scripts/forward-migrations.test.mjs` | 13 passed, 0 failed |
| Combined manifest, forward, safety and product dry-run tests | see §6 | 36 passed, 0 failed |

The SHA-256 values recorded in `production-initialization-manifest.json` and `forward-migration-manifest.json` match the current bytes of all 108 canonical SQL files. The original failure was reproduced only on a Windows working tree: CRLF checkout rewrites change the raw SHA-256 of every file. `docs/MAIN_REBUILD_RECOVERY_AUDIT.md` already documents this ("Windows working-tree CRLF changes cause raw checksum differences"). It is an environment artifact, not tampering.

## 2. Root cause of the reported mismatches

There were two independent causes.

**Cause A — line-ending artifact (environment).** Raw SHA-256 is computed over bytes. A `core.autocrlf` or `text=auto` checkout on Windows stores CRLF, so every hash differs. On Linux/CI (LF) all 108 hashes match. Fix: always run the manifest gate from a clean LF checkout; optionally add `.gitattributes` `*.sql text eol=lf` in a later, separately reviewed change.

**Cause B — stale status metadata (repository).** `20261126130000_team_rpc_scope_isolation.sql` was registered `not_applied`, but it is applied in production as remote version `20261128215612` (content identical after whitespace normalization). The previous audit note "production status remains unreconciled" referred to exactly this kind of drift. This branch corrects the metadata only; the SQL file and its SHA-256 are unchanged.

## 3. Remote migration history comparison

Production `supabase_migrations.schema_migrations` contains 100 rows. 24 are the initialization chain (repo files renamed to `20261114…` canonical versions), 76 are forward migrations. All 24 initialization entries match their canonical files byte-for-byte (whitespace-normalized comparison identical for 24/24).

Forward entries, compared against the checked-in SQL:

| Classification | Count | Meaning |
| --- | --- | --- |
| Identical (raw bytes) | 29 | Remote statement text equals the file |
| Identical modulo comments / `COMMENT ON` / `BEGIN;…COMMIT;` | 13 | Applied by a tool that stripped comment lines, `COMMENT ON` statements and transaction wrappers, and reflowed whitespace |
| Reformatted only (spot-checked) | 18 | Same stripping plus line joining (e.g. `RETURNS JSONB LANGUAGE …` on one line). `team_profiles`, `member_internal_teams`, `reference_links` verified token-identical |
| Applied without statement text | 13 | Applied through the Dashboard/older tooling that did not record `statements` (e.g. `telegram_bot`, `admin_capabilities`, `icpc_hub_*`, `ledger_bulk_due`) |
| Genuinely not applied | 10 | Listed in §5 |

Spot checks: `team_profiles` (`e41d562`) and `member_internal_teams` (`3240a73`) were each committed once and never edited afterwards; the only differences from the remote copy are the comment header, the `COMMENT ON` line, and `BEGIN;/COMMIT;`.

Two remote rows do not correspond to any file on `main`:

| Remote version | Name | Explanation |
| --- | --- | --- |
| `20261128101347` | `task_submission_feedback` | Vite-era migration applied in production from `feat/task-submission-feedback` (`4133ae7`). Content is byte-identical (whitespace-free) to `20261128110000_task_submission_feedback.sql` on that branch. Removed from `main` during the rebuild. |
| `20261128215732` | `team_internal_project_workspace` | Vite-era migration applied from `feat/internal-team-project-workspace` (`6f927c6`, `eb4f950`). Byte-identical (whitespace-free) to that branch's file. Removed from `main` during the rebuild. |

Neither is tampering. Both are legacy forward migrations whose objects still exist in production and are not deleted. They are documented here rather than added to the manifest because their source files are no longer on `main`.

One further drift: `20261130120000_security_audit_remediation.sql` is registered pending, but part of it is already in production without a history row — `icpc_activity`, `icpc_calendar`, `icpc_contest_detail`, `icpc_notes` and `meeting_audience_members` exist; `reject_inactive_meeting_audience`, `reject_inactive_reference_team` and `telegram_member_projects` do not. The file only uses `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS` and `CREATE TRIGGER`, so re-applying it is idempotent.

## 4. Integrity verdict

- Manifest SHA-256 mismatches: environment artifact (CRLF). No file was modified after registration; `git log` shows one commit per applied file, and the two-commit cases (`member_internal_teams_status_filter`, `member_password_join_identity_adoption`, `ledger_series_window_fix`) were renames/resequencing before application.
- No evidence of a migration being rewritten after application, tampered with, or deleted from history.
- The metadata defect is fixed on this branch: `team_rpc_scope_isolation` is now `applied` at `20261128215612`.

## 5. Migrations still not applied to production

These are required by `apps/web` (it calls `work_*` and `product_*` RPCs that do not exist yet):

| Version | File | Nature |
| --- | --- | --- |
| 20261130120000 | `security_audit_remediation` | `CREATE OR REPLACE FUNCTION`, trigger replace; partially applied already |
| 20261206160000 | `task_edit_deadline_and_telegram_notify` | Adds RPCs; contains one data `UPDATE` (see below) |
| 20261225120000 | `work_task_slice` | New `work_*` tables and RPCs (additive) |
| 20261226120000 | `product_member_snapshot` | RPC |
| 20261226130000 | `product_task_targets` | RPC |
| 20261226140000 | `product_inbox` | RPC + `work_in_app_notifications` |
| 20261226150000 | `product_publish_announcement` | RPC |
| 20261226160000 | `product_performance_evaluation` | RPC |
| 20261226170000 | `product_targeted_announcement` | RPC |
| 20261226180000 | `work_task_edit` | RPC |

Destructive-statement scan of the 10 files: no `TRUNCATE`, no `DELETE`, no `ALTER TABLE … DROP`, no `DROP TABLE`. The only `DROP` statements are `DROP POLICY IF EXISTS` / `DROP TRIGGER IF EXISTS` followed by recreation.

Data impact of `20261206160000`: the `UPDATE public.tasks` rewrites `deadline_date` for rows stored as `…T23:59:59.999Z` (UTC) to the Africa/Cairo end of the same calendar day. Production currently has 15 tasks, 14 of which match the pattern. A checkpoint export of those 14 rows (id and current `deadline_date`) will be captured before application, and the same transformation is reversible (`…T23:59:59.999Z` can be regenerated from `deadline_date`).

## 6. Verification run on this branch

```text
node backend/scripts/migration-manifest.mjs
node --test backend/scripts/migration-manifest.test.mjs backend/scripts/forward-migrations.test.mjs \
  backend/scripts/migration-deployment-safety.test.mjs backend/scripts/product-migration-dry-run.test.mjs
```

Result: manifest valid; 36 tests, 36 passed, 0 failed. Disposable-database verification is delegated to the `Rebuild Verification Gate` GitHub Actions workflow on the pull request.

## 7. Safety confirmations

- No secret was printed or committed. Supabase was accessed through the connected MCP server; all queries were `SELECT`.
- No production data was modified.
- No migration history row was modified.
- The 12 pre-existing deleted files were not touched.

## 8. Remaining risks

1. 18 applied migrations could not be proven token-identical automatically (reformatting). They are never re-run, so this only affects audit fidelity.
2. Two legacy production migrations have no file on `main`. Deleting their objects is out of scope and forbidden.
3. Applying the 10 pending migrations to production changes real data in 14 task rows (deadline format) and adds new tables/RPCs. Backward compatibility with the Vite app holds because no legacy table, column or RPC signature is removed; the legacy `tasks` table is only updated in its deadline text format, which the Vite UI renders as a date.

# Same-Database Deployment Verification

Date: 2026-12-26. Database: PHANTOMS Supabase project `wxwoaputugxwysuhcebv` (free plan, no PITR). Code: PR #91 (`rebuild/phase-8-forward-migrations`), based on `main` `3da7a78`.

## Decision

apps/web uses the existing PHANTOMS database as the single source of truth. No second database, branch or project was created. Vercel serves apps/web from the same `wxwoaputugxwysuhcebv` project that the Vite rollback app uses, so members, teams, tasks, submissions, notes, evaluations, ranking, Web Projects, ICPC, Ledger, meetings, Telegram state and GitHub data are shared and never copied.

## Forward-only proof for the 10 migrations

| Migration | Effect | Destructive statements |
|---|---|---|
| 20261130120000_security_audit_remediation | CREATE OR REPLACE of meeting/reference/ICPC RPCs, two new triggers, telegram_member_projects | none |
| 20261206160000_task_edit_deadline_and_telegram_notify | one UPDATE of legacy deadline strings (14 rows), CREATE OR REPLACE RPCs/trigger, guarded patch of owner_team_console | no DELETE/TRUNCATE/DROP TABLE/DROP COLUMN |
| 20261225120000_work_task_slice | new `work_*` tables (empty), RLS, scoped RPCs | none; no existing table altered |
| 20261226120000..20261226170000 (6 product migrations) | new `product_*` RPCs | none |
| 20261226180000_work_task_edit | ADD COLUMN `edit_version` (default 0) on empty `work_tasks`, new `work_task_edits` table, `work_edit_task` RPC | none |

Grep audit of all 10 files: 0 `DELETE`, 0 `TRUNCATE`, 0 `DROP TABLE`, 0 `DROP COLUMN`, 0 `CREATE INDEX CONCURRENTLY`, 0 `ALTER TYPE ... ADD VALUE`.

## Checkpoint (taken before any production write)

Stored outside the repository in `/home/ubuntu/checkpoints/2026-12-26_pre-forward-migrations.json`. It holds the 14 task rows whose `deadline_date` changes (id → old value), the unaffected row (task 19), and a ready-to-run rollback statement:

```sql
UPDATE public.tasks SET deadline_date = v.old
FROM (VALUES (3,'2026-12-06T23:59:59.999Z'), ... ,(18,'2026-12-12T23:59:59.999Z')) AS v(id, old)
WHERE tasks.id = v.id;
```

Row counts before apply (pg_stat_user_tables, 16:16 UTC+2): tasks 15, members 36, team_memberships 35, notes 23, member_evaluations 27, task_contribution_events 54, telegram_outbox 648, meetings 7, web_projects 1, icpc_notes 1, member_password_audit 214.

## Dry-run finding (production-only failure)

The production dry-run of `20261206160000` failed with `TEAM_TASK_WRITE_FORBIDDEN` from `tasks_guard_team_task_mutation()`, which was introduced in `20261126130000_team_rpc_scope_isolation` (remote `20261128215612`). The guard rejects every team-task UPDATE without an authenticated actor; a migration runs without a JWT. CI had passed only because the disposable PG17 `tasks` table is empty, so no row-level trigger fired.

Forward-only fix in the pending file (never applied anywhere before): wrap the backfill in `ALTER TABLE public.tasks DISABLE TRIGGER tasks_guard_team_task_mutation;` … `ENABLE TRIGGER` inside the migration transaction. If anything fails, the transaction rolls back and the guard stays enabled. Re-run inside BEGIN/ROLLBACK: 14 rows corrected, 0 rows left in the old `T23:59:59.999Z` format, `telegram_format_deadline('2026-12-06T21:59:00Z')` = "6 ديسمبر 2026".

## Application log (UTC)

| Source version | Remote version | Name |
|---|---|---|
| 20261130120000 | 20261226141916 | security_audit_remediation |
| 20261206160000 | 20261226141940 | task_edit_deadline_and_telegram_notify |
| 20261225120000 | 20261226142035 | work_task_slice |
| 20261226120000 | 20261226142051 | product_member_snapshot |
| 20261226130000 | 20261226142106 | product_task_targets |
| 20261226140000 | 20261226142111 | product_inbox |
| 20261226150000 | 20261226142123 | product_publish_announcement |
| 20261226160000 | 20261226142128 | product_performance_evaluation |
| 20261226170000 | 20261226142133 | product_targeted_announcement |
| 20261226180000 | 20261226142138 | work_task_edit |

Each was applied through the Supabase migration tool, one transaction per migration, with the exact repository file content.

## Post-apply verification (16:21 UTC+2)

- Row counts unchanged: tasks 15, members 36, team_memberships 35, notes 23, telegram_outbox 648.
- 14 legacy deadline rows now `2026-12-xxT21:59:00Z` (Africa/Cairo 23:59); 0 rows left in the old format.
- `tasks_guard_team_task_mutation` is enabled again (`tgenabled = O`).
- 17 new routines exist: work_task_command, work_task_detail, work_edit_task, work_my_notifications, work_task_list, work_outbox_claim/finish, work_deliver_in_app, work_deliver_telegram, work_assert_access, work_emit, work_push_subscription, product_member_snapshot, product_update_member_profile, product_task_targets, product_my_announcements, product_mark_inbox_read, product_publish_announcement, product_create_evaluation, product_publish_targeted_announcement, team_update_task, team_notify_task, admin_notify_task, telegram_format_deadline, meeting_audience_members, member_references.
- Anon REST calls to `product_member_snapshot`, `product_my_announcements`, `work_my_notifications` return `42501 permission denied` (authenticated-only, as designed).
- Manifest: 24 init + 108 files, 84 applied / 0 pending; migration suites 41/41 pass.

## Backward compatibility with the Vite app

No table, column, policy grant or RPC used by `frontend/` was removed. The only changed legacy data is `deadline_date` formatting, which the Vite app renders as a date, and the corrected value is still the same calendar day in Cairo. The guard trigger is re-enabled and unchanged in behaviour after the backfill.

## Containment / rollback

If a defect is found, the database part is contained as follows: the 10 migrations add only new objects plus the deadline backfill; reverting the backfill is the single UPDATE above. Dropping the new `work_*` tables is not needed and is not planned, because they are empty and unused by the Vite app. There is no destructive rollback.

# Legacy task command migration review

Status: proposed and tested only in disposable database CI. **Not applied to production.**

## Scope

`backend/supabase/migrations/20261230190000_work_legacy_task_commands.sql` adds two authenticated RPCs:

- `work_legacy_task_snapshot_v1` reads a legacy `public.tasks` row for a manager who has live session and task permission in the selected workspace. It returns an edit token derived from the locked row contents.
- `work_legacy_task_action_v1` edits legacy metadata, accepts a member submission, approves a submission, or requests a revision. The selected workspace, authenticated user, active team/member, assignment, and current tracking state are checked in the database. The request ID and result are persisted in the existing `work_command_receipts` table in the same transaction. Duplicate request IDs return the original result.

Existing `team_update_task`, `team_review_task`, and `approve_task_submission` functions remain in charge of team edit and approval scoring. No existing migration, table definition, RLS policy, or Vite route is changed. The RPC grants are limited to `authenticated`; `anon`, `service_role`, and public execute are revoked. The Next.js route forwards the user's own session token and does not use a service-role key.

## Impact and compatibility

Affected data on an authorized command: the selected row in `public.tasks`, its `tracking` JSON for the authenticated member, and existing team/member metrics written by the existing review functions. The edit path changes only title, description, deadline, assignees, and bonus points. Existing tracking keys are preserved. Historical Vite task pages and RPC signatures remain available. Edits and review commands are unavailable on a database that has not received this migration; the UI reports that error instead of writing through another path.

## Verification and rollback

The disposable database test `55_legacy_task_commands.test.sql` exercises Owner, Admin, Head, Monitor, Member, wrong workspace, cross-team, cross-member, duplicate request, stale edit, revision, approval, and revoked permission. It rolls all fixture data back. The browser test uses synthetic data and never calls a real account.

Before any production application, compare the migration inventory and the `public.tasks` column and trigger definitions against the production project, take a verified backup, and obtain explicit approval for the exact migration and impact. Do not apply the migration automatically. Rollback of the application is to disable the new UI controls and route. If the RPCs must be withdrawn after traffic stops, revoke `authenticated` execute and drop only these two new functions after checking dependencies; do not reverse or delete historical task data or scoring rows. Restoring command effects requires an approved, record-specific correction because approvals may already have changed scores.

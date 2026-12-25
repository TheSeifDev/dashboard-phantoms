# Phase 5 legacy data migration plan

This is a planning document. No production data has been queried, copied, or changed for this plan. Confirm the deployed schema and obtain a separately approved, read-only snapshot before estimating volumes or scheduling cutover.

## Source inventory and proposed mappings

| Source | Proposed destination and rules |
| --- | --- |
| `members`, `member_auth_bindings`, `teams`, `team_memberships`, `admin_accounts`, `team_admin_assignments` | Resolve existing canonical member and Auth IDs first. Preserve explicit team memberships and scoped roles. Legacy free-text `members.team` is a review hint, never an access grant. Owner and Admin require explicit global grants. Head and Monitor require an active team seat and explicit section permissions. Preserve Member Portal access for leaders with a valid member binding. Quarantine unmatched or ambiguous identities. |
| `tasks` | Map each legacy task ID to a new task and each explicit assigned member to an assignment. Expand `ALL` only with a documented historical membership snapshot. Unknown membership or duplicate targets require review. Preserve titles, descriptions, and source IDs in an external mapping ledger. Parse `deadline_date` only with an approved timezone and format. |
| `tasks.tracking` | Map known status values to assignment states after reviewing the actual values. Preserve notes and validated HTTP(S) submission links. Do not invent missing submissions, reviewers, timestamps, or approval history. Keep uncertain records in the legacy read-only view until resolved. |
| `notes`, `member_evaluations`, `member_strikes` | Retain original author, target, kind, grade, points, feedback, timestamps and source IDs. Link `bonus_note_id` to the source note so a single evaluation is not counted twice. Preserve strike history and its evaluation relationship. Unlinked names require manual identity matching. The task slice has no equivalent general notes or evaluation table, so retain these in legacy storage until a separately approved destination exists. |
| `task_contribution_events`, `member_infinite_bonus_events`, member ranking fields | Preserve approval and reversal events with provenance. Legacy snapshots are incomplete and cannot establish a full timeline. Keep infinite-bonus state separate from numeric points. Map only verified approvals to performance events and reconcile reversals before calculating totals. Keep evaluation points and bonus notes separate from task points. |
| `work_notification_outbox`, `work_in_app_notifications`, `telegram_outbox` | Preserve delivery state and dedup keys in a read-only inventory. Historical notifications must never be enqueued for delivery. Import visible history only after an explicit retention decision and with stable source keys. |
| `meetings`, `meeting_attendance` | Preserve scheduled instants, duration, mode, location or URL, audience and attendance method. Render instants in Africa/Cairo. Retain legacy scheduling until a separately approved scheduling destination exists. Never infer historical attendance from a current audience. |

## Conflicts and ranking

Use a source-table/source-primary-key mapping ledger with target IDs, source fingerprint, transformation version and outcome. Use a unique source key to make reruns safe. Reject conflicting mappings and changed fingerprints for review. Match identity by verified binding and normalized email, never by display name alone. Duplicate submissions require evidence of distinct versions. Preserve ambiguous records without granting access.

Calculate rankings in a dry run from approved, non-reversed task contributions and independently authorized evaluation adjustments. Reconcile per-member totals against the legacy display and document differences from incomplete snapshots, reversals, infinite bonuses and historical team changes. Do not count the same legacy approval and new performance event twice. Obtain approval for tie-breaking and any retrospective team attribution before cutover.

## Dry run and validation

1. Take an authorized encrypted snapshot in an isolated environment with outbound delivery disabled. Inventory counts, nulls, distinct statuses, invalid dates, duplicate targets and identity mismatches without exporting credentials or message destinations.
2. Transform into staging records with stable source keys. Produce rejected-record and mapping reports. Run twice and compare fingerprints and counts.
3. Validate foreign keys, scope, role grants, timestamp conversions, state transitions, per-member totals, and sampled source-to-target records. Check cross-member and cross-team denial with synthetic accounts.
4. Obtain sign-off on exceptions and reconcile counts and totals. Retain an audit trail with restricted access and an agreed retention period.

## Rollback and cutover

Plan a separately approved maintenance window and a final read-only delta snapshot. Record source watermarks and reconciliation results. Keep legacy data intact and use a reversible read-routing switch only after validation. If validation fails, keep legacy routing active. If a post-cutover issue occurs, switch reads and writes back under an approved recovery procedure and reconcile any new writes from the mapping ledger before retrying. No destructive cleanup or production migration is authorized by this plan.

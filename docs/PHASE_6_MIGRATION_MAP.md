# Phase 6 migration map

Baseline `72e5cd3967ceb0d03e2691b3a136b5c0b2708e0e`. Inventory follows `frontend/src/router/index.tsx`, the sidebar groups, and the feature APIs. Legacy routes remain available throughout this phase. The images supplied with the request are visual references. The existing Main Dashboard remains the protected design anchor.

## Route and feature inventory

| Legacy route or section | Next destination | Data and behavior to preserve |
| --- | --- | --- |
| `/`, `/login`, `/admin/login` | `/`, `/login` | One verified Auth session, authorized workspace selection and safe return paths |
| `/forgot-password`, `/member/recovery`, `/admin/forgot-password`, `/admin/recovery/callback`, `/admin/set-password`, `/join[/:token]`, `/reset[/:token]` | `/account/recovery`, `/account/join` | Existing invitation, recovery and password safety contracts; retain legacy handlers until parity is verified |
| `/admin/dashboard` | `/admin/dashboard` | Preserve Main Dashboard design and authorized metrics |
| `/portal` | `/member` | Member summary and links to assigned work |
| `/admin/tasks`, `/portal` task cards | `/admin/tasks`, `/member/tasks` and detail routes | Assignment, submission, review, version conflicts and event history |
| `/admin/teams`, `/admin/teams/:teamId`, `/team`, `/team/:teamId`, `/portal/team` | `/admin/teams`, `/team/:teamId`, `/member/team` | Owner management, scoped roster, goals, plan, tasks, notes, ranking, announcements, fields and ledger; preserve Head/Monitor member access |
| `/admin/members`, `/admin/members/experience` | `/admin/members`, `/admin/members/experience` | Roster, invitations, review queue, custom fields, profile and account requests |
| `/admin/evaluations`, `/admin/notes`, `/admin/ranking`, member evaluation and ranking panels | `/admin/performance`, `/member/performance`, `/team/:teamId/performance` | Separate evaluation, note, strike and contribution provenance within a unified presentation; no duplicate points |
| `/admin/web-projects`, `/admin/web-projects/ideas`, `/projects`, `/projects/:projectId`, `/timeline`, `/agile`, `/tasks`, `/reports`, `/resources` under `/admin/web-projects` | `/admin/web-projects` and corresponding subroutes | Project ownership, ideas, milestones, task reviews, reports, resources and audit |
| `/portal/projects`, `/portal/projects/:projectId` | `/member/projects`, `/member/projects/:projectId` | Project membership and scoped project workspace |
| `/admin/icpc/*`, `/portal/icpc/*` | `/admin/icpc`, `/member/icpc` and sections | Overview, training, problems, contests, team, calendar, knowledge and analytics |
| `/admin/ledger`, `/portal/ledger`, team ledger panel | `/admin/ledger`, `/member/ledger`, `/team/:teamId/ledger` | Entries, dues, payment decisions and team scope |
| `/admin/meetings`, `/portal/meetings` | `/admin/meetings`, `/member/meetings` | Cairo scheduling, audiences, attendance and scanning |
| `/admin/references`, `/portal/references` | `/admin/references`, `/member/references` | Reference links and scoped management |
| `/admin/announcements`, member announcements | `/admin/announcements`, `/member/notifications` | Announcement audiences and notification history |
| `/admin/telegram`, `/admin/whatsapp` | `/admin/communications` | Telegram administration and delivery status, controlled external dispatch |
| `/admin/ai-assistant` | `/admin/assistant` | Authorized assistant conversations and server-side provider access |
| `/admin/admins` | `/admin/access` | Owner-only capability management |
| `/portal/settings`, account controls | `/member/settings`, `/account/settings` | Profile, preferences and account recovery |
| `/download` | `/download` | Existing application download remains available until distribution parity is reviewed |

## Migration sequence

1. Establish a shared shell and server-derived workspace navigation. Keep the Vite application available.
2. Connect scoped read paths and commands to existing authoritative RPCs. Verify every role and scope before enabling navigation.
3. Build local-only dry-run mappings and reconciliation using the Phase 5 plan. Preserve source IDs and historical provenance.
4. Verify responsive and security behavior in disposable CI. Review feature parity and list remaining gaps before any cutover.

## Data boundaries

The Phase 5 legacy migration plan remains authoritative for conflicts, ranking, rollback and cutover. No production data migration is authorized. Existing legacy tables and migrations remain unchanged. Each destination in this map is a target until its implementation and checks are recorded in the Phase 6 verification report.

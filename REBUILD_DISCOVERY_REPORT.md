# PHANTOMS Rebuild — Discovery Report

**Status:** Discovery complete; implementation not started  
**Repository:** `C:\projects\phantoms`  
**Observed branch:** `main` at `c936523`  
**Inspection basis:** current working tree, source/configuration, Supabase migrations/functions/tests, CI/mobile configuration, and all files in `PHANTOMS_REBUILD_SPEC/`

## 1. Executive summary

PHANTOMS is a production-oriented React 19 + Vite SPA backed by Supabase Auth, PostgreSQL/RLS, RPCs, Edge Functions, PWA, and a Capacitor Android shell. It has meaningful security and regression coverage, but it has grown as a sequence of feature additions and repairs rather than as one domain model.

The current product has two principal portals:

- Member portal at `/portal` with tasks, evaluations, announcements, meetings, references, ledger, ranking, Web Projects, ICPC, and settings.
- Administrative/team surfaces at `/admin` and `/team`, with global admin sections, owner governance, team-scoped management, Web Projects, ICPC, Telegram/WhatsApp, and AI.

The rebuild specification is directionally consistent with the repository but identifies the central architectural issue correctly: concepts and authorization are duplicated across UI guards, two Supabase clients, device-bound member RPCs, admin capabilities, team permissions, and database functions. The largest product-level inconsistencies are:

1. Current identity/session handling is split between an admin Supabase client and a member Supabase client, including a member-to-admin session handoff. The target requires one identity and one session model.
2. Tasks, submissions, reviews, ratings, bonuses, notes, evaluations, strikes, and ranking are represented by overlapping tables/RPCs rather than one explicit workflow and performance-event model.
3. Notifications are partly derived from polling/UI state, partly from direct dispatch calls, and partly from Telegram/Push functions. The target requires domain events and deduplicated delivery jobs.
4. The Vite SPA route/layout structure does not yet match the target workspace-first route model. Several route variants render the same page.
5. The database contains 100 forward migrations, 84 created table names, 362 created function names, and 89 policy definitions. This is valuable production history, but it is also a high-risk migration surface that must be preserved and mapped rather than rewritten destructively.

No application source code, migration, configuration, deployment setting, or test was changed for this report. The only new file is this report.

## 2. Repository and dependency graph

### 2.1 Current repository layout

```text
.
├── frontend/                         React/Vite application and Capacitor Android project
│   ├── src/
│   │   ├── router/                   React Router route tree and route guards
│   │   ├── features/                 21 feature areas
│   │   ├── components/               layout, brand, motion, shared UI
│   │   ├── lib/                      Supabase clients, transport, notifications, utilities
│   │   ├── store/                    Zustand auth/theme/toast/deletion stores
│   │   ├── styles/                   tokens and feature/global CSS
│   │   └── types/                    handwritten database/domain types
│   ├── scripts/                      build, audit, migration, screenshot, security and tests
│   ├── public/                       PWA assets, manifest, offline page, branding
│   └── android/                      Capacitor Android project
├── backend/supabase/
│   ├── migrations/                   100 forward SQL migrations
│   ├── functions/                    9 Edge Function directories
│   ├── tests/database/               45 SQL database tests plus helper
│   └── config.toml                   local Supabase configuration
├── backend/whatsapp-service/         Express/Web Push service
├── backend/whatsapp-bridge/          Baileys QR bridge service
├── audit/                            screenshots, browser scripts and historical reports
├── docs/                             additional product/technical documents
├── specs/                            existing architecture notes
└── .github/workflows/                deployment credential verification, web deploy, APK build
```

### 2.2 Runtime dependency graph

```text
Browser / PWA / Capacitor WebView
        │
        ▼
Vercel static hosting + SPA rewrites + CSP/security headers
        │
        ▼
React 19 + Vite 8 + React Router 7
        ├── Zustand: auth, theme, toast, member deletion
        ├── TanStack Query: server-state queries/mutations/cache
        ├── feature pages and shared layout/UI components
        ├── Supabase admin client ───────┐
        └── Supabase member client ──────┼──► Supabase Auth / PostgREST / RPC / Realtime
                                        │
                                        ├── 100 SQL migrations
                                        ├── RLS policies and SECURITY DEFINER functions
                                        └── Edge Functions
                                             ├── admin invite/delete
                                             ├── member password enrollment/deletion
                                             ├── AI
                                             ├── Push
                                             ├── Telegram bot
                                             └── WhatsApp Cloud task delivery

Admin UI ──► optional HTTP ──► whatsapp-service (Express/Web Push)
Admin UI ──► optional HTTP ──► whatsapp-bridge (Baileys QR session)
```

### 2.3 Frontend feature inventory

| Feature | Files | Main responsibility |
|---|---:|---|
| `auth` | 18 | admin/member login, password/recovery, session guards |
| `members` | 45 | directory, profiles, invitations, settings, deletion, Excel |
| `portal` | 29 | member home, task/evaluation/announcement experience |
| `dashboard` | 18 | current visual anchor, metrics, activity, contribution heatmap |
| `icpc` | 17 | training, problems, contests, calendar, knowledge, analytics |
| `teams` | 23 | team access, management, console/workspace |
| `web-projects` | 22 | ideas, projects, project workspace, agile/resources/reports |
| `ledger` | 13 | team/member dues, entries, decisions, insights |
| `whatsapp` | 10 | Cloud API/QR/diagnostics/task dispatch |
| `meetings` | 8 | meetings and attendance |
| `ranking` | 8 | leaderboard and bonus adjustment |
| `references` | 7 | team/member references |
| `notes` | 6 | operational notes |
| `evaluations` | 5 | evaluations, ratings, strikes |
| `ai-assistant` | 5 | AI operational assistant |
| `app-download` | 4 | PWA/APK download and install guidance |
| `app-usage` | 4 | app usage recording/reporting |
| `app-update` | 3 | version manifest/update banner |
| `admin` | 11 | admin accounts, capabilities, announcements |
| `telegram` | 3 | Telegram settings/linking/member view |

The frontend has no monorepo packages or server-rendered application boundary yet. Its shared API boundary is distributed across feature-local `api.ts` files and direct Supabase calls. Some features use domain RPCs; others still call tables directly.

### 2.4 External/runtime dependencies

- Supabase project identifier in local config: `wxwoaputugxwysuhcebv`.
- Vercel is the web deployment target; frontend rewrites proxy `/api/sb` to Supabase and otherwise serve `/index.html`.
- Supabase Edge Functions integrate with Meta WhatsApp Cloud API, Telegram, Web Push, and external AI providers.
- `backend/whatsapp-service` is an Express/Web Push service.
- `backend/whatsapp-bridge` uses Baileys and an encrypted session file for the unofficial QR bridge.
- Capacitor app id is `com.phantoms.app`; the configured shell points to `https://dashboard-phantoms.vercel.app` and uses `dist`.
- PWA uses a custom service worker with `vite-plugin-pwa` inject-manifest strategy.

## 3. Current route map

### 3.1 Public and authentication routes

| Route | Current behavior |
|---|---|
| `/` | redirects to member portal, admin workspace, or login based on restored state |
| `/login` | member login |
| `/forgot-password` | member forgot password |
| `/member/recovery` | member recovery |
| `/join`, `/join/:token` | member self-registration/invitation |
| `/reset`, `/reset/:token` | member reset/self-registration flow |
| `/download` | app download/install page |
| `/admin/login` | admin login |
| `/admin/forgot-password` | admin forgot password |
| `/admin/recovery/callback` | admin recovery callback |
| `/admin/set-password` | admin invited-password setup |

### 3.2 Member portal routes

| Route | Current feature |
|---|---|
| `/portal` | member home with tab-based task/evaluation/announcement sections |
| `/portal/team` | member team view |
| `/portal/meetings` | member meetings |
| `/portal/references` | member references |
| `/portal/ledger` | member ledger |
| `/portal/ranking` | member ranking |
| `/portal/projects` | member Web Projects index |
| `/portal/projects/:projectId` | member project workspace |
| `/portal/icpc/*` | member ICPC hub and nested pages |
| `/portal/settings` | member settings |

### 3.3 Administrative and team routes

| Route | Current feature/guard |
|---|---|
| `/admin` | admin shell; redirects to first allowed section |
| `/admin/dashboard` | current main dashboard; `dashboard` permission |
| `/admin/members` | member directory; `members` permission |
| `/admin/members/experience` | member experience preview; `members` permission |
| `/admin/meetings` | meetings; `members` permission |
| `/admin/references` | references; `members` permission |
| `/admin/ledger` | ledger; `members` permission |
| `/admin/tasks` | task management/review; `tasks` permission |
| `/admin/evaluations` | evaluations; `ranking` permission |
| `/admin/ranking` | ranking; `ranking` permission |
| `/admin/notes` | notes; `notes` permission |
| `/admin/announcements` | announcements; `announcements` permission |
| `/admin/ai-assistant` | AI; `ai_assistant` permission |
| `/admin/telegram` | Telegram page, currently reached through `whatsapp` permission |
| `/admin/icpc/*` | admin ICPC; currently guarded by `dashboard` permission |
| `/admin/admins` | owner-only admin account governance |
| `/admin/teams` | owner-only team management |
| `/admin/teams/:teamId` | team console; owner/admin/team seat guard |
| `/admin/web-projects` and nested index routes | Web Projects; all use same `WebProjectsPage` shell |
| `/admin/web-projects/projects/:projectId` | project workspace |
| `/admin/whatsapp` | redirect to `/admin/telegram` |
| `/team` | team workspace landing |
| `/team/:teamId` | team workspace for a selected team |
| `*` | redirects to `/login` |

### 3.4 Route findings

- The current route tree is organized around legacy portals and feature pages, not the target Member/Team/Admin workspaces.
- The same Web Projects page is mounted at multiple routes (`/web-projects`, `/ideas`, `/projects`, `/timeline`, `/agile`, `/tasks`, `/reports`, `/resources`), which directly conflicts with the target rule against duplicate routes rendering the same feature shell.
- ICPC is nested under a wildcard page rather than a clearly typed workspace route.
- Admin Telegram is still permissioned and labeled through the legacy `whatsapp` capability.
- Member navigation uses query-string tabs on `/portal` for some primary work while other areas have dedicated routes, creating inconsistent deep-link and status semantics.

## 4. Current domain map

| Current domain | Main frontend areas | Current persistence/contracts | Target interpretation |
|---|---|---|---|
| Identity/auth | `auth`, `store/auth`, Supabase clients | Supabase Auth, member auth bindings, device sessions, password/recovery RPCs | one identity/session model with explicit workspace access |
| Members/profile | `members`, `portal` | `members`, custom fields, profile RPCs, member info submissions | identity projection plus profile/settings domain |
| Admin access | `admin/access` | admin accounts/emails, admin permissions/capabilities, access RPCs | role + permission contract; server-authoritative |
| Teams | `teams`, `portal` | teams, memberships, team seats/assignments, team profiles/goals/metrics | explicit team scope and Head/Monitor roles |
| Tasks | `tasks`, `portal`, team console | `tasks`, tracking JSON, contribution events/ledger, approval RPCs | Task → Assignment → Submission → Review → decision |
| Performance | `ranking`, `evaluations`, `notes`, dashboard | ratings, bonuses, evaluations, strikes, contribution ledger, leaderboard RPCs | append-only Performance Events and projections |
| Communications | `announcements`, `notes`, portal notification center | announcements/recipients/views, notes, push subscriptions, Telegram outbox | domain events → notification jobs → channels |
| Scheduling | `meetings`, ICPC calendar, task deadlines | meetings, attendance, ICPC sessions, task deadline fields | unified schedule/event/reminder model |
| Web Projects | `web-projects`, team console | 30+ Web Project tables and progress views | one project workspace with contextual tabs |
| ICPC | `icpc` | ICPC topics/problems/contests/sessions/ratings/notes/assignments | independent ICPC workspace/permission domain |
| Ledger | `ledger`, team console, Telegram | dues, entries, series, global/team/member ledger RPCs | likely separate finance/operations subdomain; migration mapping required |
| Integrations | `telegram`, `whatsapp`, app APIs | Telegram link/outbox/settings/audit; WhatsApp settings/functions/bridge | delivery adapters, not operational source of truth |
| AI | `ai-assistant`, Edge Function | `phantoms-ai`, Vault/env provider keys | isolated integration with explicit context and audit boundary |
| Mobile/runtime | PWA/app-download/app-update, Capacitor | service worker, push subscription, Android project | stable web contract, thin Capacitor shell |

## 5. Auth and session flow

### 5.1 Current flow

```text
Admin login
  └─ supabase.auth.signInWithPassword
      └─ admin Supabase client persists auth session
          └─ auth store listens to getSession/onAuthStateChange
              └─ get_admin_access RPC
                  └─ ProtectedAdminRoute + section/owner/team UI guards

Member login/recovery
  └─ member Supabase client / password enrollment or recovery function
      └─ member Auth session persisted with member-specific storage key
          └─ member record + device token/session binding checks
              └─ currentMember stored separately in Zustand/local/session storage
                  └─ MemberAccessGuard verifies Auth user, email/member binding, device token
                      └─ MemberProfileCompletionGuard where required

Member identity that is also management
  └─ MemberAccessGuard calls isManagementAccount / adoptManagementSession
      └─ copies member access/refresh tokens into admin client
          └─ signs out the member client locally
              └─ redirects to /admin
```

### 5.2 Current strengths

- Admin Auth is the primary source for the admin Zustand session, with initial readiness gating to avoid redirect flashes.
- Member state sanitizes `session_token` before persistence and uses a separate device token.
- Member access has explicit cleanup, device/session checks, and a guarded handoff path.
- `detectSessionInUrl` is disabled by default on both clients; admin invite/recovery callback handling is explicit.
- Password enrollment/recovery, runtime guards, limiter storage, and cross-role behavior have dedicated migration/test coverage.

### 5.3 Current contradictions and risks

- There are two Supabase clients and two storage domains for one human identity. This is directly contrary to the rebuild requirement for one identity/session model.
- `management-session.ts` explicitly copies the member session into the admin client. This creates a complex ownership boundary and is the main identity migration seam.
- `currentMember` is a client-side projection restored from storage, while the authoritative Auth session is held by a different client; the guard must reconcile both.
- The route tree uses client guards for navigation convenience, but security still depends on RLS/RPC enforcement. The rebuild must make this distinction explicit and test it at command/API level.

## 6. Permission matrix

### 6.1 Current roles

| Role | Current representation | Current scope |
|---|---|---|
| Owner | `admin_accounts.role = owner` plus owner authority projection | global admin, account/capability/team governance, destructive owner operations |
| Admin | `admin_accounts.role = admin` | global admin sections according to `AdminPermissions`; capability layer may further constrain actions |
| Head | team admin assignment `role = head` | assigned team(s), with team permissions; can also have member portal identity |
| Monitor | team admin assignment `role = monitor` | assigned team(s), with narrower team permissions; can also have member portal identity |
| Member | member record + member Auth/device binding | own member portal data and assigned/team-visible work |

### 6.2 Current global admin permissions

`dashboard`, `members`, `tasks`, `ranking`, `notes`, `announcements`, `whatsapp`, `ai_assistant`, and `web_projects`.

### 6.3 Current enforcement matrix

| Capability | UI route guard | Client/API contract | Database/RPC/RLS evidence | Discovery assessment |
|---|---|---|---|---|
| Member portal | `ProtectedMemberRoute`, `MemberAccessGuard` | member client + device token parameters | member auth/device assertions and member RPCs | strong but split-session complexity |
| Admin shell | `ProtectedAdminRoute` | `get_admin_access` | admin access functions/RLS | server check exists; route model is legacy |
| Admin section | `AdminSection` / `RequireAdminPermission` | permission-specific feature calls | `has_admin_permission`, capability functions, RLS | permission names are feature-oriented and partly legacy |
| Owner governance | `ProtectedOwnerRoute` | owner RPCs/Edge Functions | owner checks, admin account/capability RPCs | destructive authority exists; needs one policy contract |
| Team console | team route guards + `authorizedTeamEntries` | team RPCs with `p_team_id` | `has_team_permission`, scope isolation guards, team RLS | team scope is explicit in newer work; must be unified with workspace access |
| Tasks | section/team UI gates | direct table reads plus task RPCs | task mutation guards, approval/reversal RPCs | workflow is not normalized; table access still exists |
| ICPC | currently broadly tied to `dashboard` admin permission; member nested page | ICPC RPC family | ICPC manager/member functions | ICPC permission is not independent as required |
| Web Projects | `web_projects` admin permission and project/team checks | mix of API/RPC/table access | project permission and validation functions | comparatively rich but duplicated route shell |
| Notifications | UI visibility and function checks | push/Telegram calls | outbox/settings/notification-related RPCs | no single event/job contract yet |

### 6.4 Target permission matrix to adopt during rebuild

| Workspace | Owner | Admin | Head | Monitor | Member |
|---|---:|---:|---:|---:|---:|
| Member workspace | linked identity / all | linked identity if granted | yes, for self | yes, for self | yes, own scope |
| Team workspace | all teams | explicitly granted/global | assigned teams | assigned teams | team-visible member scope |
| Admin workspace | all | permission/capability scoped | no global admin by default | no global admin by default | no |
| Identity/governance | yes | no, unless explicit capability | no | no | self-service only |
| ICPC workspace | all | independent ICPC permission | explicit team/ICPC assignment | explicit team/ICPC assignment | own/team-visible scope |

This target table is a design baseline from the specification, not a claim about current runtime behavior.

## 7. Database and migration inventory

### 7.1 Current migration facts

- Canonical-looking current path: `backend/supabase/migrations/`.
- Migration count: **100**.
- The chain spans base schema, security hardening, member authentication, teams, Web Projects, ledger, Telegram, ICPC, deletion/erasure, capabilities, team console, and late security/task fixes.
- `backend/supabase/config.toml` enables migrations and uses PostgreSQL major version 17 locally.
- `backend/supabase/production-initialization-manifest.json` and `forward-migration-manifest.json` are part of the deployment/bootstrap story.
- `backend/supabase_setup.sql` and `backend/patch.sql` also exist outside the canonical migration directory. They must remain clearly quarantined or documented during the rebuild so operators do not apply the wrong source.

### 7.2 Created database objects (static inventory)

The current migrations contain 84 unique table names, 362 unique function names, 3 views, 89 `CREATE POLICY` statements, and 52 explicit RLS-enable statements. Counts are static source counts; they do not prove that every object is present in the connected production database.

#### Core identity, members, access, and communication tables

`members`, `admin_emails`, `admin_accounts`, `admin_capability_requests`, `admin_capability_grants`, `member_auth_bindings`, `member_device_sessions`, `member_password_invitations`, `member_password_audit`, `member_password_rate_limits`, `member_password_recovery_sessions`, `member_registration_invites`, `member_custom_fields`, `member_info_fields`, `member_info_submissions`, `member_app_usage`, `member_deletion_requests`, `owner_member_erasure_operations`, `owner_member_erasure_storage_objects`, `announcements`, `announcement_recipients`, `notes`, `member_evaluations`, `member_strikes`.

#### Tasks and performance

`tasks`, `task_contribution_events`, `task_contribution_ledger_config`, `member_infinite_bonus_events`.

#### Teams and team operations

`teams`, `team_memberships`, `team_admin_assignments`, `team_access_audit`, `team_member_metrics`, `team_member_custom_field_values`, `team_profiles`, `team_performance_goals`, `team_ledger_dues`, `team_ledger_entries`.

#### Meetings, references, and scheduling inputs

`meetings`, `meeting_attendance`, `reference_links`.

#### Web Projects

`web_program_admin_audit`, `web_ideas`, `web_idea_contributors`, `web_idea_reviews`, `web_projects`, `web_project_agreements`, `web_project_members`, `web_project_agreement_acceptances`, `web_project_consents`, `web_project_milestones`, `web_project_milestone_dependencies`, `web_project_deliverables`, `web_project_sprints`, `web_project_tasks`, `web_project_task_assignees`, `web_project_task_comments`, `web_project_task_checklist_items`, `web_project_task_attachments`, `web_project_updates`, `web_project_member_reports`, `web_resources`, `web_project_resource_refs`, `web_project_integrations`, `web_project_activity_logs`.

#### ICPC

`icpc_topics`, `icpc_problems`, `icpc_contests`, `icpc_contest_problems`, `icpc_contest_participants`, `icpc_sessions`, `icpc_assignments`, `icpc_topic_progress`, `icpc_rating_history`, `icpc_notes`, `icpc_platform_accounts`, `icpc_roles`.

#### Telegram, WhatsApp, and integration state

`telegram_settings`, `telegram_links`, `telegram_link_codes`, `telegram_outbox`, `telegram_updates`, `telegram_command_audit`, `whatsapp_settings`.

### 7.3 Important current RPC families

- Identity/member auth: `lookup_member_by_email`, `get_member_password_access`, `get_member_pending_review`, `member_password_*`, `bind_member_device_session`, `assert_member_*`, `logout_member_device`.
- Admin access/capabilities: `get_admin_access`, `has_admin_permission`, `has_global_admin_permission`, `has_capability`, `admin_*` account/permission/capability commands.
- Task lifecycle: `get_member_tasks`, `submit_task_status`, `approve_task_submission`, `revoke_task_approval`, `team_create_task`, `team_update_task`, `team_review_task`, `team_list_tasks`.
- Performance/ranking: `admin_add_member_rating`, `get_member_bonus_total`, `get_member_leaderboard`, `get_task_contributions`, `get_team_task_contributions`, evaluation/strike RPCs.
- Teams: `has_team_permission`, `team_*`, `owner_*team*`, `can_view_team_console`, `can_manage_team_console`.
- Web Projects: `web_*` access, validation, transitions, reports, agreements, consent, and project commands.
- ICPC: `icpc_*` overview, training, problem, contest, calendar, rating, team, note, and role commands.
- Ledger: `team_ledger_*`, `admin_ledger_*`, `member_ledger`, `ledger_*` scope helpers.
- Telegram: `telegram_*` linking, outbox, delivery, bot context, admin/member snapshot, and notification commands.

### 7.4 Database contract risks

- `frontend/src/types/db.ts` is handwritten and materially smaller than the SQL contract; it does not express the full 84-table/362-function surface.
- Several frontend features still use direct `.from(...)` table access for reads and some mutations. This conflicts with the target rule that the frontend consumes typed domain contracts and domain commands.
- Task submission state is still carried in task tracking JSON according to the audit/spec, while the target requires first-class Assignment, Submission, Review, and history entities.
- The current schema has append-only or audit-like tables in some domains, but no unified event envelope across performance and notifications.
- The migration chain contains historical repairs and fixes. It must not be rebased, deleted, or rewritten destructively.

## 8. Production risks and blockers

The following findings are based on current repository evidence and historical audit reports. Historical reports contain older counts and older states, so current source inspection takes precedence where they differ.

### P0/P1 — must be resolved or explicitly accepted before cutover

1. **Split identity/session architecture.** Two Supabase clients, separate storage, member device binding, and member-to-admin token handoff are difficult to reason about and are incompatible with the target model. This is the highest architectural risk.
2. **Authorization contract fragmentation.** UI guards, admin permissions, capability grants, team seats, member device checks, RLS, and SECURITY DEFINER RPCs overlap. A new feature can easily be protected in one layer but not another. The server command contract must become authoritative and centrally tested.
3. **Legacy performance carriers.** Notes, task bonuses, ratings, evaluations, strikes, and contribution ledgers overlap. Ranking semantics are not yet one governed Performance Event stream.
4. **Task workflow normalization.** Submission/review state is not a first-class history model. Atomic approval exists, but the overall lifecycle and feedback/history contract is distributed.
5. **Notification duplication/failure semantics.** Current UI, Push, Telegram, and task/announcement paths do not yet share one event/job/deduplication contract. Business mutations must remain successful when delivery fails.
6. **Migration complexity.** 100 forward migrations plus parallel setup/patch/manifest files make fresh-environment, production, and rollback behavior a release risk. Preserve production data and build a verified migration map before any target schema change.
7. **Production deployment secret/config dependency.** CI requires Vercel, Supabase public config, and VAPID values. Historical deployment reports record missing GitHub secrets as a deployment blocker. This report does not verify live secret state.
8. **WhatsApp bridge operational risk.** Baileys is an unofficial WhatsApp Web integration with ban/session stability risk. The target correctly demotes Telegram/WhatsApp to delivery channels; the bridge should not remain a source of truth.

### P2 — high-value reliability and maintainability risks

9. **Route duplication and legacy naming.** Web Projects has many duplicate route mounts; Telegram is still reached through `whatsapp`; ICPC admin access is coupled to `dashboard`.
10. **Direct table access and `as any`.** Feature-local APIs and loose casts weaken the intended typed contract boundary and make domain migration harder.
11. **Current frontend is a large SPA boundary.** A Vite-to-Next migration without first extracting domain contracts would simply move existing duplication into a new framework.
12. **UI systems are not fully unified.** The dashboard has a strong visual identity, but feature areas have accumulated different shells and styles. The dashboard must remain the anchor while tokens/primitives are normalized.
13. **Responsive/mobile behavior requires evidence per critical flow.** The repository contains screenshots and mobile tests, but the rebuild acceptance gate must cover the new task/submission/review flow on narrow viewports and real Android devices.
14. **Historical audit drift.** Some reports refer to old migration directories/counts and older security findings. Treat them as evidence of risk history, not as a current source of truth; regenerate runtime evidence during each phase.
15. **Working tree is already dirty.** Existing tracked deletions (`README.md`, historical reports/specification artifacts, and related files) and untracked rebuild specification files predate this report. They were preserved and not interpreted as part of the rebuild implementation.

### Security-specific observations

- No secrets were printed or copied into this report. Local env files were inspected for key names only.
- The repository contains explicit security regression, secret validation, migration safety, RLS, auth, and runtime tests.
- Edge Functions generally authenticate requests and use service-role keys only server-side, but each function remains an integration boundary requiring origin, replay, rate-limit, and audit review under the rebuild security requirements.
- The static source includes historical audit claims about hardcoded owner identifiers, passwordless/member identity risks, and AI prompt injection. The rebuild should verify the current state with runtime tests before declaring those closed.

## 9. Recommended execution sequence

The sequence below follows the master prompt and phase prompts while adapting to the discovered seams.

### Phase 0 — Freeze and baseline

1. Record the current commit, working-tree state, deployment URL/config, Supabase project/migration state, environment key inventory, and current route screenshots.
2. Establish a read-only production baseline: schema/object inventory, migration history, RLS/security-definer inventory, active role/permission matrix, notification integrations, and mobile package/signing facts.
3. Treat `backend/supabase/migrations/` as immutable history. Mark `supabase_setup.sql`/`patch.sql` as operator-sensitive legacy artifacts.
4. Build a current contract manifest from the actual database, not only handwritten `db.ts` types.

### Phase 1 — Target foundations without feature migration

1. Create the target workspace structure (`apps/web`, `packages/ui`, `packages/domain`, `packages/api`, `packages/config`, `apps/mobile`) in a reviewable foundation change.
2. Define shared IDs, error codes, date/time policy (`Africa/Cairo` display with timezone-aware instants), event envelope, query keys, permission types, and feature flags.
3. Keep the Vite app running while the new shell and compatibility API are introduced; do not switch production deployment yet.
4. Preserve the dashboard visual language and extract its reusable tokens/primitives into the shared UI layer.

### Phase 2 — Identity and workspaces

1. Design the canonical identity projection: one authenticated person, linked member profile(s), role assignments, workspace grants, and active workspace context.
2. Replace session copying with a single session owner and explicit workspace switching.
3. Define server commands/read models for `owner`, `admin`, `head`, `monitor`, and `member`.
4. Add cross-role, cross-team, stale-session, recovery, and workspace-switching integration tests before migrating feature mutations.

### Phase 3 — Tasks vertical slice (first product migration)

1. Introduce target contracts for Task, Assignment, Submission, Review, Approval/Rejection, history, and deadlines.
2. Map current task tracking JSON, contribution events, approvals, revisions, links, notes, bonuses, and Telegram notifications into the target model without deleting source data.
3. Make approval/rejection atomic with a Performance Event and notification event.
4. Migrate one end-to-end slice for Member, Head/Monitor, Admin, and Owner; validate desktop, mobile, authorization, and failure states.

### Phase 4 — Performance and communication normalization

1. Create the governed Performance Event model and projections for member summary, team leaderboard, evaluation history, and audit trail.
2. Backfill historical approvals/ratings/evaluations where source provenance is reliable. Do not parse note text into new ranking logic.
3. Create domain event records and a notification job/delivery model with idempotency key, channel, attempt count, error, and timestamps.
4. Keep Telegram/Push/In-app as adapters; delivery failures must not roll back business mutations.

### Phase 5 — Workspace migration

1. Migrate Team workspace with explicit team scope and Head/Monitor role boundaries.
2. Migrate Web Projects into one project workspace with contextual tabs rather than duplicate route shells.
3. Migrate ICPC into one independent workspace and permission domain.
4. Migrate Calendar/scheduling to one event model covering tasks, meetings, ICPC sessions, attendance, and reminders.
5. Migrate members, settings, ledger, references, announcements, and integrations through the same domain/API contract pattern.

### Phase 6 — Framework and delivery cutover

1. Introduce the Next.js App Router shell only after identity, task contracts, and the first vertical slice are stable.
2. Migrate routes incrementally with compatibility reads; do not big-bang convert Vite routes or rewrite database semantics.
3. Keep Vite and Next validation in parallel until functional, visual, responsive, auth, and regression evidence is equivalent.
4. Keep Capacitor thin and pointed at the stable web contract; test PWA and APK separately.

### Phase 7 — Backfill, staged rollout, and retirement

1. Execute a dry-run data migration against a production-shaped copy or disposable environment.
2. Validate row counts, identity links, permissions, task history, performance totals, notifications, and rollback checkpoints.
3. Release behind feature flags to internal roles first, then a small member cohort.
4. Run the complete acceptance gate: unit, integration, E2E, responsive, authorization/security, notification dedup/failure, and Android install/login tests.
5. Cut over only with explicit approval. Retire Vite/legacy paths only after rollback documentation and post-cutover monitoring are in place.

## 10. Approval gate

This discovery report is complete. The repository is intentionally unchanged except for `REBUILD_DISCOVERY_REPORT.md`.

Recommended next approval decision:

> Approve Phase 2 foundation work, with the explicit architectural decision that identity/session unification and domain command contracts are prerequisites to feature migration.

No source implementation, migration change, deployment, push, secret rotation, or production configuration change should begin until that approval is given.


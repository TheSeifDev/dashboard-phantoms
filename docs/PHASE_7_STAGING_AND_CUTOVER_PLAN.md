# Phase 7 — Staging and Cutover Plan

Status: preparation only; no staging or production deployment has been executed.  
Base: `main` at `3950517df0d890af64e3c95648b3af9d7553e2d7`  
Branch: `rebuild/phase-7-staging-and-cutover-readiness`

## Guardrails

- Use a disposable Supabase project or the repository's disposable GitHub Actions Supabase stack only.
- Never place production URLs, service-role keys, Telegram bot tokens, VAPID private keys, or database passwords in the repository, browser, Playwright fixtures, or screenshots.
- Do not apply migrations to production. Staging migration application must be an explicit, logged, reversible staging action.
- Telegram delivery is disabled in staging. Use a sink/mock adapter and assert the rendered payload instead.
- Keep the approved Vite Main Dashboard and GitHub experience unchanged. Phase 7 is verification and cutover readiness, not a visual redesign.
- Keep the 12 pre-existing deleted files untouched.

## Environment topology

| Environment | Purpose | Data | External delivery |
| --- | --- | --- | --- |
| Local/disposable CI | Migration, RLS, RPC, Auth, browser, and APK checks | Generated fixtures only | Telegram/Push disabled or mocked |
| Staging | End-to-end rehearsal against a disposable Supabase project | Sanitized fixture/snapshot or synthetic data only | Telegram sink; Push sink; no real recipients |
| Production | Future cutover target | Existing production data | Not touched in Phase 7 |

Recommended staging topology is a dedicated Supabase project and a Vercel Preview/branch deployment connected only to that project. If hosted staging is not available, the disposable CI environment is the required verification environment and the cutover remains blocked.

## Staging configuration checklist

1. Create a disposable Supabase project with a clearly non-production name and separate organization/project identifiers.
2. Confirm the project URL does not match any production URL and is not present in committed files.
3. Apply the current migration chain only to the disposable project; record the migration list and schema version.
4. Configure Auth email delivery to a test sink or local mailbox. Do not send real member email.
5. Load synthetic Owner, Admin, Head, Monitor, and Member fixtures across at least two teams. Include a Head and Monitor with linked Member identity.
6. Load synthetic tasks, assignments, submissions, reviews, approvals, revision requests, notes/evaluations, rankings, projects, ICPC problems, ledger entries, schedules, and notifications.
7. Configure notification adapters to in-app plus test sinks. Set Telegram delivery to disabled/dry-run and Web Push to a test collector.
8. Configure Cairo timezone (`Africa/Cairo`) for application and test assertions.
9. Point the Next.js staging preview and disposable Vite/PWA build only at staging values.
10. Run the full verification workflow and retain logs, screenshots, migration manifest, and fixture identifiers.
11. Obtain explicit review approval before any production preflight command is executed against production.

## Required staging environment variables

Values are supplied through the staging platform's encrypted secret store; names only belong in documentation and CI configuration.

### Web and shared runtime

- `SUPABASE_URL` — staging Supabase URL.
- `SUPABASE_ANON_KEY` — staging anon/public key; safe for server requests subject to RLS, never a service-role key.
- `VITE_SUPABASE_URL` — same staging URL for the Vite build.
- `VITE_SUPABASE_ANON_KEY` — same staging anon/public key for the Vite build.
- `PHANTOMS_APP_ORIGIN` — exact HTTPS staging origin used by CSRF/origin checks.
- `PHANTOMS_DISPOSABLE_E2E=1` — only for disposable fixtures and controlled GitHub fixtures; never set in production.
- `PHANTOMS_GITHUB_CONTRIB_BASE` and `PHANTOMS_GITHUB_EVENTS_BASE` — local/staging fixture endpoints only; omit for normal staging if GitHub is mocked by the test harness.

### Server-only and worker values

- `SUPABASE_SERVICE_ROLE_KEY` — staging-only server/worker secret; never exposed to browser code.
- `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` — staging Push credentials or test values; delivery must target a collector.
- `NODE_ENV=production` for a production-like staging build, while retaining explicit staging origins and sinks.

### Notification and integration controls

- `PHANTOMS_TELEGRAM_MODE=disabled` or `dry-run` — required for Phase 7 staging.
- `TELEGRAM_BOT_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` — omit unless a sandbox bot is explicitly approved; never use a production bot.
- `TELEGRAM_CHAT_ID_ALLOWLIST` — if a sandbox bot is used, only a controlled test chat is allowed.
- `NOTIFICATION_DELIVERY_SINK_URL` — optional staging collector for Push/Telegram payload assertions.

### Optional service values

- `WHATSAPP_SERVICE_HOST`, `WHATSAPP_SERVICE_TLS_TERMINATED`, `WHATSAPP_BRIDGE_ORIGINS`, `WHATSAPP_BRIDGE_DRY_RUN` — only if the WhatsApp service is included in the staging rehearsal; keep dry-run enabled.
- `WHATSAPP_SESSION_ENCRYPTION_KEY` — staging-only generated value when the bridge is tested.
- `OPENAI_API_KEY` — omit from Phase 7 unless the assistant is explicitly tested with a disposable, budget-limited key.

## Verification sequence

1. Validate repository state and protected-file inventory.
2. Run migration manifest and schema checks against the disposable database.
3. Run all database tests, including identity/workspace, task lifecycle, notifications, product, and security tests.
4. Run foundation tests, package typechecks, Vite checks/build, Next checks/build, and lint.
5. Start the staging web application with server-only secrets injected by the platform.
6. Run browser acceptance for login/logout, every role, workspace switching, tasks, GitHub, projects, ICPC, ledger, scheduling, notifications, recovery, revoked sessions, forged projections, invalid UUIDs, and stale versions.
7. Verify Head and Monitor can access both the Member Portal and only their authorized Team workspace.
8. Verify Cairo-formatted dates, task deadlines, meeting times, notification timestamps, and Telegram dry-run payloads.
9. Verify desktop/tablet/mobile layouts, PWA install metadata/service worker behavior, and APK against the staging origin.
10. Capture protected Main Dashboard and GitHub screenshots and compare against the approved Phase 6 evidence.
11. Review logs for secret leakage, production URL references, uncontrolled delivery, and unexpected external calls.
12. Record results in `docs/PHASE_7_VERIFICATION.md`. Do not cut over until every required row is green and approval is recorded.

## Legacy-data dry-run

Run the existing dry-run tooling against a disposable snapshot or synthetic legacy fixture only. The dry-run must:

- inventory tasks, notes, ratings, evaluations, performance, notifications, scheduling, members, teams, and GitHub links;
- produce deterministic source-to-target mappings and conflict reports;
- detect duplicate identities, duplicate tasks, invalid team/member references, timezone ambiguity, orphaned notifications, and unsupported statuses;
- write no source or target production data;
- support a rollback/no-op mode and emit counts, hashes, and a machine-readable report;
- be reviewed before any future migration command is allowed.

## Cutover gates

Cutover is blocked until staging proves all acceptance criteria, the production preflight is reviewed, rollback is rehearsed, kill-switch controls are tested, and an explicit approval is recorded. Phase 7 does not merge or deploy by itself.

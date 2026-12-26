# Final Production Preflight — apps/web (Next.js)

Date: 2026-12-26 (Africa/Cairo)
Executed by: Manus (primary owner/execution agent)
Status: **PASS** — apps/web is cleared for production deployment and domain cutover.

## 1. Exact SHAs

| Ref | SHA | Notes |
|---|---|---|
| `main` (preflight baseline) | `1ce616c24b3526b381ac6eb7361ba396e6b50a96` | Merge of PR #91 (migrations + docs) |
| Staging deployment `dpl_AThraknpCVYWNF1FqbHCQ62r8v6k` | `1ce616c24b3526b381ac6eb7361ba396e6b50a96` | READY 2026-12-26T14:46:16Z |
| PR #90 merge | `3da7a78` | Manifest fix, branded auth/state pages |

## 2. Supabase identity

- Project ref `wxwoaputugxwysuhcebv` (PHANTOMS organisation, free plan, no branches/PITR).
- API URL `https://wxwoaputugxwysuhcebv.supabase.co` (same as Vite and the staging deployment).
- Preflight query: 109 applied migrations in `supabase_migrations.schema_migrations`, tasks 15, members 36, telegram_outbox 648, `tasks_guard_team_task_mutation` enabled (`O`), 386 functions in `public`. All counts match the checkpoint taken before forward migrations.

## 3. Migrations

- 84 forward migrations applied on 2026-12-26 (remote 20261226141916 … 20261226142138); manifest `backend/supabase/forward-migration-manifest.json`: **84 applied / 0 pending**.
- Forward-only fix `20261206160000_task_edit_deadline_and_telegram_notify.sql` suspends `tasks_guard_team_task_mutation` only inside the backfill transaction and re-enables it; verified enabled afterwards.
- 14 deadlines corrected, 0 old-format values left.
- Details: `docs/MIGRATION_INTEGRITY_REVIEW.md`, `docs/SAME_DATABASE_DEPLOYMENT_VERIFICATION.md`.

## 4. Vercel identity

| Item | Value |
|---|---|
| Team | `theseifdev` (Hobby) `team_IY8rPeLSYKbbwndzqqIiDBWc` |
| New project | `phantoms-web` `prj_4L0upVZEoq2R58lLWepVjnCz0noU`, GitHub link `TheSeifDev/dashboard-phantoms`, root directory `apps/web`, framework auto-detected `nextjs`, production branch `main` |
| Rollback project (untouched) | `dashboard-phantoms` `prj_asWszTi8ZDh5qmb1LLOJyrOnS5Qa` (Vite `frontend/`, root directory), custom domain `dashboard.phantoms.theseif.com` |
| Staging URL | `https://phantoms-web-theseifdev.vercel.app` (alias `phantoms-web-git-deploy-apps-web-preview-theseifdev.vercel.app`) |

Vercel Authentication (SSO protection) was disabled on `phantoms-web` because application access control is PHANTOMS Supabase Auth, exactly as on the Vite deployment. This is required for the cutover anyway (custom domains are excluded from SSO by the team default, but disabling avoids surprises).

## 5. Environment variables (`phantoms-web`)

| Key | Targets | Type | Source |
|---|---|---|---|
| `SUPABASE_URL` | production, preview | encrypted | Public project URL |
| `SUPABASE_ANON_KEY` | production, preview | encrypted | Legacy public anon key (already shipped in the Vite browser bundle) |
| `PHANTOMS_APP_ORIGIN` | production | plain | `https://dashboard.phantoms.theseif.com` (CSRF same-origin check in `lib/task-gateway.ts`) |

`SUPABASE_SERVICE_ROLE_KEY` and `VAPID_*` are **not** set on `phantoms-web`: they are only read by the outbox worker (`apps/web/worker/run-outbox.ts`), which is run manually, never by the web runtime. The existing Vite project keeps its own copies.

## 6. Verification evidence

CI for PR #91 (all green):

- Rebuild Verification Gate: https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51961617583
- Database Runtime Validation: https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51961617507
- Vercel preview check (Vite project): https://vercel.com/theseifdev/dashboard-phantoms/A3gnRcbhb87TuZ2hpDtG9cYmKnh6

Counts from those runs:

| Suite | Result |
|---|---|
| pgTAP database suite (PG17, fresh disposable DB, full migration history) | 659 tests, 659 pass, 0 fail |
| Shared package Node tests | 36 tests, 36 pass |
| Playwright disposable workspace suite | 43 passed (1.4 min) |
| Disposable dashboard workflow | 1 passed ×2 |
| Migration inventory / manifest / forward-migration validator | pass (84 applied, 0 pending) |
| Vite lint + build | pass |
| Next.js typecheck + oxlint + `next build` | pass |
| Build-artifact secret scan | pass |
| Forward migration suite | 41/41 |

Staging deployment smoke test (2026-12-26, `https://phantoms-web-theseifdev.vercel.app`), Playwright Chromium, desktop 1280×800 and mobile 390×844:

| Route | Status | H1 |
|---|---|---|
| `/` | 200 | PHANTOMS Tasks |
| `/login` | 200 | Sign in |
| `/join` | 200 | Accept member invitation |
| `/forgot-password` | 200 | Account recovery |
| `/download` | 200 | Install PHANTOMS |
| `/member` (no session) | 200 | Session expired |
| `/team/<uuid>` (no session) | 200 | Session expired |
| `/does-not-exist` | 404 | Page not found |

No horizontal overflow and zero page errors on any route in both viewports. `POST /api/work/session` with `Origin: https://evil.example` returned **403** (CSRF gate active). Anonymous RPC calls return `42501` on the database.

Screenshots: `/home/ubuntu/shots/staging/*.png` (login-mobile shown below).

![Staging login, mobile](/home/ubuntu/shots/staging/login-mobile.png)

## 7. Security findings

Supabase advisor warnings (all pre-existing, inherited from the Vite-era schema, none introduced by this deployment):

- 246 SECURITY DEFINER functions executable by `authenticated`, 17 by `anon` (legacy device-token member API; each checks `p_device_token`). The new task/product RPCs deny `anon` with 42501.
- Leaked-password protection disabled in Supabase Auth (org setting; enabling is recommended but out of scope for this cutover).
- RLS init-plan and multiple-permissive-policy performance advisories (info).

No secrets were printed or committed. The service-role key was never read by the agent.

## 8. Rollback status

- Vite project and its production deployment remain live and untouched.
- Database checkpoint with rollback SQL: `/home/ubuntu/checkpoints/2026-12-26_pre-forward-migrations.json` (outside the repo). Free plan has no PITR.
- Domain rollback procedure: `docs/FINAL_CUTOVER_RUNBOOK.md` §Rollback.

## 9. Monitoring

- Vercel runtime/function logs available per deployment (`get_runtime_logs`).
- Supabase logs and advisors available via the Supabase dashboard/MCP.
- No paid analytics or add-ons enabled (Hobby).

## 10. Remaining risks

1. Authenticated end-to-end flows against the **real** database were not exercised with real member credentials (none were requested, per standing rules). Authenticated behaviour is covered by CI against a disposable PG17 stack with real Supabase Auth (43 Playwright scenarios, 659 pgTAP assertions). Post-cutover, the Vite→Next swap reuses the same Auth and database, so credentials keep working.
2. Git pushes to the repository did not trigger an automatic `phantoms-web` build during the first 3 minutes after project creation; deployments were created explicitly through the Vercel API. GitHub webhook delivery is re-checked after the cutover commit.
3. Preview deployments of `phantoms-web` will 403 mutations because `PHANTOMS_APP_ORIGIN` is production-scoped; this is intentional (CSRF).
4. Node runtime on Vercel is 26.x (team default). The build and runtime passed; CI pins Node 22.23.4.

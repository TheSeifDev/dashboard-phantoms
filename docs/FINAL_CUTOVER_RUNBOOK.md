# Final Cutover Runbook — dashboard.phantoms.theseif.com: Vite → Next.js (apps/web)

Date: 2026-12-26
Free-tier only: Vercel Hobby, Supabase free. No new domain, no DNS record changes (the CNAME already targets Vercel).

## Identities

| Role | Project | ID | Root | Domain |
|---|---|---|---|---|
| New app (target) | `phantoms-web` | `prj_4L0upVZEoq2R58lLWepVjnCz0noU` | `apps/web` | to be attached |
| Old app (rollback) | `dashboard-phantoms` | `prj_asWszTi8ZDh5qmb1LLOJyrOnS5Qa` | repo root (Vite `frontend/`) | `dashboard.phantoms.theseif.com` (currently) |

Database: `wxwoaputugxwysuhcebv` — shared by both apps, no data movement.

## Pre-cutover checklist (all verified in `docs/FINAL_PRODUCTION_PREFLIGHT.md`)

1. [x] Production preflight passed
2. [x] Supabase identity verified (`wxwoaputugxwysuhcebv`, 84/0 migrations)
3. [x] Vercel identity verified (`phantoms-web`)
4. [x] Env vars set (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `PHANTOMS_APP_ORIGIN`)
5. [x] Migrations applied and verified; Vite still works on the new schema
6. [x] Rollback rehearsed (Vite deployment still serving; see §Rollback)
7. [x] Monitoring available (Vercel logs, Supabase logs)

## Cutover steps

1. Merge the final docs PR into `main` (checks green) and record its SHA.
2. Deploy `main` to the `phantoms-web` **production** target (Vercel git deployment, or `create_deployment` with `target: production`).
3. Wait until the deployment state is `READY`; record `dpl_…` ID and URL.
4. Attach the domain to the new project: `add_project_domain(project=phantoms-web, domain=dashboard.phantoms.theseif.com)`. Vercel moves the domain from the Vite project automatically (same team, already verified on that team).
5. Confirm `verify_project_domain` returns verified and the domain's `projectId` is `prj_4L0upVZEoq2R58lLWepVjnCz0noU`.
6. Smoke test on the real domain (see below).
7. Keep the Vite project, its latest production deployment and `dashboard-phantoms.vercel.app` alias intact.

## Real-domain smoke tests

- `GET /`, `/login`, `/join`, `/forgot-password`, `/download` → 200, title `PHANTOMS Workspace`, CSS/JS load from `/_next/static`.
- Unauthenticated `/member/*`, `/team/*`, `/admin/*` → branded "Session expired" or redirect to `/login`, never raw errors.
- `POST /api/work/session` with a foreign `Origin` → 403.
- Response header `x-vercel-id`/`server: Vercel` present and `content-type: text/html` is Next-rendered (check for `_next/static`).
- Supabase Auth sign-in with a real member account (performed by the project owner if desired) → `/member` loads real tasks.
- Monitor Vercel runtime logs for 5xx and Supabase Auth logs for failed sign-ins for at least 24 h.

## Rollback (rehearsed)

The rollback is a domain move back to the Vite project; no database change is needed because both apps share the same schema and the migrations are additive/backward compatible.

1. `add_project_domain(project=dashboard-phantoms, domain=dashboard.phantoms.theseif.com)` — Vercel moves the domain back to the Vite project.
2. `verify_project_domain(dashboard-phantoms, dashboard.phantoms.theseif.com)`.
3. Confirm `GET https://dashboard.phantoms.theseif.com/` returns the Vite bundle (title `PHANTOMS Dashboard`, `<div id="root">` + `/assets/index-*.js`).
4. Optional: Vercel → `phantoms-web` → Deployments → roll back to a previous READY deployment (`request_rollback`) if the issue is a bad build rather than the app itself.
5. No database rollback is expected. If ever required, the checkpoint `/home/ubuntu/checkpoints/2026-12-26_pre-forward-migrations.json` contains row counts and rollback SQL; it is never executed without owner approval.

Expected downtime: none to a few seconds (Vercel swaps the domain binding; HTTPS certificate already exists).

## Rehearsal record

See `docs/FINAL_POST_CUTOVER_VERIFICATION.md` §Rollback rehearsal.

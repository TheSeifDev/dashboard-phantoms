# apps/web Runtime Diagnosis

Audit date: 2026-12-26. Baseline: `main` at `3da7a78` (phase-8 PR #90), production DB `wxwoaputugxwysuhcebv`.

## What apps/web is

`apps/web` is the Next 16 / React 19 rebuild of the dashboard (App Router, Turbopack). It is a server-rendered frontend over the same Supabase project the Vite app (`frontend/`) uses. There is no middleware and no service worker on the server side. The server code talks to Postgres only through two paths:

- `apps/web/lib/task-gateway.ts` (70 lines): calls Postgres RPCs and PostgREST over `SUPABASE_URL` with `SUPABASE_ANON_KEY` and the caller's access token. Errors are mapped to a `GatewayError` with an HTTP status (401 → session expired page, 403 → access denied page, 404 → `notFound()`).
- `apps/web/lib/product-data.ts` (434 lines): RPC and table reads for member snapshot, inbox, team console and Web Projects.

Both run with `server-only`, so browser code never sees Supabase keys.

## Why the previous staging attempt could not run it

The rebuild work used RPCs that were written in forward migrations but never applied to production. Before 2026-12-26, 10 forward migrations were pending, so `work_*`, `product_*`, `team_update_task`, `team_notify_task` and `admin_notify_task` did not exist remotely. Every apps/web task, inbox, member and evaluation page that called them failed with `PGRST202` (function not found) and fell into the generic error state. That is the root cause of "apps/web was not proven to run".

## Checks performed locally (2026-12-26)

| Check | Command | Result |
|---|---|---|
| Install | `npm ci` in `apps/web` | pass |
| Types | `npm run typecheck` | pass, 0 errors |
| Lint | `npm run lint` (oxlint, 96 rules) | pass, 0 warnings |
| Build | `npm run build` (Next 16, Turbopack) | pass |
| Production server | `next start -p 3100` with real `SUPABASE_URL`/`SUPABASE_ANON_KEY` | running |
| `/` | GET | 200 |
| `/login`, `/forgot-password`, `/join` | GET | 200, styled auth card |
| `/member/<uuid>` without session | GET | "Session expired" state page |
| `/admin` | GET | 404 (no public admin route without a session) |
| Invalid workspace UUID | GET | 200 session-expired state, no 500 |
| Unknown route | GET | 404 branded not-found page |
| CSRF | POST with a foreign `Origin` header | 403 |
| Vite rollback app | `tsc`, lint, `vite build` in `frontend/` | 0 errors |

Screenshots (mobile 390x844): login, forgot-password, join, session-expired, not-found — no horizontal overflow.

## Fixes made in this phase

- Auth pages (login, password recovery, invitation) and full-page states (404, error boundary, session expired, access denied) now use a branded `auth.css` layout; they previously rendered as unstyled browser defaults.
- No application logic was changed. The Main Dashboard and GitHub experience in `frontend/` were not touched.

## Environment variables required

| Variable | Source | Secret |
|---|---|---|
| `SUPABASE_URL` | `https://wxwoaputugxwysuhcebv.supabase.co` | no |
| `SUPABASE_ANON_KEY` | legacy anon key of the PHANTOMS project | public (RLS-protected) |
| `PHANTOMS_APP_ORIGIN` | public origin, e.g. `https://dashboard.phantoms.theseif.com` | no |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase dashboard | yes (Vercel env only) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | web-push keys | private key is secret |

## Remaining risks

- Vercel project creation for `apps/web` is still blocked until the Vercel MCP login is completed. No preview deployment has been produced yet.
- Authenticated flows (task create/submit/review, inbox, evaluation, profile update) were exercised by CI database tests, not yet end-to-end in a browser against production; this will be done on the Vercel preview with a real member session before cutover.

# Final Production Preflight — `frontend/` (In-Place Next.js 16 Migration)

Date: 2026-12-26 (Africa/Cairo)  
Executed by: Manus (primary owner/execution agent)  
Status: **PASS** — The in-place Next.js 16 migration of `frontend/` is verified on free Vercel Hobby preview and cleared for production cutover while preserving the existing Vite production deployment as instant rollback.

## 1. Architecture & Strategy

Per the architecture correction, the final product is rebuilt **in-place inside `frontend/`** by migrating `frontend/` from Vite to **Next.js 16.5.3 (Turbopack)** rather than duplicating or moving the product to `apps/web`:

- **Main Dashboard (`/admin/dashboard`)**: Exact visual and functional preservation of the approved first Main Dashboard page (`ApprovedMainDashboard.tsx`, `HeroHexCluster`, 4-column `DashboardMetricsGrid` with sparklines, `TaskStreakHeatmap` 2D Hex Hive + 3D Skyline + Merge GitHub toggle + Streaks + Legend + Methodology, `DashboardWidgets`, `DayHistoryDrawer`).
- **All Other Sections**: Redesigned and simplified into a cohesive RTL-native glassmorphic App Router workspace across 45 routes (unified Tasks lifecycle, unified Performance = Notes + Evaluations + auditable Ranking, Meetings/Schedule, Members & Invitations/Join Review, Teams, Web Projects, ICPC Hub, Communications/Notifications, AI Assistant, Member Portal, Team Workspaces, Account Security).
- **Backward Compatibility**: Legacy Vite rollback build (`npm run build:vite`) and Android APK Capacitor pipeline (`.github/workflows/build-apk.yml`) remain 100% functional. Legacy Vite URLs (`/dashboard`, `/tasks`, `/members`, `/leaderboard`, `/join-requests`, `/portal/*`, etc.) redirect seamlessly via `frontend/next.config.ts`.

## 2. Supabase Identity (Free Tier — $0)

- Project ref: `wxwoaputugxwysuhcebv` (PHANTOMS organization, Free plan).
- API URL: `https://wxwoaputugxwysuhcebv.supabase.co` (shared across Vite rollback and Next.js `frontend/`).
- Migrations: **84/84 forward migrations applied, 0 pending** (`109` rows in `supabase_migrations.schema_migrations`).
- Pre-migration checkpoint & rollback SQL saved outside the repo at `/home/ubuntu/checkpoints/2026-12-26_pre-forward-migrations.json`.
- Zero production data reset, truncation, or loss.

## 3. Vercel Identity (Free Hobby Tier — $0)

| Role | Project | ID | Root Directory | Framework | Domain / URL |
|---|---|---|---|---|---|
| Migrated Next.js Preview / Cutover Target | `phantoms-web` | `prj_4L0upVZEoq2R58lLWepVjnCz0noU` | `frontend` (`sourceFilesOutsideRootDirectory: true`) | `nextjs` (Node `22.x`) | `https://phantoms-web-theseifdev.vercel.app` (preview verified) |
| Existing Vite Production Rollback (untouched) | `dashboard-phantoms` | `prj_asWszTi8ZDh5qmb1LLOJyrOnS5Qa` | repo root / Vite `frontend/` (`dpl_7zWE4mytBVGfGiDDquyzhM2ZHk2j`) | `vite` | `https://dashboard.phantoms.theseif.com` & `https://dashboard-phantoms.vercel.app` |

### `phantoms-web-red.vercel.app` Status

- **Vercel Project**: `phantoms-web` (`prj_4L0upVZEoq2R58lLWepVjnCz0noU`) — same project as `https://phantoms-web-theseifdev.vercel.app`.
- **Branch & Commit**: Tracks `main` production deployment (verified at `916fb02` via `/api/version`, `env: "production"`).
- **Classification**: Auto-assigned Vercel production alias (not an old preview; it is an active production alias assigned automatically by Vercel when `phantoms-web.vercel.app` was already taken globally).
- **Policy**: Intentionally **not** included in `PHANTOMS_APP_ORIGIN` and rejected by `requireSameOrigin` in production so only the canonical approved origins (`https://phantoms-web-theseifdev.vercel.app` and `https://dashboard.phantoms.theseif.com`) are accepted. Retained untouched until explicitly confirmed for removal.

### Environment Variables (`phantoms-web`)

| Key | Targets | Notes |
|---|---|---|
| `SUPABASE_URL` | production, preview | Public Supabase project URL (`wxwoaputugxwysuhcebv`) |
| `SUPABASE_ANON_KEY` | production, preview | Public anon key |
| `PHANTOMS_APP_ORIGIN` | production, preview | `https://phantoms-web-theseifdev.vercel.app,https://dashboard.phantoms.theseif.com` (strict exact-origin CSRF allowlist; Preview additionally permits only its own exact `VERCEL_URL` and `VERCEL_BRANCH_URL`) |

`SUPABASE_SERVICE_ROLE_KEY` is intentionally **not** set on `phantoms-web`.

## 4. Verification Evidence (PR #93)

| Gate | Result |
|---|---|
| `Rebuild Verification Gate` (GitHub Actions CI — both jobs) | **PASS** (Next.js typecheck, oxlint, `next build`, Vite rollback build, PWA/Capacitor `dist/` assertions, build secret scan, shared package tests, migration validator) |
| `Database Runtime Validation` (GitHub Actions CI — both jobs) | **PASS** (659/659 pgTAP assertions + full disposable DB runtime & Playwright workspace suite) |
| `Build PHANTOMS Android APK` (GitHub Actions CI) | **PASS** (Vite + Capacitor Android sync & APK build) |
| `Vercel – phantoms-web` (`rootDirectory: "frontend"`, Next.js 16) | **PASS (`READY`)** |
| `Vercel – dashboard-phantoms` (Vite compatibility check) | **PASS (`READY`)** |
| Local `npm run test:security` | **45/45 PASS** |
| Local `npm run test:secrets` & `audit:build-secrets` (`.next/static` + `dist/`) | **0 findings (PASS)** |
| Live Preview HTTP & Security Audit | **PASS** (CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy`, `no-store`, `401` unauth API, `403` cross-origin POST, `200` PWA `/manifest.json`, `/sw.js`, `/version.json`, `/offline.html`) |
| Playwright Desktop (1440px) & Mobile (390px) Visual & Responsive Audit | **PASS** (14/14 routes, `overflowX: false` / `scrollWidth: 390` on all mobile views, HttpOnly cookie verified hidden from `document.cookie`, side-by-side Main Dashboard `1440x2492` & GitHub `1152x570` match approved `audit/phase6-evidence/*` references) |

## 5. Security Audit

Full 15-surface audit documented in `docs/SECURITY_AUDIT_REPORT.md` (5 concrete hardenings implemented and verified).

## 6. Rollback Readiness

- Existing Vite production deployment `dpl_7zWE4mytBVGfGiDDquyzhM2ZHk2j` on `dashboard-phantoms` remains live and untouched.
- Cutover and instant rollback steps are documented in `docs/FINAL_CUTOVER_RUNBOOK.md`.

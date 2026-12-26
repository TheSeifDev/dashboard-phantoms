# Final Cutover Runbook — `dashboard.phantoms.theseif.com`: Vite → In-Place `frontend/` Next.js 16

Date: 2026-12-26  
Cost: **$0** (Vercel Hobby free tier, Supabase free tier, existing domain with no DNS changes required).

## Identities

| Role | Vercel Project | Project ID | Root Directory | Framework | Domain |
|---|---|---|---|---|---|
| Target (Next.js 16) | `phantoms-web` | `prj_4L0upVZEoq2R58lLWepVjnCz0noU` | `frontend` | `nextjs` | Attach `dashboard.phantoms.theseif.com` at cutover |
| Rollback (Legacy Vite) | `dashboard-phantoms` | `prj_asWszTi8ZDh5qmb1LLOJyrOnS5Qa` | repo root / Vite `frontend/` (`dpl_7zWE4mytBVGfGiDDquyzhM2ZHk2j`) | `vite` | Currently serves `dashboard.phantoms.theseif.com`; keep `dashboard-phantoms.vercel.app` intact |

Shared Database: `wxwoaputugxwysuhcebv` (PHANTOMS org, free plan, 84/84 forward migrations applied — zero data movement).

## Pre-Cutover Checklist

1. [x] PR #93 merged into `main` with all CI checks green (`Rebuild Verification Gate`, `Database Runtime Validation`, `Build PHANTOMS Android APK`, `Vercel – phantoms-web`, `Vercel – dashboard-phantoms`).
2. [x] `phantoms-web` configured with `rootDirectory: "frontend"`, `framework: "nextjs"`, `sourceFilesOutsideRootDirectory: true`, `buildCommand: "npm run build"`, `outputDirectory: ".next"`, `nodeVersion: "22.x"`.
3. [x] Environment variables verified on `phantoms-web`: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `PHANTOMS_APP_ORIGIN=https://dashboard.phantoms.theseif.com` (and zero `SUPABASE_SERVICE_ROLE_KEY`).
4. [x] Visual parity of Main Dashboard (`/admin/dashboard`) and GitHub experience verified against `audit/phase6-evidence/main-dashboard-1440.png` and `github-experience-1440.png`.
5. [x] Security audit complete (`docs/SECURITY_AUDIT_REPORT.md`).
6. [x] Legacy Vite rollback deployment `dpl_7zWE4mytBVGfGiDDquyzhM2ZHk2j` verified live and untouched.

## Cutover Steps (Zero-Downtime Domain Swap)

1. Trigger (or confirm automatic) **production** deployment of `main` on `phantoms-web` (`prj_4L0upVZEoq2R58lLWepVjnCz0noU`, `target: "production"`).
2. Wait for deployment state `READY` and verify `GET https://phantoms-web-theseifdev.vercel.app/api/version` returns `"runtime":"nextjs"` with the exact `main` commit SHA.
3. Attach `dashboard.phantoms.theseif.com` to `phantoms-web` (Vercel transfers the domain seamlessly between projects in the same team `team_IY8rPeLSYKbbwndzqqIiDBWc` without changing DNS or dropping TLS).
4. Confirm domain verification returns verified on `prj_4L0upVZEoq2R58lLWepVjnCz0noU`.
5. Run the post-cutover verification checklist in `docs/FINAL_POST_CUTOVER_VERIFICATION.md`.
6. Keep `dashboard-phantoms` (`dpl_7zWE4mytBVGfGiDDquyzhM2ZHk2j`) and `dashboard-phantoms.vercel.app` untouched as an instant rollback target for at least 7 days.

## Instant Rollback Procedure (Under 30 Seconds)

Because both deployments share the exact same backward-compatible Supabase schema (`wxwoaputugxwysuhcebv`), rollback requires **no database changes**:

1. Re-attach `dashboard.phantoms.theseif.com` to `dashboard-phantoms` (`prj_asWszTi8ZDh5qmb1LLOJyrOnS5Qa`) or promote rollback candidate `dpl_7zWE4mytBVGfGiDDquyzhM2ZHk2j`.
2. Confirm `GET https://dashboard.phantoms.theseif.com/` serves the Vite rollback bundle cleanly.
3. Never run destructive database rollbacks without explicit owner approval; the pre-migration checkpoint lives at `/home/ubuntu/checkpoints/2026-12-26_pre-forward-migrations.json`.

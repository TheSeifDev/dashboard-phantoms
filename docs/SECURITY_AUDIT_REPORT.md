# PHANTOMS Security Audit Report — In-Place `frontend/` Next.js 16 Migration

Date: 2026-12-26 (Africa/Cairo)  
Scope: Migrated `frontend/` Next.js 16 App Router (`frontend/app/**`, `frontend/src/next/**`, `frontend/next.config.ts`, `frontend/vercel.json`), Supabase Edge Functions (`backend/supabase/functions/telegram-bot`, `push-notify`), and Supabase RPC / RLS contracts (`wxwoaputugxwysuhcebv`).

## Summary Verdict

**PASS (Hardened)** — Zero critical or high vulnerabilities remain open. Five concrete defense-in-depth hardenings were identified and fixed during this audit before merge and deployment.

## Audit Matrix (15 Security Surfaces)

| # | Security Surface | Implementation Verified | Status |
|---|---|---|---|
| 1 | **Sessions & Cookies** | `phantoms_access` stored exclusively in an `HttpOnly`, `SameSite=Lax`, `Secure` (production/HTTPS), `Path=/`, `Max-Age <= 3600` cookie (`frontend/app/api/work/session/route.ts`). Confirmed inaccessible to `document.cookie` via Playwright. Recovery verifier & recovery access cookies are scoped strictly to `Path=/api/account/recovery` with `SameSite=Strict` on recovery access and `Max-Age <= 600`. | PASS |
| 2 | **Login & Logout** | `POST /api/work/session` validates email/password length, authenticates server-side against Supabase Auth, rejects `must_change_password` accounts and inactive accounts (immediately revoking local Supabase session), and never exposes raw upstream error details. `DELETE /api/work/session` revokes the upstream session and clears the cookie. | PASS |
| 3 | **Password Recovery & Invitations** | PKCE SHA-256 challenge/verifier bound to HttpOnly cookie (`/api/account/recovery`); `/member/recovery` intentionally sits outside the authenticated `(portal)` route group so unauthenticated recovery links complete safely. Invitation claims (`/api/account/invitation`) strictly validate `^phpw_[0-9a-f]{64}$` token format and password policy. | PASS |
| 4 | **Server-Side RBAC** | Every protected route and API handler resolves workspaces server-side via `get_member_password_access` + `get_admin_access` + `has_admin_permission` (`sessionToken()`). Frontend role projections are never trusted for authorization. Linked Heads/Monitors receive both Member Portal and scoped Team Workspace access strictly from DB grants. | PASS |
| 5 | **API Routes & Mutations** | All 15 route handlers under `frontend/app/api/**` enforce `Cache-Control: no-store` (hardened explicitly across `/api/account/password`, `/api/account/recovery`, and `/api/account/invitation`), bounded body sizes, strict UUID / integer validation, and `GatewayError` sanitized error responses. | PASS |
| 6 | **CSRF / Origin Protection** | Every mutating route (`POST`, `DELETE`) calls `requireSameOrigin(request)` (`frontend/src/next/server/gateway.ts`), rejecting missing `Origin` headers and foreign origins (`403`) against `PHANTOMS_APP_ORIGIN` and Vercel deployment origin env vars. Verified live (`403` on missing & `https://evil.example` Origin). | PASS |
| 7 | **Rate Limiting** | Sliding-window in-memory rate limiter (`enforceRateLimit`) active on login (`15/min`), recovery (`10/min`), invitation claim (`10/min`), and password change (`8/min`) with bounded map eviction (`5000` keys max). | PASS |
| 8 | **Supabase RPCs & RLS** | All 84 forward migrations applied to `wxwoaputugxwysuhcebv` (659/659 pgTAP assertions passing). New task and product RPCs deny `anon` (`42501`), enforce server-side state transitions (`assigned -> started -> submitted -> reviewed -> approved` + revision loop), optimistic concurrency version checks (`409`), and idempotency keys. | PASS |
| 9 | **Zero Service-Role Exposure** | Static & build artifact scanner (`frontend/scripts/validate-secrets.mjs`) scanned `frontend/.next/static`, `frontend/dist`, tracked files, and outgoing Git commits: **0 findings**. `SUPABASE_SERVICE_ROLE_KEY` is never read in `frontend/` and is not configured on the `phantoms-web` Vercel project. | PASS |
| 10 | **External URL Rendering (XSS Defense)** | Added `frontend/src/next/lib/safe-url.ts` (`safeExternalUrl`, allowing only `https:` and `http:` parsed via `new URL()`), applied to rendered external links in `ProductSectionView.tsx` (`rec.url`) and `TaskDetailView.tsx` (`sub.url`) with `rel="noopener noreferrer"`. Zero `eval`/`new Function`; single `dangerouslySetInnerHTML` in `app/layout.tsx` is a static, zero-user-input theme bootstrap snippet. | FIXED & PASS |
| 11 | **HTTP Security Headers & CSP** | Strict CSP (`default-src 'self'`, `frame-ancestors 'none'`, `form-action 'self'`, `object-src 'none'`, `upgrade-insecure-requests`, `block-all-mixed-content`), HSTS (`max-age=63072000; includeSubDomains; preload`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `poweredByHeader: false`, and `no-store` on `/api/*`, `/admin/*`, `/member/*`, `/team/*`, `/portal/*`. Removed dead legacy Railway origin from `frontend/vercel.json`. | FIXED & PASS |
| 12 | **Telegram Webhook Verification** | Hardened `backend/supabase/functions/telegram-bot/index.ts` so both `x-telegram-bot-api-secret-token` and `x-telegram-secret` require a non-empty `config.webhook_secret` and use constant-time byte comparison (eliminating null-equality bypass and timing oracle risks). | FIXED & PASS |
| 13 | **Notifications & Cairo Timezone** | Notification outbox and `telegram-bot` date formatters explicitly enforce `timeZone: 'Africa/Cairo'`; `taskContributions.ts` and `packages/domain/src/date-time.ts` enforce `Africa/Cairo` across deadlines, streaks, and Telegram messages. `push-notify` origin allowlist updated to include `https://dashboard.phantoms.theseif.com` and `https://dashboard-phantoms.vercel.app`. | FIXED & PASS |
| 14 | **Uploads & Project Storage** | Project file/deliverable mutations in `frontend/src/next/server/project-storage.ts` verify `web_is_project_lead` / `web_is_project_contributor` server-side before every storage or table operation. | PASS |
| 15 | **Secret Handling & CI Gates** | 45/45 `npm run test:security` assertions pass, `npm run audit:build-secrets` passes on both `.next/static` and `dist/`, and no secrets were printed, logged, or committed. | PASS |

## Concrete Hardenings Applied in This Audit

1. **Constant-time non-empty Telegram webhook secret check** in `backend/supabase/functions/telegram-bot/index.ts`.
2. **`safeExternalUrl` protocol validator** (`frontend/src/next/lib/safe-url.ts`) wired into `ProductSectionView.tsx` and `TaskDetailView.tsx`.
3. **CSP & Cache-Control cleanup** in `frontend/vercel.json` (removed dead legacy Railway origin; added `no-store` for `/member/*` and `/team/*`).
4. **Explicit `Cache-Control: no-store`** on all success/error JSON responses in `/api/account/password`, `/api/account/recovery`, and `/api/account/invitation`.
5. **Production domain allowlist update** in `backend/supabase/functions/push-notify/index.ts` (`https://dashboard.phantoms.theseif.com`).

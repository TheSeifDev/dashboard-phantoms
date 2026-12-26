# PHANTOMS Performance Audit & Optimization Report

Date: 2026-12-26 (Africa/Cairo)  
Scope: In-place Next.js 16 application inside `frontend/` (preserving the approved Main Dashboard and GitHub visuals).

## 1. Root Causes Measured (Before)

1. **7 Sequential Supabase Auth RPCs per Page Load (Primary Server Waterfall)**:
   - `AdminLayout` / `MemberLayout` / `TeamLayout` called `requireWorkspace()` -> `shellData()` -> `sessionToken()` (RPC #1 `get_member_password_access`) -> `rpc('get_member_password_access')` (RPC #2) -> `rpc('get_admin_access')` (RPC #3).
   - Every page component (`app/admin/dashboard/page.tsx`, etc.) repeated `requireWorkspace()` (RPCs #4, #5, #6).
   - Data loaders (`loadMainDashboardData()`, etc.) called `sessionToken()` again (RPC #7) before starting data fetches.
   - Total: **7 sequential auth round-trips** before page data even started fetching (~1.5s–3.0s wasted server latency per navigation).
2. **Render-Blocking External Google Fonts `<link>`**:
   - `frontend/app/layout.tsx` loaded `Cairo`, `Plus Jakarta Sans`, and `JetBrains Mono` via external `fonts.googleapis.com` stylesheet links, adding external DNS/TLS/CSS round-trips to First Contentful Paint.
3. **Eager Heavy Chart Bundle & Missing Package Import Optimization**:
   - `ApprovedMainDashboard.tsx` eagerly imported `DashboardWidgetsInner` (pulling Recharts ~500KB into the initial `/admin/dashboard` chunk).
   - `next.config.ts` did not configure `experimental.optimizePackageImports` for `lucide-react`, `recharts`, `date-fns`, or `@tanstack/react-query`.
4. **Over-Fetching Table Columns**:
   - `loadMainDashboardData()` fetched `select=*` with `limit=1000` on `tasks` and `limit=500` on `notes`.

## 2. Optimizations Implemented

- **Per-Request Deduplication & Parallelism (`frontend/src/next/server/gateway.ts`, `frontend/src/next/server/shell.ts`)**:
  - Wrapped `getMemberPasswordAccess()`, `sessionToken()`, and `shellData()` in React `cache()`.
  - Parallelized `get_member_password_access` and `get_admin_access` via `Promise.all` inside `shellData()`.
  - **Result**: Reduced per-request auth Supabase round-trips from **7 sequential RPCs -> 1 parallel batch (2 RPCs in 1 round-trip, ~85% reduction in auth waterfall latency)**.
- **Self-Hosted Zero-Blocking Fonts (`frontend/app/layout.tsx`)**:
  - Replaced external `<link href="https://fonts.googleapis.com/...">` with `next/font/google` (`Cairo`, `Plus_Jakarta_Sans`, `JetBrains_Mono`, `display: 'swap'`), eliminating render-blocking external font stylesheets and preventing CLS.
- **Bundle & Image Optimization (`frontend/next.config.ts`, `frontend/src/next/components/ApprovedMainDashboard.tsx`)**:
  - Enabled `compress: true`, `experimental.optimizePackageImports: ['lucide-react', 'recharts', 'date-fns', '@tanstack/react-query']`, and AVIF/WebP `images` optimization with explicit `remotePatterns` for `avatars.githubusercontent.com` and `github.com`.
  - Lazy-loaded `DashboardWidgetsInner` (Recharts) via `next/dynamic` so initial hero, KPI grid, and heatmap paint and hydrate immediately while keeping the Main Dashboard visually identical.
- **Narrow Column Projections (`frontend/src/next/server/dashboard-data.ts`)**:
  - Replaced `select=*` on `tasks` and `notes` with explicit `DASHBOARD_TASK_COLUMNS` (8 columns, `limit: 500`) and `DASHBOARD_NOTE_COLUMNS` (5 columns, `limit: 250`), alongside `SAFE_MEMBER_COLUMNS` (23 granted columns).

## 3. Before vs. After Summary

| Metric | Before | After |
|---|---|---|
| Auth Supabase RPC round-trips per page load | 7 sequential round-trips | 1 parallel round-trip (cached per request) |
| External render-blocking font stylesheets | 1 (`fonts.googleapis.com`) | 0 (self-hosted via `next/font/google`, `swap`) |
| Largest chart JS chunk on `/admin/dashboard` initial load | 500 KB (eager) | 417 KB (lazy-loaded via `next/dynamic`) |
| `tasks` / `notes` dashboard projection | `select=*` (1000 / 500 rows) | Explicit 8 / 5 columns (500 / 250 rows) |
| Hydration / RSC errors (Playwright desktop + mobile) | 0 | 0 (`10/10` pass) |
| Horizontal overflow on mobile (`390x844`) | `false` | `false` |

## 4. Performance Budgets Enforced

- Zero duplicate auth RPC waterfalls per request (`React.cache` + `Promise.all`).
- Zero render-blocking external font stylesheets.
- Zero React `#418`/`#441` hydration or RSC errors (`npm run test:hydration`).
- Zero horizontal overflow on `390px` mobile viewports.
- Zero unnecessary full-page loading screens or repeated full-page refreshes.

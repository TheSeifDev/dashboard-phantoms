# Final Post-Cutover Verification Checklist — `https://dashboard.phantoms.theseif.com/`

Date: 2026-12-26  
Target: Migrated `frontend/` Next.js 16 production deployment on `phantoms-web` (`prj_4L0upVZEoq2R58lLWepVjnCz0noU`).

## 1. Automated HTTP & Security Checks

Run immediately after pointing `dashboard.phantoms.theseif.com` to `phantoms-web`:

```bash
BASE="https://dashboard.phantoms.theseif.com"
curl -sS "$BASE/api/version"
# Expect: {"app":"PHANTOMS","runtime":"nextjs","commit":"<main-sha>","env":"production"}

curl -sS -I "$BASE/login" | grep -iE "^(HTTP/|content-security-policy|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy|permissions-policy|cache-control)"
# Expect: HTTP/2 200, strict CSP, HSTS preload, X-Frame-Options: DENY, nosniff, no-store

curl -sS -o /dev/null -w "%{http_code}\n" "$BASE/api/dashboard/contributions"
# Expect: 401

curl -sS -o /dev/null -w "%{http_code}\n" -X POST -H "Origin: https://evil.example" -H "Content-Type: application/json" -d '{}' "$BASE/api/work/session"
# Expect: 403

curl -sS -o /dev/null -w "%{http_code} -> %{redirect_url}\n" "$BASE/dashboard"
# Expect: 307 -> https://dashboard.phantoms.theseif.com/admin/dashboard

for p in /manifest.json /sw.js /version.json /offline.html; do
  echo "$p: $(curl -sS -o /dev/null -w '%{http_code}' "$BASE$p")"
done
# Expect: 200 on all four PWA assets
```

## 2. Authenticated Owner / Head / Member Verification

1. Sign in at `https://dashboard.phantoms.theseif.com/login` with an Owner/Admin account:
   - Confirm `document.cookie` does **not** expose `phantoms_access` (HttpOnly enforced).
   - Confirm `/admin/dashboard` renders the preserved Main Dashboard (Hero + HeroHexCluster, 4-column KPI sparkline row on desktop, Team Contributions Hex Hive + 2D/3D toggle + Merge GitHub toggle + Streaks + Methodology).
   - Confirm switching between Admin Workspace, Team Workspace (for linked Heads/Monitors), and Member Portal (`/member`) works seamlessly from the sidebar workspace switcher.
2. Verify redesigned sections load real production data from `wxwoaputugxwysuhcebv`:
   - `/admin/tasks` & `/admin/tasks/[assignmentId]` (lifecycle transitions + Cairo timestamps)
   - `/admin/performance` (unified Notes + Evaluations + auditable Ranking)
   - `/admin/members` (directory + invitations + join review queue)
   - `/admin/meetings`, `/admin/teams`, `/admin/web-projects`, `/admin/icpc`, `/admin/assistant`, `/member/notifications`
3. Verify mobile viewport (`390px`) has zero horizontal overflow and responsive bottom navigation.
4. Verify legacy Vite rollback URL `https://dashboard-phantoms.vercel.app/` remains healthy as fallback.

## 3. 24-Hour Post-Cutover Monitoring

- Inspect Vercel runtime logs on `phantoms-web` (`get_runtime_logs`) for any unexpected `5xx` responses.
- Inspect Supabase Auth and PostgREST logs on `wxwoaputugxwysuhcebv` for any elevated auth or RPC errors.
- Confirm Telegram notifications and scheduled reminders deliver with `Africa/Cairo` formatted dates.

# Phase 6 UI and UX verification

The Vite Main Dashboard remains unchanged. The Next workspace uses the shared PHANTOMS tokens, hexagonal brand treatment, surface hierarchy and accent colors. The supplied images informed general layout exploration. They do not replace the Main Dashboard design anchor.

## Implemented

- A shared responsive shell provides workspace selection, contextual navigation, breadcrumbs, page search, keyboard shortcut, notification access and sign-out.
- The workspace dashboard presents Cairo dates, assignment summaries and links to authorized actions.
- Task cards support text and state filters. Task detail retains the existing lifecycle controls.
- Authorized workspace managers can edit task metadata with Cairo deadlines and conflict feedback. Team profile, ledger and reference editing use scoped forms.
- Feature panels support record filtering, empty states, status labels and scoped action forms. The shared loading, error and not-found boundaries cover server rendering failures.
- Forms expose save progress and success or failure feedback. Workspace denial and expired-session views link back to a safe entry point.
- The member notification center includes task and announcement read receipts.

## Verification

The disposable Playwright suite exercises mobile 390 × 844, tablet 768 × 1024 and desktop 1280 × 800 layouts. It checks navigation, search, task and notification visibility, and horizontal overflow. It also exercises role switching and scoped commands.

These are automated layout and interaction checks. A direct Next.js parity comparison with the approved Vite dashboard, assistive technology review and manual device review remain outstanding. Feature panels use a shared presentation and still need feature-specific refinement before cutover.

## Local visual review

The Next dashboard was inspected in Chromium at 1440 × 900 and 390 × 844 using synthetic responses from a loopback-only mock. The review identified a compact mobile search label issue, which was corrected. The dashboard now uses the existing visual anchor's greeting, status chips, hexagonal illustration, quick actions and colored metric cards. Counts represent the returned recent assignments and do not claim historical dashboard totals. The mock review does not establish production data parity or replace assistive technology testing.

## Protected dashboard and GitHub comparison

The approved Vite dashboard source and route files have no changes relative to main `72e5cd3967ceb0d03e2691b3a136b5c0b2708e0e`. The disposable Chromium run captured the current branch at 1440 × 1000. Screenshots mask account and member text. The linked GitHub account and its three contributions are synthetic browser fixtures. [Main Dashboard screenshot](../audit/phase6-evidence/main-dashboard-1440.png) and [GitHub contribution panel screenshot](../audit/phase6-evidence/github-experience-1440.png) are preserved in the repository. The [browser run](https://github.com/TheSeifDev/dashboard-phantoms/actions/runs/51846608353) also checks that the contribution grid renders, the GitHub count is three, one account connects, and the GitHub merge toggle turns off and on.

Visual inspection confirms the Vite screenshot retains the dark navy palette, right sidebar, greeting and hexagon hero, metric cards, contribution panel, hexagon calendar, status badges, and GitHub controls. Source comparison confirms the approved Vite layout, cards, colors and interactions were not edited in Phase 6. This proves the current Vite route is preserved. It does not prove that live GitHub data will be available in every environment.

**Cutover gap.** The new Next.js "/admin/dashboard" view in `apps/web/lib/product-dashboard.tsx` renders task summaries and has no GitHub contribution visualization, GitHub statistics, or GitHub controls. Replacing the approved Vite dashboard with that route would materially change the approved experience. PR #86 remains a draft and must not be merged or used for dashboard cutover until the Next.js route preserves the approved dashboard and GitHub behavior and passes a direct browser comparison.

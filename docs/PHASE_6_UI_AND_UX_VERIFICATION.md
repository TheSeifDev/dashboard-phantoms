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

**Earlier cutover gap.** At the time of the original report, the new Next.js "/admin/dashboard" view rendered task summaries without the GitHub visualization or controls. The continuation evidence below records the implementation that closed that GitHub vertical-slice gap. PR #86 remains a draft until the complete Next.js dashboard has passed the protected Main Dashboard parity review.

## Next.js GitHub implementation evidence

The GitHub cutover gap was implemented through commits `5af4e8d`, `bd624ed`, `c84cabb`, `4e869da`, `965a580`, and `d48bea6`. The Next dashboard now includes the server-rendered contribution projection, Cairo-safe calendar, intensity and team heat legends, monthly totals, total contributions, active days, current and longest streaks, GitHub connection state, linked account identity, merge control, keyboard navigation, 3D skyline, and empty, disconnected, unavailable, loading, and retry states.

The browser suite uses a loopback-only synthetic GitHub server. It never connects to real GitHub accounts. It verifies the heatmap, statistics, toggle, empty state, disconnected state, error state, linked account identity, keyboard movement, day disclosure, malformed day requests, forged account denial, mobile layout, tablet layout, and desktop layout. The disposable gate captures `main-dashboard-1440.png`, `github-experience-1440.png`, and `github-experience-mobile.png` in the `phase-6-next-github-evidence` artifact.

The Next GitHub panel preserves the approved Vite panel’s dark navy surface, hexagonal cells, blue to violet to pink intensity progression, year and scope controls, streak cards, GitHub merge bar, account status, legend, and 3D interaction. The protected Vite Main Dashboard and GitHub panel source remain unchanged relative to main. The Next shared shell and dashboard hero still differ from the approved Vite Main Dashboard shell, so this evidence verifies the GitHub vertical slice and protected Vite behavior; it does not authorize a complete dashboard cutover or claim full pixel parity.

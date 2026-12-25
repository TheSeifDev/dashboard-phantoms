# Vite to Next.js Migration Plan

## Phase 0
Freeze current behavior, inventory routes, dependencies, environment variables, data contracts, and production integrations.

## Phase 1
Create the Next.js shell, design system, auth boundary, route groups, and compatibility API layer without changing production data.

## Phase 2
Migrate one vertical slice: Tasks + Submissions + Reviews.

## Phase 3
Migrate workspaces and remaining domains incrementally.

## Phase 4
Run parallel validation, switch deployment, then retire Vite only after acceptance criteria pass.

## Constraint
Do not perform a big-bang rewrite or change database semantics during the framework migration unless explicitly documented.

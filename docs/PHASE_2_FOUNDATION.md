# Phase 2 Foundation

This document records the non-invasive foundation introduced for the rebuild.

## Boundaries

- `frontend/` remains the current Vite production application.
- `apps/web/` and `apps/mobile/` are reserved target boundaries; no Next.js or native business logic was introduced.
- `packages/domain/` owns identity, workspace, permission, workflow, and Cairo time contracts.
- `packages/api/` owns stable command context, result, compatibility, and typed error contracts.
- `packages/config/` owns framework-neutral runtime configuration shape.
- `packages/ui/` owns the first shared primitives and semantic tokens.
- `frontend/src/foundation/` is a read-only compatibility seam for existing Vite state and routes.
- `tests/foundation/` is the isolated contract test harness.

## Design anchor

The shared tokens preserve the current dashboard's crimson/indigo identity, frosted surfaces, semantic states, touch target size, spacing/radius scale, and dark-theme approach. Existing dashboard CSS is not replaced in Phase 2.

## Explicit non-goals

- No feature migration.
- No route replacement.
- No database or migration edits.
- No production configuration/deployment changes.
- No session unification implementation yet; only its target contract seam exists.


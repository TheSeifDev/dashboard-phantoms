# Vite compatibility boundary

This directory is the compatibility seam between the current Vite application and the Phase 2 foundation contracts.

It intentionally does not change the router, layouts, feature pages, Supabase clients, or production behavior. New target code must depend on the contracts in `packages/domain`, `packages/api`, `packages/config`, and `packages/ui`; legacy feature code remains under `frontend/src/features` until an approved vertical-slice migration.


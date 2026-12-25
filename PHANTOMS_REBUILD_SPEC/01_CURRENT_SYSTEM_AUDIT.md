# Current System Audit

## Current stack
- React + Vite SPA
- React Router
- Supabase Auth, Postgres, RLS, RPCs, Edge Functions
- Zustand + TanStack Query
- PWA + Capacitor Android
- Many feature folders and a large historical migration chain

## Current structural problems
- Auth, authorization, business logic, database triggers, and UI guards overlap.
- Member, admin, team, ICPC, and Web Projects workspaces are not designed as one product.
- Notes, ratings, evaluations, bonuses, and ranking overlap.
- Task submission state is stored inside a JSON tracking object.
- Notifications have multiple delivery paths.
- Routes and feature pages use different visual systems.
- The repository contains accumulated fixes and reports without one current source of truth.

## Audit conclusion
This requires re-architecture and product redesign, not a local refactor. Preserve useful data and proven security behavior where possible, but do not let the current folder structure dictate the target system.

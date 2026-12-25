# Target Architecture

## Principles
1. Domain boundaries before framework migration.
2. Server-side authorization is authoritative.
3. One identity, one session model, explicit workspace access.
4. Business rules live in domain services/RPC contracts, not page components.
5. Events are first-class records.
6. UI routes are projections of product domains, not database tables.

## Target layers
- `apps/web`: Next.js App Router application
- `apps/mobile`: Capacitor shell sharing the web application contract
- `packages/ui`: design system and accessible primitives
- `packages/domain`: shared types, schemas, permissions, and workflow states
- `packages/api`: typed server/client API contracts
- `packages/config`: environment and runtime configuration
- `supabase/migrations`: canonical database history
- `supabase/functions`: external delivery and integration boundaries

## Rule
No page may call raw database tables for a business mutation when a domain command exists.

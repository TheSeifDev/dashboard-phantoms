# Target Project Structure

```text
apps/web/
  app/(public)/
  app/(auth)/
  app/(workspace)/
  app/(workspace)/admin/
  app/(workspace)/team/
  app/(workspace)/member/
  components/
  features/
  lib/
packages/ui/
packages/domain/
packages/api/
packages/config/
supabase/migrations/
supabase/functions/
tests/e2e/
tests/integration/
docs/
```

## Feature rule
Each feature owns its UI, schemas, query keys, commands, read models, and tests. Cross-feature imports must go through public contracts.

## Forbidden structure
- Giant shared `api.ts` files.
- Page components containing authorization rules.
- Feature folders importing another feature's internals.
- Duplicate implementations for the same workflow.

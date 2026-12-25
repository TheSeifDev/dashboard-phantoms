# Rollout and Data Migration

## Rules
- Preserve production data.
- Create a migration map from legacy concepts to target concepts.
- Keep old reads available during transition where safe.
- Backfill performance events from historical task approvals and ratings.
- Do not convert note text markers into ranking logic in the new system.
- Use feature flags and staged rollout.
- Keep rollback documentation for every release.

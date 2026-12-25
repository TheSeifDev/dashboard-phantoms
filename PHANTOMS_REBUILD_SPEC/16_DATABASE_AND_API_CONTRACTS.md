# Database and API Contracts

## Contract rules
- Prefer typed domain commands and read models over arbitrary table access.
- Keep authorization in database functions/policies or trusted server routes.
- Use explicit result schemas and stable error codes.
- Mutations must be atomic where business state and performance/notification events are related.
- New migrations must be forward-only, reversible in data effect where possible, and accompanied by tests.

## API rule
The frontend consumes contracts, not implementation details of tables or migrations.

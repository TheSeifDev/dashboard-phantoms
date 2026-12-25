# PHANTOMS task workspace

The target Next.js application exposes task lists and details under
`/member/tasks`, `/team/:teamId/tasks` and `/admin/tasks`.
Detail URLs append the assignment UUID. The existing Vite application remains
independent and continues to use its existing routes and data.

Run `npm ci` and `npm run dev` in this directory. Configure
`SUPABASE_URL` and `SUPABASE_ANON_KEY` for a disposable local Supabase stack.
The target login uses Supabase password authentication and an HTTP-only,
SameSite cookie. Commands and reads call scoped database RPCs with the user's
bearer token. Expired sessions require signing in again.

The additive migration creates separate work tables. It does not import or
alter legacy tasks. Creation is available through the authenticated
`/api/work/tasks` endpoint with an idempotency key. Existing task migration and
production cutover require separate approval.

The outbox worker runs with `npm run outbox:once`. It requires server-only
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VAPID_SUBJECT`,
`VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. Schedule it in an approved
server environment when ready. In-app delivery is deduplicated in the database.
Telegram hands off to the existing deduplicated Telegram queue. Push uses a
stable notification tag, but external delivery can still repeat if the worker
stops after sending and before acknowledging the job.

# Security Requirements

- No secrets in client bundles, repository artifacts, logs, screenshots, or docs.
- No fixed temporary passwords.
- No development bypass outside isolated local development.
- No client-only authorization.
- Every scoped command validates server-side ownership and role.
- Destructive operations require explicit confirmation and audit records.
- Webhook and integration endpoints require strict authentication, origin/network controls, replay protection, and rate limits.
- CI pull-request code must not access release secrets or signing keys.
- Security tests cover cross-role and cross-team access denial.

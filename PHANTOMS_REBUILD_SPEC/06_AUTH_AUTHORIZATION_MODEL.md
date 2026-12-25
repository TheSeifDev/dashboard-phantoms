# Auth and Authorization Model

## Identity
Use one authenticated identity per person. Do not copy a member session into an admin session or maintain parallel auth ownership for the same account.

## Roles
- `owner`: complete system authority
- `admin`: global operational access according to permissions
- `head`: scoped team manager
- `monitor`: scoped team observer/operator
- `member`: member workspace access

## Workspace access
Heads and Monitors may access both their Member Portal and their authorized Team Console. Admins may access Member Portal when they have a linked member identity. Workspace switching must be explicit and visible.

## Enforcement
The database/API is authoritative. UI visibility is convenience only. Every command must validate identity, role, scope, and resource ownership server-side.

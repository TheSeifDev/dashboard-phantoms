# PHANTOMS Phase Prompts

## Phase 1 — Discovery
Read the repository and all specification files. Produce the discovery report, identify contradictory behavior, and list risks. No code changes.

## Phase 2 — Foundation
Implement the target monorepo/application structure, design tokens, shared primitives, typed configuration, error model, and test harness. Do not migrate features yet.

## Phase 3 — Identity and Workspaces
Implement one session model, explicit workspace switching, role/permission contracts, and server-side authorization tests. Verify Owner, Admin, Head, Monitor, and Member flows.

## Phase 4 — Tasks Vertical Slice
Implement Task → Assignment → Submission → Review → Approval. Include history, atomic performance event creation, timezone policy, and notification event emission.

## Phase 5 — Product Workspaces
Migrate Team, Performance, Web Projects, ICPC, Calendar, and Communications using the target navigation and design system. Remove duplicated routes and concepts.

## Phase 6 — Integrations and Mobile
Implement in-app, Push, and Telegram delivery through the notification job model. Stabilize PWA and Capacitor behavior and test real Android installation.

## Phase 7 — Migration and Cutover
Backfill data, run parallel validation, perform responsive/security/E2E acceptance, and prepare a reversible production cutover. No deployment without explicit approval.

# PHANTOMS Full Rebuild — Master Prompt for Codex

You are rebuilding the PHANTOMS Dashboard from the existing repository into a coherent, secure, responsive operations platform.

## User intent
Perform a complete refactor and redesign. The current architecture, structure, auth, authorization, UX, UI, task flow, notification system, scheduling, mobile behavior, and security posture are not acceptable. The result must be a major product-level change that makes the team prefer PHANTOMS over WhatsApp for operational work.

## Non-negotiable constraint
The current Main Dashboard is the visual anchor. Preserve its core design identity and improve its hierarchy, responsiveness, content accuracy, and integration. All other screens may be redesigned substantially.

## Required reading
Read every file in `PHANTOMS_REBUILD_SPEC/` before changing code. Then inspect the complete repository, current deployment configuration, migrations, tests, and runtime contracts.

## Working rules
1. Do not start with a blind Vite-to-Next conversion.
2. Do not delete production data or rewrite migrations destructively.
3. Do not hide authorization problems with UI checks.
4. Do not preserve duplicate concepts only because they exist today.
5. Do not add a feature without a domain owner, permission model, route, test, and acceptance criterion.
6. Work in phases and report findings before implementation.
7. Keep changes reviewable and commit-sized.
8. Do not deploy, push, rotate secrets, or change production configuration without explicit approval.

## Target outcome
One coherent product with explicit Member, Team, and Admin workspaces; one identity/session model; server-authoritative authorization; normalized task/submission/review flows; a unified performance model; event-driven notifications; unified scheduling; a shared design system; responsive web; and a stable Capacitor shell.

## First action
Produce `REBUILD_DISCOVERY_REPORT.md` containing the current dependency graph, route map, domain map, auth/session flow, permission matrix, database/migration inventory, production risks, and a proposed execution sequence. Do not modify application code until this report is complete and reviewed.

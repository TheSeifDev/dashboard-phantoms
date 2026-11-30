# Security Audit — Dashboard Phantoms

**Repository:** `/home/ubuntu/dashboard-phantoms`  
**Commit:** `bf8fa286d6afd0178b61097b25900aa0cfabd312`  
**Audit date:** 2026-11-30  
**Method:** Authorized local-only white-box static code review and synthesis of the supplied module reports, repository source contexts, coverage artifacts, and `/home/ubuntu/audit-work/inventory.json`; this pass is a targeted correction of the existing report, not a new audit.

> **Scope and verification boundary.** This is a source-level audit, not a production certification. No application or production/external service endpoint was contacted, including hosted Supabase/Edge, WhatsApp bridge/service, Telegram/provider, or other application URLs. Dependency registry/advisory requests, including the supplied `npm audit` runs and advisory verification, were allowed; no package install, build, test, SQL statement, migration, Docker stack, deployment, credential use, or live attack was performed. Every remediation below is a proposal: unapplied and untested. Production configuration, effective deployed RLS/grants, migration history, provider behavior, network exposure, secret availability, CI policy, and runtime identity/session behavior remain unverified.

## 1. Executive Summary

### Overall posture

The repository has a meaningful defense-in-depth posture: the current frontend is a React/Vite application; sensitive operations generally terminate at Supabase Auth, RLS, scoped RPCs, or authenticated Edge Functions; member flows use canonical Auth/member/device binding; many `SECURITY DEFINER` functions pin `search_path`; the current migration chain narrows historical broad grants and fail-open compatibility paths; WhatsApp service authentication normally fails closed; local E2E tooling has strong loopback and credential-safety checks; and the frontend contains useful URL, spreadsheet, body-size, recipient-count, and destructive-action controls.

The posture is nevertheless **not ready to call secure by default across all deployment and operator surfaces**. The most urgent issues are the fixed administrator reset credential, CI workflows that execute repository-controlled pull-request code with write-capable permissions and a release-keystore path, bootstrap URL validation that can send a server-side Supabase key to an attacker-influenced host, and the conditional plaintext/bypass exposures in the WhatsApp bridge/service. The database review also found current object-scope defects in inactive-team content and ICPC APIs, and the Telegram `/projects` service-role path does not reuse Web Projects object authorization.

No Critical finding is supported by the supplied evidence. Six High, fifteen Medium, ten Low, and zero Informational findings are counted after deduplication. Conditional/deployment-dependent risks are explicitly marked below; they are not claims that production is currently exposed.

### Findings count

| Severity | Count | Interpretation |
|---|---:|---|
| Critical | 0 | No evidence-supported Critical issue. |
| High | 6 | Fix before treating affected authentication, operator, CI, or network surfaces as production-ready. |
| Medium | 15 | Prioritize by confidentiality/integrity reachability and deployment likelihood. |
| Low | 10 | Fix in the normal hardening cycle; several are conditional or local/operator-only. |
| Informational | 0 | No remaining finding is classified as informational. |
| **Total** | **31** | Deduplicated current evidence-supported findings. |

### Immediate priorities

1. **Replace the globally fixed member temporary password** in the server-side enrollment controller with a cryptographically random, short-lived credential; do not let the UI advertise a constant. Invalidate or force rotation of existing sessions according to product policy, and audit reset events without logging credentials.
2. **Separate untrusted PR validation from signing/release authority.** PR jobs should have read-only permissions and no release secrets; signing and publication should run only from a trusted push/protected environment with narrowly scoped permissions. Pin action references and deployment tooling.
3. **Make bootstrap endpoint validation exact and fail closed.** Require the exact approved HTTPS host, reject credentials/userinfo/ports, disable redirects, and never send a server-side Supabase key to a URL that is only prefix-checked.
4. **Close network/configuration hazards in the WhatsApp surfaces.** Bind the bearer-token bridge to loopback unless TLS termination is explicitly proven; reject development bypass outside an explicit loopback development/test mode; enforce CORS allowlists in every shared environment; require an explicit `SUPABASE_URL`; and cap bridge recipient batches server-side.
5. **Repair server-side object scope.** Add `teams.is_active` to meeting/reference reads and writes; apply ICPC visibility/author rules to calendar/detail/notes/activity RPCs; and replace Telegram’s unrestricted service-role project read with a chat-bound, membership-aware RPC.
6. **Remove sensitive repository artifacts and unsafe runbook behavior.** Replace plaintext Groq key entry/retrieval instructions, remove/redact tracked member screenshots and plaintext member import data, and update the runbook to the canonical migration/CORS model.
7. **Reduce supply-chain exposure.** Upgrade or override the affected `uuid`, `glob`, `minimatch`, and `esbuild` dependency chains after compatibility review; pin GitHub Actions and Gradle artifacts; and stop runtime `npx` resolution of privileged Vercel tooling.

### Architecture, trust boundaries, and entry points

The assessed system is not a Next.js application. There are **no Next.js server actions and no Next.js API routes** in the reviewed stack. The actual composition is:

```text
Browser / Capacitor Android app
  ├─ React + Vite frontend, client-side router, service worker, local browser storage
  ├─ Supabase Auth + PostgREST/RPC + RLS + migrations/tests
  ├─ Supabase Edge Functions (member enrollment, AI, push, Telegram, WhatsApp, deletion)
  └─ Optional Telegram/WhatsApp integrations

Node operational surfaces
  ├─ whatsapp-service (Express/mock service; bearer + Supabase capability checks)
  └─ whatsapp-bridge (older HTTP bridge; bearer token; Baileys/session store)

External/control-plane surfaces
  ├─ Telegram webhook/provider and WhatsApp provider/local session
  ├─ Vercel/GitHub Actions/registry/Gradle/npm build and release chain
  ├─ Android OS, Capacitor plugins, FileProvider URI grants
  └─ Operator scripts, runbooks, seed/import/capture/E2E helpers
```

The principal trust boundaries are: (a) browser-controlled input to Supabase/Edge APIs; (b) authenticated member/admin identity to server-side RLS/RPC/capability checks; (c) Telegram/WhatsApp provider events to service-role integration code; (d) local operator/process input to bridge and helper scripts; (e) pull-request-controlled repository code to CI credentials and write-capable GitHub/Vercel/release operations; and (f) Android app/plugin code to OS file-sharing grants. Security decisions must be enforced at the server/RPC/Edge/CI boundary, not only in client-side route visibility or validation.

Important assessed entry points include frontend routes and member/admin mutations; direct Supabase RPCs and table policies; Edge Function HTTP handlers; Telegram commands/callbacks/webhooks; WhatsApp service diagnostics/push/connect/send routes; the WhatsApp bridge `/v1/*` bearer API; CI pull-request workflows; owner bootstrap; seed/import/capture/secret-scanner helpers; Android FileProvider configuration; and dependency/build acquisition paths. The complete tracked-path inventory is in the appendix.

### Migration-chain interpretation

Findings are based on the **current composed forward migration chain**, whose latest reviewed migration at audit time was `20261126130000_team_rpc_scope_isolation.sql` and whose remediation branch adds `20261130120000_security_audit_remediation.sql`, except where a finding is explicitly a local Edge/tooling/documentation/configuration issue. Earlier fail-open admin compatibility branches, broad member grants, and obsolete email-based owner logic were not promoted to current findings where later migrations replace them. The standalone `backend/supabase_setup.sql`, `backend/patch.sql`, and older SQL artifacts are legacy/deployment navigation material unless a current execution path was shown. This conclusion depends on migrations being applied in the checked-in order; a partially applied, drifted, or separately provisioned database could differ and was not verified.

### Review coverage and limits

All 13 supplied module reviews completed; no module reported a failed assignment. Module 13 dependency conclusions use the supplied `npm audit` artifacts and direct advisory verification. Coverage reconciles to 878 tracked paths: 800 text paths reviewed in full and 78 binaries reviewed for metadata. No paths were blocked. Binary source was not decompiled; module 12 visually inspected representative screenshots where PII was plausible, not every binary. Static review cannot establish effective production state, runtime session wiring, actual grants, provider/network exposure, CI secret policy, or exploitability of conditional risks.

## 2. Findings Breakdown

Findings are ordered Critical, High, Medium (including MEDIUM-15), then Low. IDs are stable report IDs, independent of the originating module IDs. All snippets are secure-code proposals only; they were not applied or tested.

## Critical

**No Critical findings were supported by current evidence.**

## High

### HIGH-01 — Administrator member-password reset uses one globally fixed temporary credential

- **Severity:** High
- **OWASP:** A07:2021 Identification and Authentication Failures; CWE-798/CWE-521
- **Status:** Current code path; exploitation is conditional on an administrator initiating a reset, the member not rotating the credential, and an attacker knowing the member email. Not a claim of a live authentication attempt.
- **Exact evidence:** `frontend/src/features/members/MemberPasswordResetModal.tsx`, `MemberPasswordResetModal`, lines 72–80 and 135–155; `frontend/src/features/members/memberInviteApi.ts`, `useSetMemberPassword`, lines 297–312; cross-read `backend/supabase/functions/member-password-enrollment/controller.ts`, `DEFAULT_TEMPORARY_PASSWORD`/`validateSetPassword`, lines 289–341 and `setPassword`, lines 647–675; controller test lines 892–915.

**Root cause and impact.** The UI submits only a member ID, the controller treats an omitted password as valid, and the server substitutes a single hard-coded temporary credential that is also disclosed by the UI. During the reset window, knowledge of a member email plus awareness of the constant can permit member login and access to that member’s portal capabilities. The risk is amplified across accounts because the fallback is reusable.

**Conceptual attack path and prerequisites:** (1) An administrator initiates the reset; (2) the Edge controller writes the fixed credential to the target Auth account; (3) before rotation, an attacker who knows the target email submits the fixed credential; (4) successful login yields the member session/device-bound capabilities until rotation or revocation. No live authentication was attempted.

**Proposed secure patch:** Generate on the server, never accept or show a fixed default, and enforce expiry/rotation. The exact existing password policy must be preserved during implementation.

```ts
const TEMPORARY_PASSWORD_LENGTH = 20;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

function randomTemporaryPassword(): string {
  const result: string[] = [];
  const limit = 256 - (256 % ALPHABET.length);
  const bytes = new Uint8Array(64);
  while (result.length < TEMPORARY_PASSWORD_LENGTH) {
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte >= limit) continue;
      result.push(ALPHABET[byte % ALPHABET.length]);
      if (result.length === TEMPORARY_PASSWORD_LENGTH) break;
    }
  }
  return result.join('');
}

// In validateSetPassword, keep the existing hasExactKeys/memberId and
// password-policy checks; replace only the fallback assignment.
const password = hasPassword ? body.password : randomTemporaryPassword();
```

This is an insertion/replacement snippet for `backend/supabase/functions/member-password-enrollment/controller.ts`, not an applied patch. Keep the existing response handoff in `setPassword`: after `applyGuardedPassword(...)` succeeds, return only to the authorized caller with the existing `temporaryPassword: parsed.password` and `mustChangePassword: true` fields. Do not invent an expiry response field, log the credential, or weaken the existing password policy; implement expiry/rotation and session invalidation through the existing database/session mechanisms if product policy requires them.

### HIGH-02 — Bearer-token WhatsApp bridge serves administrative HTTP on all interfaces without TLS

- **Severity:** High when reachable outside loopback; otherwise conditional.
- **OWASP:** A02:2021 Cryptographic Failures
- **Status:** Deployment-dependent. The source binds `node:http` to `0.0.0.0`; production network exposure and proxy TLS were not verified.
- **Exact evidence:** `backend/whatsapp-bridge/src/server.ts`, `handle`, lines 33–93, listener lines 97–100; `backend/whatsapp-bridge/src/adminAuth.ts`, lines 6–15; `.env.example`, lines 1 and 6.

**Root cause and impact.** A bearer-authenticated administrative API is exposed through plaintext HTTP on every interface. A network observer on a LAN, forwarded port, or externally reachable host could capture and replay the bearer token to control the WhatsApp session or dispatch messages. CORS does not protect an Authorization header in transit.

**Conceptual attack path and prerequisites:** (1) Operator deploys the bridge on a non-loopback route or forwards its port; (2) an attacker can observe traffic; (3) the admin sends a request with the bearer token; (4) the attacker replays the token to `/v1/connect`, `/v1/revoke`, or send endpoints before expiry/revocation. Strict loopback deployment makes the remote path unavailable but is not enforced by current code.

**Proposed secure patch:** Refuse non-loopback plaintext and require an explicitly configured TLS-terminating proxy or `node:https`.

```ts
const host = process.env.WHATSAPP_BRIDGE_HOST ?? '127.0.0.1';
const loopback = ['127.0.0.1', '::1', 'localhost'].includes(host);
const tlsTerminated = process.env.WHATSAPP_BRIDGE_TLS_TERMINATED === 'true';
if (!loopback && !tlsTerminated) {
  throw new Error('Refusing to expose the WhatsApp bridge without TLS termination.');
}

createServer((req, res) => { void handle(req, res); })
  .listen(config.port, host);
```

The deployment must also enforce HTTPS, network ACLs, token expiry/revocation, and a trusted proxy boundary.

### HIGH-03 — Development authentication bypass can become an unauthenticated admin API

- **Severity:** High if reachable with bypass active; otherwise conditional.
- **OWASP:** A07:2021 Identification and Authentication Failures; A05:2021 Security Misconfiguration
- **Status:** Explicit development/test behavior, not asserted as current production exposure. Risk exists for staging/preview/misconfigured non-production environments.
- **Exact evidence:** `backend/whatsapp-service/src/config.ts`, lines 43–46; `backend/whatsapp-service/src/middleware/auth.ts`, lines 28–39; `backend/whatsapp-service/src/index.ts`, lines 48–57; `.env.example`, lines 1–6.

**Root cause and impact.** Any `NODE_ENV` other than exactly `production` sets development mode, and `ALLOW_DEV_BYPASS=true` accepts missing/fixed mock tokens. The middleware protects diagnostics, push, and all WhatsApp routes, so an exposed staging/preview service can provide broad administrative control.

**Conceptual attack path and prerequisites:** (1) A non-production deployment uses `NODE_ENV=staging`, a typo, or `NODE_ENV=test`; (2) bypass is enabled or inherited; (3) attacker reaches the service without Authorization; (4) the mock identity reaches connect, revoke, dispatch, or diagnostics routes.

**Proposed secure patch:** Make bypass an explicit loopback-only mode and reject invalid combinations at startup.

```ts
// backend/whatsapp-service/src/config.ts: compute these before the config initializer.
const nodeEnv = process.env.NODE_ENV ?? 'development';
const host = process.env.HOST ?? '127.0.0.1';
const loopback = host === '127.0.0.1' || host === '::1' || host === 'localhost';
const requestedBypass = process.env.ALLOW_DEV_BYPASS === 'true';
const devTestMode = nodeEnv === 'development' || nodeEnv === 'test';
if (requestedBypass && (!devTestMode || !loopback)) {
  throw new Error('Dev bypass requires loopback development/test mode.');
}

// Add `host: string` to AppConfig. Inside the existing
// `export const config: AppConfig = { ... }` object, retain the existing
// port/supabaseUrl/supabaseAnonKey/corsOrigins fields and add/replace:
host,
nodeEnv,
isDev: nodeEnv === 'development',
isTest: nodeEnv === 'test',
allowDevBypass: requestedBypass,
isMock: true,
```

In `backend/whatsapp-service/src/index.ts`, replace the direct-run listener with this integrated call so the validated loopback value is not an unused guard:

```ts
if (isDirectRun) {
  server = app.listen(config.port, config.host, () => {
    console.info(
      `[WhatsApp Service] Server listening on ${config.host}:${config.port} (mode: ${config.nodeEnv}, mock: ${config.isMock})`
    );
  });
}
```

The auth middleware must continue to use `config.allowDevBypass`; remove fixed shared-token literals for shared environments. These are contextual replacements, not an applied or tested patch.

### HIGH-04 — Secret scanner interpolates repository filenames into a shell command

- **Severity:** High for an operator/CI local execution surface; not an anonymous application finding.
- **OWASP:** A03:2021 Injection; CWE-78
- **Status:** Current code weakness; exploitation requires a malicious filename and an operator running the scanner.
- **Exact evidence:** `frontend/scripts/validate-secrets.mjs`, `scanContent`, lines 115–157, especially line 142; traversal and `scanFile`, lines 159–180; outgoing history interpolation, lines 221–249 and 227.

**Root cause and impact.** A path derived from recursive directory entries is embedded in `execSync('git ... "${filePath}"')`. Double quotes do not prevent command substitution, so a filename containing shell metacharacters can execute with the operator/CI account’s permissions. Potential impact includes local secret disclosure, file modification, or runner compromise.

**Conceptual attack path and prerequisites:** (1) Contributor/local attacker introduces a filename containing `$()` or backticks; (2) operator runs `node frontend/scripts/validate-secrets.mjs`; (3) traversal reaches the filename; (4) shell expansion executes before Git.

**Proposed secure patch:** Use argument-vector APIs, `--`, path validation, and a strict hexadecimal revision check.

```js
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function tracked(filePath) {
  if (typeof filePath !== 'string' || filePath.includes('\0')) return false;
  const absolute = path.resolve(ROOT, filePath);
  const relative = path.relative(ROOT, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  try {
    execFileSync('git', ['-C', ROOT, 'ls-files', '--error-unmatch', '--', relative], { stdio: 'pipe' });
    return true;
  } catch { return false; }
}

// Replace the existing interpolated git show call inside the `for (const rev of revs)` loop.
const safeRev = /^[0-9a-f]{40}$/i.test(rev) ? rev : null;
const diff = safeRev
  ? execFileSync('git', ['-C', ROOT, 'show', safeRev, '-U0'], { encoding: 'utf8' })
  : '';
```

Use the repository-relative filename already produced by `path.relative(ROOT, filePath)`; run the existing scanner from the repository root as `node frontend/scripts/validate-secrets.mjs`. Replace the existing interpolated `git rev-list` call with `execFileSync('git', ['-C', ROOT, 'rev-list', 'origin/main..HEAD'], { encoding: 'utf8' })` as well. These are integrated replacements for `frontend/scripts/validate-secrets.mjs`, not a claim that the source was changed or tested.

### HIGH-05 — Owner bootstrap can send a server-side key to an attacker-influenced host

- **Severity:** High; configuration/operator-dependent.
- **OWASP:** A10:2021 Server-Side Request Forgery; A02:2021 Cryptographic Failures
- **Status:** Current code; requires influence over `SUPABASE_URL` or the bootstrap environment.
- **Exact evidence:** `backend/scripts/bootstrap-phantoms-owner.mjs`, URL validation lines 27–29; `request`, lines 31–36; Auth/database/write calls lines 42, 46, and 62–66.

**Root cause and impact.** Validation checks only the first DNS label against the expected project reference. An attacker-controlled host can therefore pass, and `fetch` sends the service key in both `apikey` and `Authorization`; redirects are not disabled. If an operator runs the bootstrap with that configuration, the attacker receives a privileged key that may compromise the real project.

**Conceptual attack path and prerequisites:** (1) Attacker influences environment, CI variable, wrapper, or operator instructions; (2) sets an HTTP/HTTPS host whose first label looks like the expected project reference; (3) operator runs bootstrap with the service key; (4) key is sent to the attacker host or redirected endpoint and can be replayed.

**Proposed secure patch:** Require exact host/protocol/port, reject userinfo, and reject redirects.

```js
const expectedHost = `${EXPECTED_PROJECT_REF}.supabase.co`;
const u = new URL(SUPABASE_URL);
if (u.protocol !== 'https:' || u.hostname !== expectedHost || u.port || u.username || u.password) {
  throw new Error('SUPABASE_URL must be the exact approved HTTPS project URL.');
}

const response = await fetch(`${SUPABASE_URL}${path}`, {
  ...options,
  redirect: 'error',
  headers: { ...headers, ...options.headers },
});
```

Use a reviewed explicit allowlist if managed custom domains are required; never use suffix/first-label checks.

### HIGH-06 — Pull-request workflows execute repository code with write permissions and a release-keystore path

- **Severity:** High; trusted-PR/secret availability is conditional.
- **OWASP:** A08:2021 Software and Data Integrity Failures; A05:2021 Security Misconfiguration
- **Status:** Current workflow configuration. Fork PR secret behavior varies by GitHub policy; the finding does not claim every fork receives secrets.
- **Exact evidence:** `.github/workflows/build-apk.yml`, PR trigger/permissions lines 3–19, build commands lines 43–52 and 74–80, keystore path lines 54–72 and 98–102, release lines 142–153; `.github/workflows/deploy.yml`, PR trigger/permissions lines 3–21 and build/test commands lines 40–104.

**Root cause and impact.** PR-controlled checkout contents are run before or alongside workflow-wide `contents: write`, issue/PR write permissions, and in one path Android signing inputs. A trusted/same-repository PR can read inherited credentials, mutate GitHub state, or influence signed/released artifacts.

**Conceptual attack path and prerequisites:** (1) Contributor changes a build script, package lifecycle hook, Gradle file, test, or workflow-controlled command; (2) PR workflow executes it; (3) in a trusted context the code reads token/signing environment or mutates write-capable GitHub state; (4) tampered artifacts or release metadata are published.

**Proposed secure patch:** Separate secret-free PR validation from trusted push signing/publication.

```yaml
permissions:
  contents: read

jobs:
  validate-pr:
    if: github.event_name == 'pull_request'
    permissions: { contents: read }
    # checkout/build/test only; no signing or release secrets

  sign-and-publish:
    if: github.event_name == 'push' && github.ref == 'refs/heads/main'
    permissions: { contents: read }
    # consume a reviewed artifact in a protected environment

  publish-release:
    needs: sign-and-publish
    if: github.event_name == 'push' && github.ref == 'refs/heads/main'
    permissions: { contents: write }
```

Pin actions to reviewed commit SHAs, remove workflow-wide write scopes, and isolate comment/release permissions to the smallest post-validation job.

## Medium

### MEDIUM-01 — Inactive teams can remain in meeting audiences

- **Severity:** Medium; conditional on inactive-team lifecycle state and retained active membership.
- **OWASP:** A01:2021 Broken Access Control
- **Exact evidence:** `backend/supabase/migrations/20261122223000_meetings_attendance.sql`, `public.meeting_audience_members(jsonb)`, lines 62–90; `public.admin_save_meeting(jsonb)`, lines 195–200; `public.member_meetings()`, lines 421–440.

**Root cause/impact.** The teams branch checks `team_memberships.status = 'active'` but omits `teams.is_active`; the leaders branch likewise lacks an active-team join, and save-time slug validation accepts inactive teams. Members of deactivated teams can therefore receive stale meeting metadata or private meeting URLs. This is not anonymous access or a direct table bypass.

**Conceptual attack path:** (1) Member retains an active membership while team `is_active=false`; (2) a meeting targets that team or a leader audience; (3) member calls normal `member_meetings()`; (4) resolver still returns the meeting.

**Proposed secure patch:**

Replace the `WHEN 'teams'` and `WHEN 'leaders'` branches inside `public.meeting_audience_members(JSONB)` with these complete branches:

```sql
WHEN 'teams' THEN EXISTS (
  SELECT 1
  FROM public.team_memberships AS tm
  JOIN public.teams AS t ON t.id = tm.team_id
  WHERE tm.member_id = m.id
    AND tm.status = 'active'
    AND t.is_active IS TRUE
    AND t.slug IN (
      SELECT slug.value
      FROM jsonb_array_elements_text(COALESCE(p_audience -> 'teams', '[]'::JSONB)) AS slug(value)
    )
)
WHEN 'leaders' THEN EXISTS (
  SELECT 1
  FROM public.member_auth_bindings AS b
  JOIN public.team_admin_assignments AS a ON a.user_id = b.auth_user_id
  JOIN public.teams AS t ON t.id = a.team_id
  WHERE b.member_id = m.id
    AND t.is_active IS TRUE
)
```

In the existing `IF v_type = 'teams' AND EXISTS (...)` validation block in `public.admin_save_meeting`, replace the inner team lookup with:

```sql
SELECT 1
FROM jsonb_array_elements_text(v_audience -> 'teams') AS slug(value)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.teams AS t
  WHERE t.slug = slug.value
    AND t.is_active IS TRUE
)
```

These are exact contextual replacements at the cited function locations; they contain no ellipsized SQL.

### MEDIUM-02 — Inactive-team reference links remain visible through member RPC

- **Severity:** Medium; conditional on inactive-team state and retained active membership.
- **OWASP:** A01:2021 Broken Access Control
- **Exact evidence:** `backend/supabase/migrations/20261122234021_reference_links.sql`, `public.member_references()`, lines 182–201; `public.admin_save_reference(jsonb)`, lines 105–110.

**Root cause/impact.** The link query permits `r.team_id` from any active membership but does not require the joined team to be active, while the separate team list does. Existing links can be returned for retired teams, and new references can be saved under inactive teams. This discloses stale team-curated URLs and creates inconsistent response scope.

**Conceptual attack path:** (1) Active membership remains after team deactivation; (2) team reference exists; (3) member calls `member_references()`; (4) the link passes membership status despite inactive team state.

**Proposed secure patch:**

Replace the link-selection `FROM ... WHERE` block inside `public.member_references()` with:

```sql
FROM public.reference_links AS r
LEFT JOIN public.teams AS t ON t.id = r.team_id
WHERE r.team_id IS NULL
   OR (
     t.is_active IS TRUE
     AND EXISTS (
       SELECT 1
       FROM public.team_memberships AS tm
       WHERE tm.team_id = r.team_id
         AND tm.member_id = v_member_id
         AND tm.status = 'active'
     )
   )
```

In the existing `SELECT id INTO v_team_id` inside `public.admin_save_reference()`, replace it with:

```sql
SELECT t.id INTO v_team_id
FROM public.teams AS t
WHERE t.slug = v_team_slug
  AND t.is_active IS TRUE;
```

### MEDIUM-03 — ICPC admin-only contests disclosed by calendar and detail RPCs

- **Severity:** Medium
- **OWASP:** A01:2021 Broken Access Control; CWE-862
- **Exact evidence:** `backend/supabase/migrations/20261124150100_icpc_hub_api.sql`, `public.icpc_contest_detail(BIGINT)`, lines 568–604; `public.icpc_calendar(DATE, DATE)`, lines 699–732; grants lines 973–986. The list function’s intended filter is `icpc_contests()`, lines 494–522.

**Root cause/impact.** `icpc_contests()` filters ordinary members to `visibility='team'`, but detail computes `v_manage` without using it and calendar returns all contests in a date window. A normal authenticated member can learn admin-only contest schedules, metadata, problem material, and scoreboards.

**Conceptual attack path:** (1) Any authenticated ICPC member calls calendar for a likely date; (2) obtains a hidden contest or guesses/sees its ID; (3) calls detail; (4) receives hidden contest and subordinate data.

**Proposed secure patch:**

At the cited point immediately after `v_manage := public.icpc_can_manage(v_user);` in `public.icpc_contest_detail(BIGINT)`, insert:

```sql
IF NOT EXISTS (
  SELECT 1
  FROM public.icpc_contests AS c
  WHERE c.id = p_id
    AND (v_manage OR c.visibility = 'team')
) THEN
  RAISE EXCEPTION 'ICPC_NOT_FOUND';
END IF;
```

In `public.icpc_calendar(DATE, DATE)`, add `v_manage BOOLEAN;` to the existing `DECLARE` block, set it immediately after `PERFORM public.icpc_require_member(v_user);`, and replace the contest predicate with:

```sql
v_manage := public.icpc_can_manage(v_user);

-- Replace only the WHERE clause on the existing
-- FROM public.icpc_contests AS c query with:
WHERE c.starts_at::date BETWEEN p_from AND p_to
  AND (v_manage OR c.visibility = 'team')
```

The `v_manage` declaration and assignment are required; this is an exact insertion/replacement instruction, not a complete replacement of the surrounding function.

### MEDIUM-04 — ICPC pending/private notes readable by every authenticated member

- **Severity:** Medium
- **OWASP:** A01:2021 Broken Access Control; CWE-862
- **Exact evidence:** `backend/supabase/migrations/20261124150100_icpc_hub_api.sql`, `public.icpc_notes(TEXT)`, lines 783–811; `icpc_save_note(JSONB)`, lines 813–853; grants lines 973–986.

**Root cause/impact.** Writes set ordinary member notes to `pending`, but the read RPC applies no status, author, or manager predicate and returns body, links, status, and author identity. Any authenticated member can collect unpublished drafts and private links.

**Conceptual attack path:** (1) Member B calls `icpc_notes(NULL)`; (2) RPC selects all notes; (3) B receives member A’s pending content and links; (4) repeated reads collect new drafts.

**Proposed secure patch:**

Replace the existing `WHERE` clause in the `FROM public.icpc_notes AS n` subquery inside `public.icpc_notes(TEXT)` with this executable clause, using the function's declared `v_user` and `v_query` variables:

```sql
WHERE (
  public.icpc_can_manage(v_user)
  OR n.status = 'published'
  OR n.author_id = v_user
)
AND (
  v_query IS NULL
  OR n.title ILIKE '%' || v_query || '%'
  OR n.content_md ILIKE '%' || v_query || '%'
  OR EXISTS (
    SELECT 1
    FROM unnest(n.tags) AS tag
    WHERE tag ILIKE '%' || v_query || '%'
  )
)
``` 

This preserves tag search while preventing other members from reading pending notes; it is a contextual replacement, not an applied patch.

Preserve tag search and add two-member regression tests: author sees own pending note, other member does not, manager can review.

### MEDIUM-05 — Telegram `/projects` bypasses Web Projects object authorization

- **Severity:** Medium; depends on the intended privacy policy for Web Projects metadata.
- **OWASP:** A01:2021 Broken Access Control / API1 BOLA
- **Exact evidence:** `backend/supabase/functions/telegram-bot/index.ts`, module-level `admin` client lines 16–20; `renderProjects`, lines 356–367; command/callback routing lines 518–520 and 603–615. Comparator: `web_can_access_project` and `web_projects_scoped_read` in `backend/supabase/migrations/20261120223000_web_projects_foundation.sql`, lines 853–873 and 2056–2058.

**Root cause/impact.** `renderProjects()` uses a service-role query with no chat/member/project predicate and returns the newest ten project names/statuses/priorities/dates. A linked Telegram chat is not equivalent to active accepted membership in every project, so the bot discloses metadata that the protected Web Projects path would deny.

**Conceptual attack path:** (1) Link a normal member Telegram chat; (2) issue `/projects` or press a callback; (3) service-role query selects projects globally; (4) bot returns projects outside the member’s project scope.

**Proposed secure patch:** Bind the chat to memberships in a private RPC; do not accept member IDs from Telegram input.

Add this migration after the existing Telegram bot runtime functions. It derives the member from the non-revoked chat link and never accepts a member ID from the caller:

```sql
CREATE OR REPLACE FUNCTION public.telegram_member_projects(
  p_chat_id BIGINT,
  p_limit INTEGER DEFAULT 10
)
RETURNS TABLE (
  name TEXT,
  status TEXT,
  priority TEXT,
  expected_delivery_date DATE
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.name, p.status, p.priority, p.expected_delivery_date
  FROM public.telegram_links AS l
  JOIN public.web_project_members AS m
    ON m.member_id = l.member_id
   AND m.status = 'active'
   AND m.accepted_agreement_version IS NOT NULL
   AND m.agreement_accepted_at IS NOT NULL
  JOIN public.web_projects AS p
    ON p.id = m.project_id
   AND m.accepted_agreement_version = p.current_agreement_version
  WHERE l.chat_id = p_chat_id
    AND l.revoked_at IS NULL
    AND l.member_id IS NOT NULL
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 10);
$$;

REVOKE ALL ON FUNCTION public.telegram_member_projects(BIGINT, INTEGER)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.telegram_member_projects(BIGINT, INTEGER)
  TO service_role;
```

In `backend/supabase/functions/telegram-bot/index.ts`, replace `renderProjects()` and its two callers with these exact identifiers; define the formatter locally so no undefined helper is introduced:

```ts
async function renderProjects(ctx: Context, chatId: number) {
  if (!ctx.member_id) return 'الحساب ده مش مربوط بعضو.';
  const { data, error } = await admin.rpc('telegram_member_projects', {
    p_chat_id: chatId,
    p_limit: 10,
  });
  if (error) return 'مش قادر أجيب مشاريعك دلوقتي.';
  const rows = (data ?? []) as Json[];
  if (!rows.length) return 'مفيش مشاريع ويب.';
  return ['<b>مشاريع الويب</b>', ...rows.map((row) =>
    `\n<b>${esc(row.name)}</b>\nالحالة: ${esc(row.status ?? '—')} · الأولوية: ${esc(row.priority ?? '—')}` +
    (row.expected_delivery_date ? `\nالتسليم: ${esc(row.expected_delivery_date)}` : '')
  )].join('\n');
}

// In handleCommand:
case '/projects':
  await send(config, chatId, await renderProjects(ctx, chatId), backKeyboard);
  return;

// In handleCallback's `simple` map:
projects: () => renderProjects(ctx, chatId),
```

The RPC is service-role-only and bounded to the actual linked `chat_id`; the caller passes the webhook-derived `chatId`, while project membership and agreement binding are enforced in SQL.

### MEDIUM-06 — WhatsApp bridge accepts an unbounded bulk-send list

- **Severity:** Medium
- **OWASP:** A04:2021 Insecure Design / A05:2021 Security Misconfiguration
- **Exact evidence:** `backend/whatsapp-bridge/src/server.ts`, `handle` `/v1/send-task`, lines 41–64, `/v1/send-announcement`, lines 65–87; `readBody`, lines 15–22; frontend-only cap in `frontend/src/features/whatsapp/api.ts`, lines 97–104.

**Root cause/impact.** The server checks only that `memberIds` is an array, then performs one lookup/send per item. A body-size limit is not a recipient/work budget, and duplicates are allowed. A bearer holder with WhatsApp permission can cause excessive database/provider work, duplicate sends, quota use, and service exhaustion.

**Conceptual attack path:** (1) Obtain a valid privileged bearer; (2) submit a large array of distinct IDs; (3) bridge performs hundreds/thousands of sequential lookups and sends; (4) repeat for resource or provider exhaustion.

**Proposed secure patch:**

Insert this helper above `handle()` in `backend/whatsapp-bridge/src/server.ts`, then use the returned `memberIds` in both existing route blocks:

```ts
function parseRecipientIds(value: unknown, max = 50): number[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > max) return null;
  const ids = value.filter((value): value is number =>
    Number.isInteger(value) && value > 0 && value <= 2_147_483_647
  );
  if (ids.length !== value.length || new Set(ids).size !== ids.length) return null;
  return ids;
}
```

Replace the validation and loop in `/v1/send-task` with:

```ts
const body = await readBody(req);
const memberIds = parseRecipientIds(body.memberIds);
if (!Number.isInteger(body.taskId) || !memberIds || body.consentConfirmed !== true) {
  return send(res, 400, { error: 'اختر مهمة وأعضاء صالحين وأكّد موافقتهم على واتساب.' }, origin);
}

const results: string[] = [];
let sentCount = 0;
let lastResult: unknown = {};
for (const memberIdNum of memberIds) {
  try {
    const baseUrl = origin || 'http://localhost:5173';
    const message = await resolveTaskMessage(admin, Number(body.taskId), memberIdNum, baseUrl);
    const result = await sendText(message.phone, message.text);
    sentCount += 1;
    lastResult = { ...result, memberName: message.memberName, taskTitle: message.taskTitle };
  } catch (err) {
    results.push(`عضو #${memberIdNum}: ${(err as Error).message}`);
  }
}
```

Replace the analogous validation and loop in `/v1/send-announcement` with the same structure, using `Number(body.announcementId)`, `resolveAnnouncementMessage(admin, Number(body.announcementId), memberIdNum, baseUrl)`, and the existing `announcementTitle` result field. Keep the existing response objects. Add per-caller rate limiting/queueing and provider timeouts separately; these snippets are integrated contextual replacements, not applied or tested.

### MEDIUM-07 — Non-production `NODE_ENV` permits arbitrary credentialed CORS origins

- **Severity:** Medium when exposed beyond a trusted local process; otherwise conditional.
- **OWASP:** A05:2021 Security Misconfiguration
- **Exact evidence:** `backend/whatsapp-service/src/config.ts`, lines 20–25 and 39–44; `backend/whatsapp-service/src/index.ts`, CORS callback lines 13–25.

**Root cause/impact.** `isDev` is true for every value other than exactly `production`; CORS then accepts every origin with `credentials: true`. This does not manufacture a bearer token, but it amplifies another browser/token exposure and allows hostile origins to read responses when credentials are present.

**Conceptual attack path:** (1) Staging/preview/misspelled environment is reachable; (2) arbitrary origin is accepted; (3) a bearer or browser-context credential is available; (4) hostile origin calls protected routes and reads responses.

**Proposed secure patch:**

```ts
const allowLocalCors = config.nodeEnv === 'development' &&
  process.env.ALLOW_LOCAL_CORS === 'true';
app.use(cors({ origin: (origin, cb) => {
  if (!origin) return cb(null, true);
  if (config.corsOrigins.includes(origin.toLowerCase())) return cb(null, true);
  if (allowLocalCors && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return cb(null, true);
  return cb(new Error('CORS origin not allowed'));
}, credentials: true }));
```

### MEDIUM-08 — Missing `SUPABASE_URL` silently selects a hard-coded remote project

- **Severity:** Medium if deployed with a key but no explicit URL; otherwise conditional.
- **OWASP:** A05:2021 Security Misconfiguration / A08:2021 Software and Data Integrity Failures
- **Exact evidence:** `backend/whatsapp-service/src/config.ts`, lines 28–38; `src/middleware/auth.ts`, lines 55–70; `src/routes/diagnostics.ts`, lines 35–53 and 62–68.

**Root cause/impact.** The service falls back from `SUPABASE_URL` to a frontend variable and then an embedded remote URL. An operator can unintentionally pair a frontend anon key or token with the wrong project, causing authentication, diagnostics, or administrative operations to target an unintended backend. No cross-project compromise was proven.

**Conceptual attack path:** (1) Deploy without `SUPABASE_URL`; (2) a `VITE_*` key or no key remains; (3) service selects embedded remote project; (4) requests fail, leak operational metadata, or—if credentials align—mutate the wrong backend.

**Proposed secure patch:**

```ts
// Define this before the exported config object; it must not read `config` during initialization.
function requiredSupabaseUrl(nodeEnv: string): string {
  const raw = process.env.SUPABASE_URL?.trim();
  if (!raw) throw new Error('SUPABASE_URL is required.');
  const parsed = new URL(raw);
  if (nodeEnv === 'production' && parsed.protocol !== 'https:') {
    throw new Error('HTTPS required for SUPABASE_URL in production.');
  }
  if (parsed.username || parsed.password || parsed.port) {
    throw new Error('SUPABASE_URL must not contain credentials or a port.');
  }
  return parsed.origin;
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
// In the existing config initializer, replace the fallback chain with this field.
supabaseUrl: requiredSupabaseUrl(nodeEnv),
nodeEnv,
isDev: nodeEnv === 'development',
isTest: nodeEnv === 'test',
// Never fall back to VITE_SUPABASE_URL or an embedded project in backend service config.
```

The `supabaseUrl`/`nodeEnv` lines are exact field replacements inside the existing object; the helper is defined before that object, avoiding a temporal-dead-zone read of `config`.

### MEDIUM-09 — Bulk seed helper can mutate every visible member in an arbitrary Supabase target

- **Severity:** Medium; operator/configuration-dependent.
- **OWASP:** A05:2021 Security Misconfiguration
- **Exact evidence:** `frontend/scripts/seed.mjs`, environment/client setup lines 6–22; `seed`, lines 63–132, especially 65–98 and 101–129.

**Root cause/impact.** The helper trusts `.env.local` for its target and selects/updates every visible member, inserting rows when the count is low. Running it against a shared or production-configured target can corrupt member data and expose broad records to the operator/process.

**Conceptual attack path:** (1) Operator has an unsafe `.env.local`; (2) runs the seed helper; (3) helper reads all visible members and rewrites profile fields or inserts fixtures; (4) shared/production data is contaminated.

**Proposed secure patch:**

```js
function requireDisposableLocalTarget(raw) {
  const u = new URL(raw);
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || u.port !== '54321') {
    throw new Error('Refusing non-disposable Supabase target.');
  }
  if (process.env.PHANTOMS_SEED_ALLOW_LOCAL !== '1') throw new Error('Explicit local opt-in required.');
}
requireDisposableLocalTarget(env.VITE_SUPABASE_URL);
```

Use fixture markers and exact upsert/cleanup rather than `select('*')` plus all-row updates.

### MEDIUM-10 — Loopback fixture bridge lacks authentication for privileged Auth actions

- **Severity:** Medium for same-host/local operator surface; not a production-app finding.
- **OWASP:** A01:2021 Broken Access Control / CWE-306
- **Exact evidence:** `frontend/scripts/run-disposable-auth-e2e.mjs`, `startFixtureBridge`, lines 756–810; `/admin/invite` and `/admin/recovery`, lines 775–795; listener lines 802–808; consumer `frontend/e2e/auth-local.spec.ts`, lines 286–295.

**Root cause/impact.** The bridge binds loopback but has no nonce, capability path, or Authorization check. Any local process that discovers the ephemeral port while the runner is active can trigger privileged fixture invite/recovery operations and receive action-link URLs, interfering with concurrent tests or disclosing local tokens.

**Conceptual attack path:** (1) Malicious same-host process discovers the ephemeral port; (2) sends unauthenticated GET to invite/recovery; (3) bridge performs the action against disposable Auth and returns the redirect URL; (4) process follows/interferes with the fixture.

**Proposed secure patch:**

```js
const bridgeToken = randomBytes(32).toString('base64url');
const prefix = `/__fixture_bridge/${bridgeToken}`;
const server = createServer((req, res) => {
  const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  if (!pathname.startsWith(`${prefix}/`)) return res.writeHead(404).end();
  // route only the exact fixture handlers after capability validation
});
```

Prefer one-time route nonces, keep exact disposable-target checks, and avoid returning raw action-link material to an untrusted local caller.

### MEDIUM-11 — CI/deployment/Android tooling uses mutable tags or runtime downloads without end-to-end pinning

- **Severity:** Medium; supply-chain compromise prerequisite.
- **OWASP:** A08:2021 Software and Data Integrity Failures
- **Exact evidence:** `.github/workflows/deploy.yml`, `npx vercel` lines 278–279 and credential environment lines 294–297; `verify-deployment-credentials.yml`, lines 21–28 and 64–65; floating action tags in deploy/database workflows; `frontend/android/gradle/wrapper/gradle-wrapper.properties`, lines 1–7 without `distributionSha256Sum`.

**Root cause/impact.** Privileged workflows resolve Vercel through runtime `npx` outside the frontend lockfile, trust floating GitHub Action tags, and download Gradle without a repository-enforced checksum. A compromised registry/action/distribution can read deployment/signing credentials or tamper with artifacts.

**Conceptual attack path:** (1) Upstream tag/package/mirror is compromised; (2) workflow resolves the altered tool; (3) tool executes with Vercel, signing, or repository credentials; (4) it exfiltrates or modifies deployment/APK output.

**Proposed secure patch:** Pin actions to reviewed SHAs; add reviewed Vercel CLI to the lockfile and invoke `frontend/node_modules/.bin/vercel`; add the official Gradle checksum.

```yaml
- name: Deploy to Vercel
  run: |
    set -euo pipefail
    test -x frontend/node_modules/.bin/vercel
    frontend/node_modules/.bin/vercel deploy --prod --yes
```

```properties
distributionSha256Sum=<official-reviewed-Gradle-8.14.3-all-zip-sha256>
```

Do not fabricate the checksum or claim remediation until the lockfile/action references are reviewed.

### MEDIUM-12 — Android FileProvider exposes the entire external-storage root

- **Severity:** Medium; conditional on a plugin/native path granting a URI to another app.
- **OWASP:** A01:2021 Broken Access Control; CWE-276/CWE-922-style file-scope exposure
- **Exact evidence:** `frontend/android/app/src/main/AndroidManifest.xml`, lines 27–34; `frontend/android/app/src/main/res/xml/file_paths.xml`, lines 1–4; `MainActivity.java`, lines 1–6 has no direct call site.

**Root cause/impact.** `<external-path path="." />` permits URI generation for the entire external-storage tree. The provider is non-exported, so a share/plugin call site is required; none was present in the assigned Java file. If a future or unassigned plugin grants such a URI, unrelated device files may be disclosed.

**Conceptual attack path:** (1) Feature/plugin calls `getUriForFile` for an external path; (2) sends URI with read permission; (3) recipient reads files under the broad configured root.

**Proposed secure patch:**

```xml
<paths xmlns:android="http://schemas.android.com/apk/res/android">
  <cache-path name="shared_cache" path="shared/" />
  <external-files-path name="shared_files" path="shared/" />
</paths>
```

Remove the provider if unused; write only intentional exports into app-owned directories.

### MEDIUM-13 — Security runbook instructs plaintext Groq secret entry and retrieval

- **Severity:** Medium; privileged-operator dependent.
- **OWASP:** A05:2021 Security Misconfiguration
- **Exact evidence:** `backend/RUNBOOK_SECURITY_HARDENING.md`, Groq rotation section lines 25–40; `backend/supabase/migrations/20261114163457_security_hardening.sql`, `get_groq_key_from_vault`, lines 93–112; `backend/supabase/functions/phantoms-ai/index.ts`, lines 73–80.

**Root cause/impact.** The runbook tells operators to paste a secret into SQL and call a getter that returns plaintext. Although current grants restrict the getter to `service_role`, SQL history, browser clipboard/history, screen recording, logs, or support tooling may retain the key, enabling provider abuse and quota/cost exposure.

**Conceptual attack path:** (1) Privileged operator follows the runbook; (2) plaintext is entered and printed; (3) a retained editor/history/log artifact is accessed later; (4) key is used until rotation.

**Proposed secure patch:**

Replace the Groq rotation block at `backend/RUNBOOK_SECURITY_HARDENING.md` lines 25–40 with this non-exporting procedure; do not call the plaintext getter from the runbook:

```text
1. Rotate the provider key in the approved secret manager or Supabase Vault UI.
2. Store it under the existing secret name `groq_api_key`; do not paste it into
   repository files, shell history, SQL text, screenshots, or chat.
3. Deploy `phantoms-ai` with the service-role secret access already required by
   the function. Verify only the function's authenticated success/failure state.
4. Revoke the old provider key after the new deployment is confirmed.
```

Remove the runbook's `SELECT public.set_groq_key('...')` and `SELECT public.get_groq_key_from_vault()` examples. Do not add a SQL presence check that invokes `get_groq_key_from_vault()`: even if its result is discarded, that function still exports plaintext to the SQL execution context. If the architecture cannot remove the getter immediately, retain its `service_role` grant only as a transitional control and track removal as a separate migration; this report does not claim that the source was changed.

### MEDIUM-14 — Production ExcelJS chain locks vulnerable `uuid@8.3.2`

- **Severity:** Medium as a dependency risk; exploitability conditional and not demonstrated.
- **OWASP:** A06:2021 Vulnerable and Outdated Components
- **Exact evidence:** `frontend/package.json`, runtime `exceljs`; `frontend/package-lock.json`, `exceljs@4.4.0` lines 5572–5590 and `uuid@8.3.2` lines 9420–9428; `frontend/src/features/members/memberExcel.ts`, `parseMemberWorkbook`, lines 31–40 and export lines 121–173; advisory output `/home/ubuntu/audit-work/module-13-npm-audit-frontend.json`.

**Root cause/impact.** The production graph contains `uuid@8.3.2`, below the advisory fix for caller-provided buffer bounds in UUID v3/v5/v6. ExcelJS parsing/export is reachable, but repository code does not directly show those vulnerable UUID APIs with attacker-controlled buffers. Potential impact is malformed/truncated identifiers and downstream integrity/logic errors, not asserted RCE or browser compromise.

**Conceptual attack path:** (1) User reaches an XLSX path; (2) a reachable ExcelJS/UUID operation uses the vulnerable API with an undersized/out-of-range buffer; (3) malformed identifier is accepted downstream; (4) integrity/authorization logic may be affected.

**Proposed secure patch:** Prefer a maintained ExcelJS release. If compatibility review requires a temporary scoped override, target the actual vulnerable nested path shown by the audit (`exceljs` → `uuid`) and use the audited fixed UUID version:

```json
{
  "overrides": {
    "exceljs": {
      "uuid": "11.1.1"
    }
  }
}
```

Regenerate and inspect the lockfile; retain the existing XLSX archive/decompression guards.

### MEDIUM-15 — Repository-public member personal data exposure in the WhatsApp import SQL artifact

- **Severity:** Medium; repository-public sensitive-data exposure, not an application endpoint finding.
- **OWASP:** A02:2021 Cryptographic Failures — sensitive-data exposure/handling.
- **Status:** The supplied evidence records that an anonymous clone succeeded. Data authenticity cannot be independently verified from static review; the artifact contents may be real, synthetic, stale, or mixed. No names, phone numbers, passwords, or other values are printed here.
- **Exact evidence:** `backend/whatsapp-bridge/import.sql`, lines 2–40; generator `backend/whatsapp-bridge/import-members.ts`, lines 49–79.

**Root cause and impact.** The tracked SQL artifact contains member names, phone numbers, residences, work/device information, and free-form profile/notes content. Because it is present in public source, a repository viewer, anonymous clone, fork, backup, artifact consumer, or filesystem reader can obtain the richer records without application authorization. This is substantive sensitive-data exposure even though no app endpoint is involved.

**Conceptual attack path:** (1) Anonymous or repository consumer obtains the public artifact; (2) reads the tracked member data without application authorization; (3) data supports profiling, contact, or social engineering.

**Proposed secure patch:**

```ts
import path from 'node:path';

const inputPath = process.env.MEMBER_IMPORT_INPUT;
const outputPath = process.env.MEMBER_IMPORT_OUTPUT;
if (!inputPath || !outputPath) {
  throw new Error('Set import input/output outside the repository.');
}
const repositoryRoot = path.resolve(process.cwd());
const input = path.resolve(inputPath);
const output = path.resolve(outputPath);
if (input.startsWith(repositoryRoot + path.sep) || output.startsWith(repositoryRoot + path.sep)) {
  throw new Error('Refusing member import paths inside the repository.');
}
// Write only synthetic fixtures to external paths; never emit real member rows under the source tree.
```

This is a contextual insertion for `backend/whatsapp-bridge/import-members.ts`; integrate the guard before reading/writing and use the actual import/output variables. Remove the tracked real-looking artifact, rotate/revoke distributed copies under the organization’s data-retention process, and add repository/CI checks for PII artifacts. The caveat above applies: static review cannot establish whether the artifact values are authentic.


## Low

### LOW-01 — Member notification history persists in predictable localStorage after logout

- **Severity:** Low
- **OWASP:** A04:2021 Insecure Design — client-side sensitive-data retention
- **Exact evidence:** `frontend/src/lib/notifications.ts`, `storageKeyForMember` lines 41–43, load/save lines 45–63, `hydrateForMember` lines 401–403, push path lines 405–460, clear methods lines 470–485; `frontend/src/store/auth.ts`, `setMember` lines 175–187 and `logoutMember` lines 189–193.

**Root cause/impact.** Up to 60 notification objects containing titles, bodies, sender metadata, and timestamps are stored under `phantoms_notifications_v2_<memberId>`, but logout clears member projection/device token and not this cache. A shared browser-profile user, extension, or same-origin script can read retained history. This does not expose the Supabase bearer token or bypass RLS.

**Conceptual attack path:** (1) A member receives private notifications; (2) signs out; (3) later user accesses same origin/profile and enumerates localStorage; (4) cached content is disclosed.

**Proposed secure patch:**

```ts
export function clearPersistedNotificationsForMember(memberId: number) {
  try { localStorage.removeItem(storageKeyForMember(memberId)); } catch { /* logout continues */ }
}
// In logoutMember, call this before clearing currentMember.
```

### LOW-02 — Service worker accepts an arbitrary push URL and may open an external origin

- **Severity:** Low; conditional on a crafted push being deliverable.
- **OWASP:** A04:2021 Insecure Design
- **Exact evidence:** `frontend/src/sw.ts`, payload/parser lines 12–49 and click handler lines 75–91; `frontend/src/lib/api/push-dispatch.ts`, URL parameter/forwarding lines 5–26.

**Root cause/impact.** `new URL(rawUrl, self.location.origin)` preserves absolute external URLs, and `openWindow` may open them when no controlled window exists. A party able to deliver a crafted push can use the trusted notification surface for phishing/navigation. The reviewed frontend does not establish unauthorized push delivery.

**Conceptual attack path:** (1) Active subscription; (2) crafted push contains attacker URL; (3) notification displays; (4) click with no app window opens external origin.

**Proposed secure patch:**

```ts
function safeNotificationUrl(raw: unknown): string {
  const fallback = new URL('/portal', self.location.origin);
  if (typeof raw !== 'string' || !raw.trim()) return fallback.href;
  try {
    const u = new URL(raw, self.location.origin);
    if (u.origin !== self.location.origin || !u.pathname.startsWith('/portal')) return fallback.href;
    return u.href;
  } catch { return fallback.href; }
}
const targetUrl = safeNotificationUrl(payload.url);
// notificationclick: const urlToOpen = safeNotificationUrl(data?.url);
```

### LOW-03 — `icpc_activity` accepts arbitrary member UUIDs outside the scoped overview

- **Severity:** Low
- **OWASP:** A01:2021 Broken Access Control; CWE-639
- **Exact evidence:** `backend/supabase/migrations/20261124150100_icpc_hub_api.sql`, `public.icpc_activity(UUID, DATE, DATE)`, lines 86–112; properly scoped `icpc_overview(INT, UUID)`, lines 132–153; directory mapping lines 69–83; grants lines 973–986.

**Root cause/impact.** Directly granted `icpc_activity` applies arbitrary `p_user` to assignment/participant predicates without requiring self or manager authorization. A member can obtain another UUID from directory output and read aggregate daily solved/contest counts. Severity is limited because raw content is not returned.

**Conceptual attack path:** (1) Authenticated member obtains another UUID; (2) calls `icpc_activity(other_uuid, ...)`; (3) receives the other member’s activity pattern.

**Proposed secure patch:**

```sql
PERFORM public.icpc_require_member(auth.uid());
IF p_user IS NOT NULL AND p_user <> auth.uid()
   AND NOT public.icpc_can_manage(auth.uid()) THEN
  RAISE EXCEPTION 'ICPC_FORBIDDEN';
END IF;
-- Replace p_user with a validated local scope variable in all predicates.
```

Alternatively revoke direct authenticated execution and expose only the already-scoped overview wrapper.

### LOW-04 — Permanent `full_owner` grants are rejected by owner-erasure Edge gate

- **Severity:** Low; fail-closed availability defect.
- **OWASP:** A01:2021 Broken Access Control (authorization inconsistency)
- **Exact evidence:** `backend/supabase/functions/owner-member-erasure/index.ts`, `ownerContext`, lines 296–316 and request gate lines 740–743; `backend/supabase/migrations/20261124233000_admin_owner_parity.sql`, lines 15–41; `20261126120000_team_managers_admin_access.sql`, lines 150–162.

**Root cause/impact.** Final SQL represents a permanent capability as `owner_authority=true` and `owner_authority_until=null`, but the Edge gate accepts only `is_owner` or a string expiry. A legitimate permanent delegate is denied the erasure route. This does not grant access to an attacker.

**Conceptual attack path:** (1) Owner grants permanent `full_owner`; (2) delegate calls the erasure Edge route; (3) projection has boolean authority but null expiry; (4) Edge returns 403 before authorized RPC.

**Proposed secure patch:**

```ts
const isOwner = isRecord(access) && access.is_owner === true;
const isPermanentGrant = isRecord(access) && access.owner_authority_permanent === true;
const expiryMs = isRecord(access) && typeof access.owner_authority_until === 'string'
  ? Date.parse(access.owner_authority_until)
  : Number.NaN;
const hasUnexpiredGrant = Number.isFinite(expiryMs) && expiryMs > now();
const hasOwnerAuthority = isOwner || (
  isRecord(access)
  && access.owner_authority === true
  && (isPermanentGrant || hasUnexpiredGrant)
);
if (!hasOwnerAuthority) return { status: 'not_owner' };
```

This uses the actual `get_admin_access()` projection fields (`owner_authority`, `owner_authority_until`, and `owner_authority_permanent`) and fails closed for a missing, malformed, or expired temporary grant. Retain the database RPC’s independent `is_owner()` check and add permanent-grant regression coverage.

### LOW-05 — Responsive capture helper permits arbitrary browser origins

- **Severity:** Low; operator/CI target-selection risk.
- **OWASP:** A05:2021 Security Misconfiguration
- **Exact evidence:** `frontend/scripts/capture-responsive.mjs`, origin selection lines 5–6; browser navigation/actions lines 23–83.

**Root cause/impact.** `PHANTOMS_URL` is accepted without parsing or loopback enforcement while the helper installs a fake member session and performs scripted UI actions. An operator can accidentally browse/capture a production/shared host and future unmocked actions could mutate it.

**Conceptual attack path:** (1) Operator/CI sets `PHANTOMS_URL` to a remote host; (2) helper navigates and clicks; (3) unmocked requests/assets reach that host; (4) screenshots or side effects occur.

**Proposed secure patch:**

```js
function requireLoopbackOrigin(raw) {
  const u = new URL(raw);
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !['4173', '4175'].includes(u.port)) {
    throw new Error('Capture accepts only the disposable loopback preview.');
  }
  return u.origin;
}
const origin = requireLoopbackOrigin(process.env.PHANTOMS_URL ?? 'http://127.0.0.1:4173');
```

### LOW-06 — VAPID generator prints a private-key prefix

- **Severity:** Low; requires terminal/CI log access and exposes only a fragment.
- **OWASP:** A09:2021 Security Logging and Monitoring Failures; CWE-532
- **Exact evidence:** `frontend/scripts/phantoms-generate-vapid.mjs`, generation flow lines 29–62 and private-key display lines 76–81; `.env.local` write lines 94–110.

**Root cause/impact.** The script prints the first ten private-key characters to stdout. A fragment alone does not reconstruct the key, but it violates no-secret-output expectations and can aid correlation if logs/artifacts are combined.

**Conceptual attack path:** (1) Operator runs generator in captured environment; (2) logs retain prefix; (3) log reader correlates partial secret with other artifacts.

**Proposed secure patch:**

```js
console.log(`Public Key: ${publicKey}\nPrivate Key: [hidden; saved locally]`);
```

Keep secret files mode-restricted and never interpolate private material into CI output.

### LOW-07 — Security runbook contains stale migration and CORS instructions

- **Severity:** Low; deployment-dependent CORS consequence.
- **OWASP:** A05:2021 Security Misconfiguration
- **Exact evidence:** `backend/RUNBOOK_SECURITY_HARDENING.md`, lines 8–23 and 42–58; canonical migration `backend/supabase/migrations/20261114163457_security_hardening.sql`; current `backend/supabase/functions/phantoms-ai/index.ts`, lines 4–19 and 33–37.

**Root cause/impact.** The runbook names a missing legacy migration and says an unset origin variable accepts every origin, contradicting current local Edge code that uses an explicit allowlist and rejects unlisted non-empty origins. Operators may apply the wrong SQL or diagnose/deploy an older wildcard-CORS behavior. No current local CORS bypass is claimed.

**Conceptual attack path:** (1) Operator follows stale procedure; (2) cannot find canonical migration or assumes wildcard CORS; (3) applies wrong artifact or deploys separately configured older code; (4) security remediation can fail or browser access can broaden.

**Proposed secure patch:**

```text
Use backend/supabase/migrations/20261114163457_security_hardening.sql.
Set PHANTOMS_ALLOWED_ORIGINS only to approved origins. Unset does not mean
wildcard access; verify the deployed function source and configuration before release.
```

### LOW-08 — Tracked member screenshot exposes full names and status labels

- **Severity:** Low; current repository privacy exposure.
- **OWASP:** A05:2021 Security Misconfiguration / sensitive data in evidence artifacts
- **Exact evidence:** binary `audit/members/after/390.png` (390×2077; line range not applicable); `audit/shot-interact.mjs`, lines 19–49, including hard-coded member name used for capture/assertion.

**Root cause/impact.** A tracked screenshot contains multiple full member names plus coarse status/device labels. The repository artifact can be read by viewers, forks, CI artifact consumers, or backups without application authentication. The inspected image did not show password, token, key, phone, or email.

**Conceptual attack path:** (1) Repository viewer obtains the tracked image; (2) reads names/status pixels; (3) uses them for profiling or social engineering.

**Proposed secure patch:**

```js
if (process.env.PHANTOMS_AUDIT_SYNTHETIC_FIXTURE !== '1') {
  throw new Error('Refusing member screenshots without synthetic fixture data.');
}
const expectedName = 'MEMBER_001';
await page.getByRole('dialog').getByText(expectedName).count();
```

Replace tracked images and related assertions with synthetic/redacted values; `.gitignore` alone does not remove existing history. This remains distinct from MEDIUM-15: the screenshot evidence contains names/status labels only, while the SQL artifact contains the richer contact, residence, and profile-note fields described below.

### LOW-09 — Build-time PWA chain contains vulnerable `glob` and `minimatch`

- **Severity:** Low; build-worker/developer exposure only in reviewed reachability.
- **OWASP:** A06:2021 Vulnerable and Outdated Components
- **Exact evidence:** `frontend/package.json`, `vite-plugin-pwa` devDependency; `frontend/package-lock.json`, `vite-plugin-pwa@1.3.0`, `workbox-build@7.4.1`, `glob@11.1.0`, `minimatch@10.2.6`; `frontend/vite.config.ts`, lines 3–6 and 42–58; audit JSON `/home/ubuntu/audit-work/module-13-npm-audit-frontend.json`.

**Root cause/impact.** The build graph retains advisory ranges: glob’s cancellation bypass and minimatch’s globparts amplification. The reviewed runtime service worker does not import these packages; the exposure requires build-time attacker influence over patterns/tree or build-worker inputs. Potential impact is CI/local resource exhaustion, not a production endpoint compromise.

**Conceptual attack path:** (1) Attacker influences build inputs/patterns or build worker; (2) Workbox globbing runs; (3) crafted cancellation/pattern causes excessive traversal/CPU/memory; (4) build worker slows or fails.

**Proposed secure patch:** Prefer an updated PWA/Workbox release. If compatibility review requires temporary overrides, target the audited nested chain (`vite-plugin-pwa` → `workbox-build` → `glob` → `minimatch`) and use the audited fixed versions:

```json
{
  "overrides": {
    "vite-plugin-pwa": {
      "workbox-build": {
        "glob": {
          ".": "14.0.2",
          "minimatch": "11.0.1"
        }
      }
    }
  }
}
```

Validate compatibility and confirm the resulting lockfile has no affected nodes.

### LOW-10 — Bridge dev toolchain locks `esbuild@0.27.7` with a Windows dev-server advisory

- **Severity:** Low; Windows development-server mode is not shown in the bridge source.
- **OWASP:** A06:2021 Vulnerable and Outdated Components
- **Exact evidence:** `backend/whatsapp-bridge/package-lock.json`, `esbuild@0.27.7` lines 1436–1447 and `tsx` lines 1956–1970; `package.json`, dev/build/start scripts lines 8–12; audit JSON `/home/ubuntu/audit-work/module-13-npm-audit-bridge.json`.

**Root cause/impact.** Dev-only `tsx` resolves an affected esbuild range. The advisory concerns Windows esbuild development-server path traversal; no `serve` API or production use was shown. Impact is conditional local file disclosure during development, not a production bridge finding.

**Conceptual attack path:** (1) Developer runs bridge dev script on Windows; (2) a vulnerable dev server is configured; (3) attacker reaches it and sends traversal request; (4) file outside servedir may be read.

**Proposed secure patch:** Upgrade `tsx` to a release resolving `esbuild>=0.28.1`, or use a scoped compatibility-tested override and verify the lockfile.

```json
{
  "overrides": {
    "tsx": {
      "esbuild": "0.28.1"
    }
  }
}
```

## 3. Prioritized Architecture & Hardening Checklist

### P0 — before production or privileged operation

- [ ] Replace the fixed member reset credential (HIGH-01); add server-side randomness, expiry, forced rotation, session invalidation policy, audit events without passwords, and negative tests.
- [ ] Split PR validation from release/signing (HIGH-06); set default `contents: read`, remove workflow-wide write scopes, keep secrets out of PR jobs, protect signing environments, and pin actions.
- [ ] Exact-allowlist bootstrap URL and reject redirects (HIGH-05); never send a service key until endpoint validation passes.
- [ ] Decide and enforce the WhatsApp bridge deployment contract (HIGH-02): loopback-only plaintext or HTTPS/TLS termination with network ACLs; fail closed when the contract is violated.
- [ ] Reject bypass outside loopback development/test (HIGH-03); ensure staging/preview production-like environments cannot inherit mock credentials.
- [ ] Add active-team predicates to meeting/reference reads and write validation (MEDIUM-01/02).
- [ ] Apply ICPC visibility/status/author/scope predicates consistently across list, calendar, detail, notes, and activity RPCs (MEDIUM-03/04, LOW-03); revoke direct helper execution where a wrapper is sufficient.
- [ ] Replace Telegram global service-role project query with a chat-bound RPC (MEDIUM-05).

### P1 — high-value hardening

- [ ] Enforce bridge batch count/deduplication/rate/time budgets server-side (MEDIUM-06).
- [ ] Enforce CORS allowlists in all environments and make `SUPABASE_URL` mandatory (MEDIUM-07/08).
- [ ] Guard seed/capture/fixture tooling against remote targets and add per-run capability tokens (MEDIUM-09/10, LOW-05).
- [ ] Update Android FileProvider to app-owned subdirectories or remove it; inventory all plugin/native URI-sharing call sites (MEDIUM-12).
- [ ] Replace plaintext-secret runbook steps and update canonical migration/CORS instructions (MEDIUM-13, LOW-07).
- [ ] Remove/redact tracked screenshots and plaintext import SQL; require synthetic fixtures and external import paths (LOW-08, MEDIUM-15).
- [ ] Upgrade dependency chains and add a recurring lockfile/advisory review (MEDIUM-14, LOW-09/10). Preserve XLSX decompression guards while verifying compatibility.
- [ ] Stop runtime `npx` downloads for privileged deployment commands, pin GitHub Actions by SHA, and add Gradle checksum verification (MEDIUM-11).

### P2 — client and operational privacy

- [ ] Purge notification localStorage on logout/account switch and document that browser caches are not authorization boundaries (LOW-01).
- [ ] Restrict service-worker push targets to same-origin allowlisted portal paths; validate at sender and worker (LOW-02).
- [ ] Use the final boolean capability projection in owner-erasure Edge authorization (LOW-04).
- [ ] Remove all secret prefixes from VAPID output and audit logs for secret fragments (LOW-06).
- [ ] Add explicit regression tests for every counted database/Edge finding, especially negative cross-member, inactive-team, hidden-contest, pending-note, direct-helper, Telegram project, and permanent-capability cases.

### Architecture and assurance gates

- [ ] Treat client route guards, sidebar visibility, CORS, and frontend list limits as defense-in-depth only; authoritative authorization must be in RLS, RPC, Edge, or service middleware.
- [ ] Maintain a single canonical migration ledger and verify deployment order, applied hashes, and catalog grants in an approved environment. Reconcile drift before relying on historical supersession conclusions.
- [ ] Define lifecycle semantics for `teams.is_active`: deactivation should immediately revoke team-scoped audience/reference visibility unless an explicit retention policy says otherwise.
- [ ] Define data classifications and retention for browser caches, screenshots, import files, test artifacts, logs, CI artifacts, backups, and provider payloads.
- [ ] Establish CI policy-as-code for least-privilege permissions, secret-bearing job isolation, action SHA pinning, dependency advisories, PII scanning, and forbidden remote targets in local-only helpers.
- [ ] Add network-level controls for bridge/service/Edge integrations: TLS, origin allowlists, outbound timeouts, provider quotas, per-caller rate limits, and observability that redacts credentials and action links.
- [ ] Perform a separate approved runtime assessment after fixes: apply the final migration chain in a disposable environment, run database/Edge/service regression suites, inspect effective grants/RLS, exercise account switching, test provider/webhook flows, and verify production configuration without copying secrets into audit artifacts.

## 4. Module Scope, Coverage, and Non-Findings

The supplied evidence covered every assigned module. The module-level outcome is summarized below; all module reports and machine-readable coverage files remain under `/home/ubuntu/audit-work/`.

| Module | Scope | Assigned/reviewed | Result |
|---|---|---:|---|
| M01 | Frontend core, routing, session storage, shared libraries, PWA worker | 79/79 text | 2 Low findings |
| M02 | Frontend authentication, member administration, privileged UI | 85/85 text | 1 High finding |
| M03 | Dashboard, portal, operational data features | 103/103 text | No counted finding |
| M04 | Team workspaces and integrations | 79/79 text | No counted finding |
| M05 | Database foundation and early authentication migrations | 48/48 text | No counted current finding; historical branches superseded |
| M06 | Database collaboration and account lifecycle migrations | 41/41 text | 2 Medium findings |
| M07 | Latest database capabilities, messaging, team isolation | 47/47 text | 2 Medium, 1 Low |
| M08 | Supabase Edge Functions and public API entry points | 16/16 text | 1 Medium, 1 Low |
| M09 | Node WhatsApp service and bridge APIs | 24/24 text | 2 High, 4 Medium |
| M10 | Frontend scripts and end-to-end safety | 95/95 text | 1 High, 2 Medium, 2 Low |
| M11 | CI, deployment, backend tooling, Android configuration | 108/108 (81 text, 27 binary metadata) | 2 High, 2 Medium |
| M12 | Documentation, historical audit evidence, static assets | 140/140 (89 text, 51 binary metadata) | 1 Medium, 2 Low |
| M13 | Dependency manifests, lockfiles, current advisories | 6/6 text | 1 Medium, 2 Low |

No module assignment failed. M13’s dependency conclusions use the supplied npm audit artifacts and direct authoritative advisory-page verification. Across the inventory, **878/878 paths are accounted for, 800 are text-reviewed, 78 are binary-metadata-reviewed, and 0 are blocked**. Binary metadata does not prove absence of rendered PII or embedded code; the Gradle wrapper JAR and PNGs were not decompiled, and only representative screenshots were visually inspected.

Historical issues deliberately not counted include early fail-open SQL compatibility branches replaced by later permissions migrations, broad grants narrowed by current migrations, prior open Vault claims contradicted by current grants, and historical XLSX defenses where current guards are present. The current report also does not claim generic missing headers, generic missing rate limits, SQL injection, XSS, anonymous production compromise, or production CORS/RLS state without concrete current evidence.

## 5. Dependency Advisory References

The dependency findings rely on the module’s lockfile evidence, npm audit artifacts, and authoritative advisories rather than search snippets:

- [GHSA-g3hv-75wg-m249 — minimatch globparts amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249)
- [GHSA-3g3m-2fjr-6pw4 — glob AbortSignal cancellation bypass](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4)
- [GHSA-w5hq-g745-h8pq — uuid missing buffer bounds checks in v3/v5/v6](https://github.com/uuidjs/uuid/security/advisories/GHSA-w5hq-g745-h8pq)
- [ExcelJS issue documenting the transitive uuid relationship](https://github.com/exceljs/exceljs/issues/3041)
- [GHSA-g7r4-m6w7-qqqr — esbuild Windows development-server file read](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr)

Reachability caveats are material: the `uuid` chain is production-reachable through ExcelJS, but the vulnerable caller-provided-buffer API was not shown; `glob`/`minimatch` are build-only in the reviewed PWA graph; and `esbuild` is dev-only, Windows-specific, and its vulnerable server mode was not shown in bridge source. Advisory presence is therefore not treated as proof of exploitation.

## Appendix A — Complete 878-Path Inventory

The following appendix is generated from `/home/ubuntu/audit-work/inventory.json` and the 13 module coverage artifacts. Status meanings: `text-reviewed` means the assigned text was read in full; `binary-metadata-reviewed` means type/size/hash/metadata inspection only, not decompilation or complete visual review. No path was blocked.

### Module 01 — Frontend core, routing, session storage, and shared libraries
- `frontend/src/components/brand/BrandLockup.tsx` — `text-reviewed`
- `frontend/src/components/brand/BrandMark.tsx` — `text-reviewed`
- `frontend/src/components/brand/BrandWordmark.tsx` — `text-reviewed`
- `frontend/src/components/brand/PhantomsLogo.tsx` — `text-reviewed`
- `frontend/src/components/layout/AdminHeader.tsx` — `text-reviewed`
- `frontend/src/components/layout/AppSidebar.tsx` — `text-reviewed`
- `frontend/src/components/layout/AuthShell.tsx` — `text-reviewed`
- `frontend/src/components/layout/CommandPalette.tsx` — `text-reviewed`
- `frontend/src/components/layout/MainLayout.tsx` — `text-reviewed`
- `frontend/src/components/layout/PublicHeader.tsx` — `text-reviewed`
- `frontend/src/components/layout/PublicWorkspaceLayout.tsx` — `text-reviewed`
- `frontend/src/components/layout/workspace-groups.ts` — `text-reviewed`
- `frontend/src/components/motion/AmbientBackdrop.tsx` — `text-reviewed`
- `frontend/src/components/motion/AnimatedNumber.tsx` — `text-reviewed`
- `frontend/src/components/motion/AuthHive.tsx` — `text-reviewed`
- `frontend/src/components/motion/MotionLayer.tsx` — `text-reviewed`
- `frontend/src/components/motion/PhantomLoader.tsx` — `text-reviewed`
- `frontend/src/components/motion/PhantomNetwork.tsx` — `text-reviewed`
- `frontend/src/components/motion/gsap.ts` — `text-reviewed`
- `frontend/src/components/motion/useReducedMotion.ts` — `text-reviewed`
- `frontend/src/components/ui/Badge.tsx` — `text-reviewed`
- `frontend/src/components/ui/Button.tsx` — `text-reviewed`
- `frontend/src/components/ui/Card.tsx` — `text-reviewed`
- `frontend/src/components/ui/ConfirmDialog.tsx` — `text-reviewed`
- `frontend/src/components/ui/Drawer.tsx` — `text-reviewed`
- `frontend/src/components/ui/EmptyState.tsx` — `text-reviewed`
- `frontend/src/components/ui/ErrorState.tsx` — `text-reviewed`
- `frontend/src/components/ui/MemberAvatar.tsx` — `text-reviewed`
- `frontend/src/components/ui/Modal.tsx` — `text-reviewed`
- `frontend/src/components/ui/PageHeader.tsx` — `text-reviewed`
- `frontend/src/components/ui/Skeleton.tsx` — `text-reviewed`
- `frontend/src/components/ui/StatusChip.tsx` — `text-reviewed`
- `frontend/src/components/ui/Toast.css` — `text-reviewed`
- `frontend/src/components/ui/Toast.tsx` — `text-reviewed`
- `frontend/src/globals.d.ts` — `text-reviewed`
- `frontend/src/hooks/useMediaQuery.ts` — `text-reviewed`
- `frontend/src/hooks/usePWA.ts` — `text-reviewed`
- `frontend/src/i18n/LanguageToggle.tsx` — `text-reviewed`
- `frontend/src/i18n/useLocale.ts` — `text-reviewed`
- `frontend/src/index.css` — `text-reviewed`
- `frontend/src/lib/api/announcements.ts` — `text-reviewed`
- `frontend/src/lib/api/push-dispatch.ts` — `text-reviewed`
- `frontend/src/lib/api/push.ts` — `text-reviewed`
- `frontend/src/lib/api/vapid-readiness.d.mts` — `text-reviewed`
- `frontend/src/lib/api/vapid-readiness.mjs` — `text-reviewed`
- `frontend/src/lib/api/vapid.ts` — `text-reviewed`
- `frontend/src/lib/arabic.ts` — `text-reviewed`
- `frontend/src/lib/capacitor.ts` — `text-reviewed`
- `frontend/src/lib/dateUtils.ts` — `text-reviewed`
- `frontend/src/lib/errorHandler.ts` — `text-reviewed`
- `frontend/src/lib/notifications.ts` — `text-reviewed`
- `frontend/src/lib/pwa-install.ts` — `text-reviewed`
- `frontend/src/lib/storageMigration.ts` — `text-reviewed`
- `frontend/src/lib/supabase/client.ts` — `text-reviewed`
- `frontend/src/lib/supabase/endpoints.ts` — `text-reviewed`
- `frontend/src/lib/supabase/errors.ts` — `text-reviewed`
- `frontend/src/lib/supabase/member-auth-storage.ts` — `text-reviewed`
- `frontend/src/lib/supabase/member-client.ts` — `text-reviewed`
- `frontend/src/lib/supabase/transport.ts` — `text-reviewed`
- `frontend/src/lib/validators.ts` — `text-reviewed`
- `frontend/src/main.tsx` — `text-reviewed`
- `frontend/src/router/index.tsx` — `text-reviewed`
- `frontend/src/store/auth.ts` — `text-reviewed`
- `frontend/src/store/memberDeletion.ts` — `text-reviewed`
- `frontend/src/store/theme.ts` — `text-reviewed`
- `frontend/src/store/toast.ts` — `text-reviewed`
- `frontend/src/styles/auth.css` — `text-reviewed`
- `frontend/src/styles/avatar.css` — `text-reviewed`
- `frontend/src/styles/dashboard.css` — `text-reviewed`
- `frontend/src/styles/glass.css` — `text-reviewed`
- `frontend/src/styles/member-settings.css` — `text-reviewed`
- `frontend/src/styles/members.css` — `text-reviewed`
- `frontend/src/styles/sidebar.css` — `text-reviewed`
- `frontend/src/styles/tables.css` — `text-reviewed`
- `frontend/src/styles/tokens.css` — `text-reviewed`
- `frontend/src/styles/ui.css` — `text-reviewed`
- `frontend/src/styles/workspace.css` — `text-reviewed`
- `frontend/src/sw.ts` — `text-reviewed`
- `frontend/src/types/db.ts` — `text-reviewed`

### Module 02 — Frontend authentication, member administration, and privileged UI
- `frontend/src/features/admin/access/AdminAccountsPage.tsx` — `text-reviewed`
- `frontend/src/features/admin/access/AdminCapabilityMatrix.tsx` — `text-reviewed`
- `frontend/src/features/admin/access/AdminPasswordResetModal.tsx` — `text-reviewed`
- `frontend/src/features/admin/access/CapabilityGate.tsx` — `text-reviewed`
- `frontend/src/features/admin/access/OwnerCapabilityPanel.tsx` — `text-reviewed`
- `frontend/src/features/admin/access/api.ts` — `text-reviewed`
- `frontend/src/features/admin/access/capabilities.ts` — `text-reviewed`
- `frontend/src/features/admin/access/permissions.ts` — `text-reviewed`
- `frontend/src/features/admin/announcements/AnnouncementStatsModal.tsx` — `text-reviewed`
- `frontend/src/features/admin/announcements/AnnouncementsPage.tsx` — `text-reviewed`
- `frontend/src/features/admin/announcements/CreateAnnouncementModal.tsx` — `text-reviewed`
- `frontend/src/features/app-download/AppDownloadBanner.tsx` — `text-reviewed`
- `frontend/src/features/app-download/AppDownloadPage.tsx` — `text-reviewed`
- `frontend/src/features/app-download/app-download.css` — `text-reviewed`
- `frontend/src/features/app-download/ios-install.ts` — `text-reviewed`
- `frontend/src/features/app-update/UpdateBanner.tsx` — `text-reviewed`
- `frontend/src/features/app-update/app-update.css` — `text-reviewed`
- `frontend/src/features/app-update/app-version.ts` — `text-reviewed`
- `frontend/src/features/app-usage/AdminAppUsageTracker.tsx` — `text-reviewed`
- `frontend/src/features/app-usage/MemberAppUsageDetails.tsx` — `text-reviewed`
- `frontend/src/features/app-usage/MemberAppUsageTracker.tsx` — `text-reviewed`
- `frontend/src/features/app-usage/api.ts` — `text-reviewed`
- `frontend/src/features/auth/AdminForgotPasswordPage.tsx` — `text-reviewed`
- `frontend/src/features/auth/AdminLoginPage.tsx` — `text-reviewed`
- `frontend/src/features/auth/AdminSetPasswordPage.tsx` — `text-reviewed`
- `frontend/src/features/auth/LoginPage.tsx` — `text-reviewed`
- `frontend/src/features/auth/MemberAccessGuard.tsx` — `text-reviewed`
- `frontend/src/features/auth/MemberForgotPasswordPage.tsx` — `text-reviewed`
- `frontend/src/features/auth/MemberRecoveryPage.tsx` — `text-reviewed`
- `frontend/src/features/auth/auth-errors.ts` — `text-reviewed`
- `frontend/src/features/auth/auth-flow.ts` — `text-reviewed`
- `frontend/src/features/auth/management-session.ts` — `text-reviewed`
- `frontend/src/features/auth/member-credential-variants.ts` — `text-reviewed`
- `frontend/src/features/auth/member-password-access.ts` — `text-reviewed`
- `frontend/src/features/auth/member-password-api.ts` — `text-reviewed`
- `frontend/src/features/auth/member-password-change-api.ts` — `text-reviewed`
- `frontend/src/features/auth/member-password.ts` — `text-reviewed`
- `frontend/src/features/auth/member-recovery-api.ts` — `text-reviewed`
- `frontend/src/features/auth/member-recovery.ts` — `text-reviewed`
- `frontend/src/features/auth/useAccountMember.ts` — `text-reviewed`
- `frontend/src/features/members/MemberAcademicDetails.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberCards.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberCells.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberCustomFieldsModal.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberDangerZone.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberDeletionQueue.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberEditor.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberExcelActions.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberExperiencePreviewPage.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberGithubCard.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberInviteModal.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberJoinReviewQueue.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberPasswordBanner.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberPasswordCard.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberPasswordResetModal.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberProfileCompletionGuard.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberProfileFields.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberProfileModal.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberProfileReminderAction.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberSelfRegisterPage.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberSettingsPage.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberTable.tsx` — `text-reviewed`
- `frontend/src/features/members/MemberToolbar.tsx` — `text-reviewed`
- `frontend/src/features/members/MembersPage.tsx` — `text-reviewed`
- `frontend/src/features/members/MissingProfileFields.tsx` — `text-reviewed`
- `frontend/src/features/members/OwnerMemberErasure.tsx` — `text-reviewed`
- `frontend/src/features/members/ProfileReminderBanner.tsx` — `text-reviewed`
- `frontend/src/features/members/api.ts` — `text-reviewed`
- `frontend/src/features/members/customFieldsApi.ts` — `text-reviewed`
- `frontend/src/features/members/github-link-api.ts` — `text-reviewed`
- `frontend/src/features/members/member-delete-errors.ts` — `text-reviewed`
- `frontend/src/features/members/member-deletion-api.ts` — `text-reviewed`
- `frontend/src/features/members/member-deletion-rules.ts` — `text-reviewed`
- `frontend/src/features/members/member-directory.css` — `text-reviewed`
- `frontend/src/features/members/member-profile-display.ts` — `text-reviewed`
- `frontend/src/features/members/memberColumns.ts` — `text-reviewed`
- `frontend/src/features/members/memberDisplay.ts` — `text-reviewed`
- `frontend/src/features/members/memberExcel.ts` — `text-reviewed`
- `frontend/src/features/members/memberInviteApi.ts` — `text-reviewed`
- `frontend/src/features/members/owner-member-erasure-api.ts` — `text-reviewed`
- `frontend/src/features/members/profile-api.ts` — `text-reviewed`
- `frontend/src/features/members/profile-fields.ts` — `text-reviewed`
- `frontend/src/features/members/profile-reminder.css` — `text-reviewed`
- `frontend/src/features/members/safeXlsxGuard.ts` — `text-reviewed`
- `frontend/src/features/members/useProfileReminder.ts` — `text-reviewed`

### Module 03 — Frontend dashboard, portal, and operational data features
- `frontend/src/features/dashboard/DashboardMetrics.tsx` — `text-reviewed`
- `frontend/src/features/dashboard/DashboardPage.tsx` — `text-reviewed`
- `frontend/src/features/dashboard/DashboardWidgets.tsx` — `text-reviewed`
- `frontend/src/features/dashboard/DayHistoryDrawer.tsx` — `text-reviewed`
- `frontend/src/features/dashboard/GithubMark.tsx` — `text-reviewed`
- `frontend/src/features/dashboard/HeroHexCluster.tsx` — `text-reviewed`
- `frontend/src/features/dashboard/HexSkyline3D.tsx` — `text-reviewed`
- `frontend/src/features/dashboard/PersonAvatar.tsx` — `text-reviewed`
- `frontend/src/features/dashboard/Segmented.tsx` — `text-reviewed`
- `frontend/src/features/dashboard/TaskStreakHeatmap.tsx` — `text-reviewed`
- `frontend/src/features/dashboard/dashboard.css` — `text-reviewed`
- `frontend/src/features/dashboard/dashboardqueryState.ts` — `text-reviewed`
- `frontend/src/features/dashboard/github.ts` — `text-reviewed`
- `frontend/src/features/dashboard/metrics.ts` — `text-reviewed`
- `frontend/src/features/dashboard/taskContributions.ts` — `text-reviewed`
- `frontend/src/features/dashboard/teamActivity.ts` — `text-reviewed`
- `frontend/src/features/dashboard/useGithubTeam.ts` — `text-reviewed`
- `frontend/src/features/dashboard/useTaskContributions.ts` — `text-reviewed`
- `frontend/src/features/evaluations/EvaluationCreateModal.tsx` — `text-reviewed`
- `frontend/src/features/evaluations/EvaluationsPage.tsx` — `text-reviewed`
- `frontend/src/features/evaluations/StarRating.tsx` — `text-reviewed`
- `frontend/src/features/evaluations/api.ts` — `text-reviewed`
- `frontend/src/features/evaluations/evaluations.css` — `text-reviewed`
- `frontend/src/features/ledger/DecideModal.tsx` — `text-reviewed`
- `frontend/src/features/ledger/DueModal.tsx` — `text-reviewed`
- `frontend/src/features/ledger/EntryModal.tsx` — `text-reviewed`
- `frontend/src/features/ledger/LedgerBoard.tsx` — `text-reviewed`
- `frontend/src/features/ledger/LedgerInsights.tsx` — `text-reviewed`
- `frontend/src/features/ledger/LedgerKpis.tsx` — `text-reviewed`
- `frontend/src/features/ledger/LedgerPage.tsx` — `text-reviewed`
- `frontend/src/features/ledger/MemberLedgerPage.tsx` — `text-reviewed`
- `frontend/src/features/ledger/PayModal.tsx` — `text-reviewed`
- `frontend/src/features/ledger/animations.ts` — `text-reviewed`
- `frontend/src/features/ledger/api.ts` — `text-reviewed`
- `frontend/src/features/ledger/ledger.css` — `text-reviewed`
- `frontend/src/features/ledger/types.ts` — `text-reviewed`
- `frontend/src/features/meetings/MeetingEditorModal.tsx` — `text-reviewed`
- `frontend/src/features/meetings/MeetingScanPanel.tsx` — `text-reviewed`
- `frontend/src/features/meetings/MeetingsPage.tsx` — `text-reviewed`
- `frontend/src/features/meetings/MemberMeetingsPage.tsx` — `text-reviewed`
- `frontend/src/features/meetings/api.ts` — `text-reviewed`
- `frontend/src/features/meetings/exportMeetings.ts` — `text-reviewed`
- `frontend/src/features/meetings/meetings.css` — `text-reviewed`
- `frontend/src/features/meetings/types.ts` — `text-reviewed`
- `frontend/src/features/notes/NoteCard.tsx` — `text-reviewed`
- `frontend/src/features/notes/NoteEditor.tsx` — `text-reviewed`
- `frontend/src/features/notes/NotesList.tsx` — `text-reviewed`
- `frontend/src/features/notes/NotesPage.tsx` — `text-reviewed`
- `frontend/src/features/notes/api.ts` — `text-reviewed`
- `frontend/src/features/notes/noteBonus.ts` — `text-reviewed`
- `frontend/src/features/portal/MemberDaySummary.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberEvaluations.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberHeader.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberHero.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberHomeCards.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberMetricsGrid.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberPortalLayout.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberPortalPage.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberRankingPage.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberTaskCard.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberTasks.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberTeamInsights.tsx` — `text-reviewed`
- `frontend/src/features/portal/MemberTeamPage.tsx` — `text-reviewed`
- `frontend/src/features/portal/PortalHeader.tsx` — `text-reviewed`
- `frontend/src/features/portal/SubmissionModal.tsx` — `text-reviewed`
- `frontend/src/features/portal/SubmissionSuccessModal.tsx` — `text-reviewed`
- `frontend/src/features/portal/WhatsAppNotificationCenter.tsx` — `text-reviewed`
- `frontend/src/features/portal/announcements/MemberAnnouncements.tsx` — `text-reviewed`
- `frontend/src/features/portal/member-logout.ts` — `text-reviewed`
- `frontend/src/features/portal/member-ranking.css` — `text-reviewed`
- `frontend/src/features/portal/memberInsights.ts` — `text-reviewed`
- `frontend/src/features/portal/portal-home.css` — `text-reviewed`
- `frontend/src/features/portal/useIdentityAvatar.ts` — `text-reviewed`
- `frontend/src/features/portal/useMemberBonus.ts` — `text-reviewed`
- `frontend/src/features/portal/useMemberLeaderboard.ts` — `text-reviewed`
- `frontend/src/features/portal/useMemberProjectRoles.ts` — `text-reviewed`
- `frontend/src/features/portal/useMemberTeamActivity.ts` — `text-reviewed`
- `frontend/src/features/portal/useMemberTeamInsights.ts` — `text-reviewed`
- `frontend/src/features/portal/useMemberTeams.ts` — `text-reviewed`
- `frontend/src/features/ranking/BonusAdjustmentModal.tsx` — `text-reviewed`
- `frontend/src/features/ranking/RankingPage.tsx` — `text-reviewed`
- `frontend/src/features/ranking/RankingPodium.tsx` — `text-reviewed`
- `frontend/src/features/ranking/RankingTable.tsx` — `text-reviewed`
- `frontend/src/features/ranking/api.ts` — `text-reviewed`
- `frontend/src/features/ranking/ranking.css` — `text-reviewed`
- `frontend/src/features/ranking/rankingUtils.ts` — `text-reviewed`
- `frontend/src/features/ranking/useRanking.ts` — `text-reviewed`
- `frontend/src/features/references/MemberReferencesPage.tsx` — `text-reviewed`
- `frontend/src/features/references/ReferenceCard.tsx` — `text-reviewed`
- `frontend/src/features/references/ReferenceEditorModal.tsx` — `text-reviewed`
- `frontend/src/features/references/ReferencesPage.tsx` — `text-reviewed`
- `frontend/src/features/references/api.ts` — `text-reviewed`
- `frontend/src/features/references/references.css` — `text-reviewed`
- `frontend/src/features/references/types.ts` — `text-reviewed`
- `frontend/src/features/tasks/TaskAssignmentModal.tsx` — `text-reviewed`
- `frontend/src/features/tasks/TaskCard.tsx` — `text-reviewed`
- `frontend/src/features/tasks/TaskDeleteModal.tsx` — `text-reviewed`
- `frontend/src/features/tasks/TaskReviewModal.tsx` — `text-reviewed`
- `frontend/src/features/tasks/TaskTable.tsx` — `text-reviewed`
- `frontend/src/features/tasks/TasksPage.tsx` — `text-reviewed`
- `frontend/src/features/tasks/api.ts` — `text-reviewed`
- `frontend/src/features/tasks/taskAudience.ts` — `text-reviewed`
- `frontend/src/features/tasks/taskMeta.tsx` — `text-reviewed`

### Module 04 — Frontend team workspaces and integrations
- `frontend/src/features/ai-assistant/AiAssistantPage.tsx` — `text-reviewed`
- `frontend/src/features/ai-assistant/AiComposer.tsx` — `text-reviewed`
- `frontend/src/features/ai-assistant/AiMessages.tsx` — `text-reviewed`
- `frontend/src/features/ai-assistant/api.ts` — `text-reviewed`
- `frontend/src/features/ai-assistant/useAiConversation.ts` — `text-reviewed`
- `frontend/src/features/icpc/AdminIcpc.tsx` — `text-reviewed`
- `frontend/src/features/icpc/IcpcHub.tsx` — `text-reviewed`
- `frontend/src/features/icpc/MemberIcpc.tsx` — `text-reviewed`
- `frontend/src/features/icpc/api.ts` — `text-reviewed`
- `frontend/src/features/icpc/components/ActivityHeatmap.tsx` — `text-reviewed`
- `frontend/src/features/icpc/components/IcpcPanels.tsx` — `text-reviewed`
- `frontend/src/features/icpc/components/RatingChart.tsx` — `text-reviewed`
- `frontend/src/features/icpc/icpc.css` — `text-reviewed`
- `frontend/src/features/icpc/pages/AnalyticsPage.tsx` — `text-reviewed`
- `frontend/src/features/icpc/pages/CalendarPage.tsx` — `text-reviewed`
- `frontend/src/features/icpc/pages/ContestsPage.tsx` — `text-reviewed`
- `frontend/src/features/icpc/pages/KnowledgePage.tsx` — `text-reviewed`
- `frontend/src/features/icpc/pages/OverviewPage.tsx` — `text-reviewed`
- `frontend/src/features/icpc/pages/ProblemsPage.tsx` — `text-reviewed`
- `frontend/src/features/icpc/pages/TeamPage.tsx` — `text-reviewed`
- `frontend/src/features/icpc/pages/TrainingPage.tsx` — `text-reviewed`
- `frontend/src/features/icpc/types.ts` — `text-reviewed`
- `frontend/src/features/teams/TeamPage.tsx` — `text-reviewed`
- `frontend/src/features/teams/TeamsManagementPage.tsx` — `text-reviewed`
- `frontend/src/features/teams/access.ts` — `text-reviewed`
- `frontend/src/features/teams/api.ts` — `text-reviewed`
- `frontend/src/features/teams/components/MemberRoster.tsx` — `text-reviewed`
- `frontend/src/features/teams/components/SeatCard.tsx` — `text-reviewed`
- `frontend/src/features/teams/components/teamCopy.ts` — `text-reviewed`
- `frontend/src/features/teams/console/AgilePanel.tsx` — `text-reviewed`
- `frontend/src/features/teams/console/EvaluationsPanel.tsx` — `text-reviewed`
- `frontend/src/features/teams/console/OverviewPanel.tsx` — `text-reviewed`
- `frontend/src/features/teams/console/PlanPanel.tsx` — `text-reviewed`
- `frontend/src/features/teams/console/ProjectsPanel.tsx` — `text-reviewed`
- `frontend/src/features/teams/console/ReferencesPanel.tsx` — `text-reviewed`
- `frontend/src/features/teams/console/TasksPanel.tsx` — `text-reviewed`
- `frontend/src/features/teams/console/TimelinePanel.tsx` — `text-reviewed`
- `frontend/src/features/teams/console/api.ts` — `text-reviewed`
- `frontend/src/features/teams/console/charts.tsx` — `text-reviewed`
- `frontend/src/features/teams/console/shared.tsx` — `text-reviewed`
- `frontend/src/features/teams/profileApi.ts` — `text-reviewed`
- `frontend/src/features/teams/teams-management.css` — `text-reviewed`
- `frontend/src/features/teams/workspace/TeamWorkspacePage.tsx` — `text-reviewed`
- `frontend/src/features/teams/workspace/api.ts` — `text-reviewed`
- `frontend/src/features/telegram/MemberTelegramCard.tsx` — `text-reviewed`
- `frontend/src/features/telegram/TelegramPage.tsx` — `text-reviewed`
- `frontend/src/features/telegram/api.ts` — `text-reviewed`
- `frontend/src/features/web-projects/IdeasPanel.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/MemberPicker.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/MemberWebProjectsPage.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/ProjectWorkspacePage.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/ResourcesPanel.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/WebProjectsPage.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/api.ts` — `text-reviewed`
- `frontend/src/features/web-projects/common.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/domain.ts` — `text-reviewed`
- `frontend/src/features/web-projects/styles.css` — `text-reviewed`
- `frontend/src/features/web-projects/types.ts` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/AgileTab.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/ConfirmDialog.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/OverviewTab.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/PeopleReportsTabs.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/ResourcesSettingsTabs.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/TaskDialog.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/TasksTab.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/TimelineTab.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/WorkspaceQueryError.tsx` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/types.ts` — `text-reviewed`
- `frontend/src/features/web-projects/workspace/workspace.css` — `text-reviewed`
- `frontend/src/features/whatsapp/WhatsAppCloudPage.tsx` — `text-reviewed`
- `frontend/src/features/whatsapp/WhatsAppConfirmModal.tsx` — `text-reviewed`
- `frontend/src/features/whatsapp/WhatsAppDiagnostics.tsx` — `text-reviewed`
- `frontend/src/features/whatsapp/WhatsAppDispatch.tsx` — `text-reviewed`
- `frontend/src/features/whatsapp/WhatsAppMemberPicker.tsx` — `text-reviewed`
- `frontend/src/features/whatsapp/WhatsAppQRCodeBox.tsx` — `text-reviewed`
- `frontend/src/features/whatsapp/WhatsAppQRPage.tsx` — `text-reviewed`
- `frontend/src/features/whatsapp/WhatsAppQRViewer.tsx` — `text-reviewed`
- `frontend/src/features/whatsapp/WhatsAppTasksPage.tsx` — `text-reviewed`
- `frontend/src/features/whatsapp/api.ts` — `text-reviewed`

### Module 05 — Database foundation and early authentication migrations
- `backend/supabase/migrations/20261114163426_base_schema.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163457_security_hardening.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163502_whatsapp_settings.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163507_atomic_approval_and_member_lookup.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163513_push_notifications.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163542_announcements_system.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163604_remove_team_concept.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163617_device_session_token.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163632_admin_email_rls.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163647_member_device_binding.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163700_announcement_views.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163712_rogue_policy_cleanup.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163734_task_bonus_and_deadline_time.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163750_member_device_sessions.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163804_admin_access_control.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163816_admin_permissions_and_full_delete.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163830_member_infinite_bonus.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163844_member_bonus_privacy.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163857_task_approval_reversal_and_ratings.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163910_member_information_and_ratings.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163925_member_custom_fields.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163938_member_evaluations.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114163952_dynamic_system_ownership.sql` — `text-reviewed`
- `backend/supabase/migrations/20261114164006_phantoms_identity_migration.sql` — `text-reviewed`
- `backend/supabase/migrations/20261116100646_admin_member_column_access.sql` — `text-reviewed`
- `backend/supabase/migrations/20261116234800_member_password_auth.sql` — `text-reviewed`
- `backend/supabase/migrations/20261117163000_member_password_runtime_guards.sql` — `text-reviewed`
- `backend/supabase/migrations/20261117164800_member_password_session_guards.sql` — `text-reviewed`
- `backend/supabase/migrations/20261117170000_member_password_invitation_lock_guards.sql` — `text-reviewed`
- `backend/supabase/migrations/20261117172500_member_password_anonymous_session_guards.sql` — `text-reviewed`
- `backend/supabase/migrations/20261117173500_member_password_gotrue_insert_compat.sql` — `text-reviewed`
- `backend/supabase/migrations/20261117174000_member_password_gotrue_bound_guard_reconciliation.sql` — `text-reviewed`
- `backend/supabase/migrations/20261117175500_member_password_limiter_storage_guards.sql` — `text-reviewed`
- `backend/supabase/tests/database/01_schema_and_posture.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/02_rbac_owner_admin.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/03_rls_tables.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/04_member_portal.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/05_tasks_bonus_ratings.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/06_invites_evaluations.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/07_admin_member_projection.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/08_member_password_auth.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/09_member_password_operator.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/10_member_password_runtime_guards.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/11_member_password_session_guards.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/12_member_password_limiter_storage_guards.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/13_member_password_self_service_join.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/14_task_contribution_ledger.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/15_internal_teams_foundation.test.sql` — `text-reviewed`

### Module 06 — Database collaboration and account lifecycle migrations
- `backend/supabase/migrations/20261118153000_member_password_self_service_join.sql` — `text-reviewed`
- `backend/supabase/migrations/20261118200500_member_password_optional_join_email.sql` — `text-reviewed`
- `backend/supabase/migrations/20261119005000_member_password_owner_join_review.sql` — `text-reviewed`
- `backend/supabase/migrations/20261119183000_task_contribution_ledger.sql` — `text-reviewed`
- `backend/supabase/migrations/20261120074604_internal_teams_foundation.sql` — `text-reviewed`
- `backend/supabase/migrations/20261120074634_internal_teams_owner_management.sql` — `text-reviewed`
- `backend/supabase/migrations/20261120074653_internal_teams_update_details.sql` — `text-reviewed`
- `backend/supabase/migrations/20261120074723_internal_team_access_hardening.sql` — `text-reviewed`
- `backend/supabase/migrations/20261120074850_internal_team_tasks.sql` — `text-reviewed`
- `backend/supabase/migrations/20261120074944_internal_team_records.sql` — `text-reviewed`
- `backend/supabase/migrations/20261120075039_internal_team_announcements.sql` — `text-reviewed`
- `backend/supabase/migrations/20261120223000_web_projects_foundation.sql` — `text-reviewed`
- `backend/supabase/migrations/20261121002000_member_profile_settings.sql` — `text-reviewed`
- `backend/supabase/migrations/20261121003000_member_password_self_recovery.sql` — `text-reviewed`
- `backend/supabase/migrations/20261121074500_owner_admin_demotion.sql` — `text-reviewed`
- `backend/supabase/migrations/20261121090000_member_app_usage.sql` — `text-reviewed`
- `backend/supabase/migrations/20261121110000_owner_member_erasure.sql` — `text-reviewed`
- `backend/supabase/migrations/20261121135000_owner_member_erasure_pg17_lock_scope_fix.sql` — `text-reviewed`
- `backend/supabase/migrations/20261121142000_owner_member_erasure_realtime_metadata_lock_fix.sql` — `text-reviewed`
- `backend/supabase/migrations/20261121142709_owner_member_erasure_lock_record_reference_fix.sql` — `text-reviewed`
- `backend/supabase/migrations/20261121143800_owner_member_erasure_realtime_schema_lock_exclusion.sql` — `text-reviewed`
- `backend/supabase/migrations/20261121144600_owner_member_erasure_storage_vector_index_lock_exclusion.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122010000_member_profile_all_required.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122070000_owner_member_identity.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122105000_evaluation_strikes.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122150000_member_internal_teams.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122154000_member_internal_teams_status_filter.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122160000_task_audience_groups.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122190000_member_team_insights.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122201000_member_insights_github.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122203000_member_password_join_identity_adoption.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122223000_meetings_attendance.sql` — `text-reviewed`
- `backend/supabase/migrations/20261122234021_reference_links.sql` — `text-reviewed`
- `backend/supabase/tests/database/16_internal_team_tasks.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/17_internal_team_records.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/18_internal_team_announcements.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/19_internal_team_access_hardening.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/20_web_projects.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/21_member_password_self_recovery.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/22_member_profile_settings.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/24_owner_admin_demotion.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/25_member_app_usage.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/26_owner_member_erasure.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/26_owner_member_identity.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/27_owner_member_erasure_integration.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/28_evaluation_strikes.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/29_member_internal_teams.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/30_task_audience_groups.test.sql` — `text-reviewed`

### Module 07 — Database latest capabilities, messaging, and team isolation
- `backend/supabase/migrations/20261123125033_team_ledger.sql` — `text-reviewed`
- `backend/supabase/migrations/20261123125104_team_ledger_rpcs.sql` — `text-reviewed`
- `backend/supabase/migrations/20261123125124_team_ledger_member_rpcs.sql` — `text-reviewed`
- `backend/supabase/migrations/20261123130000_member_password_direct_reset.sql` — `text-reviewed`
- `backend/supabase/migrations/20261123131000_member_password_self_change_entry.sql` — `text-reviewed`
- `backend/supabase/migrations/20261123140000_member_password_direct_reset_audit_action.sql` — `text-reviewed`
- `backend/supabase/migrations/20261123150000_member_password_revoke_clears_claim.sql` — `text-reviewed`
- `backend/supabase/migrations/20261123223000_member_leaderboard.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124020000_member_leaderboard_parity.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124030000_member_account_deletion_requests.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124050000_global_ledger.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124060000_ledger_series.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124070000_ledger_head_scope.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124080000_ledger_series_window_fix.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124090000_admin_capabilities.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124100000_member_app_usage_platform_and_admin.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124120000_telegram_bot.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124120100_telegram_bot_runtime.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124150000_icpc_hub_schema.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124150100_icpc_hub_api.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124190000_ledger_bulk_due.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124200000_member_github_link.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124210000_member_github_resolve.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124211000_member_github_resolve_path_fix.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124220000_telegram_auto_link.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124230000_owner_member_hard_delete.sql` — `text-reviewed`
- `backend/supabase/migrations/20261124233000_admin_owner_parity.sql` — `text-reviewed`
- `backend/supabase/migrations/20261125120000_team_profiles.sql` — `text-reviewed`
- `backend/supabase/migrations/20261125180000_team_console.sql` — `text-reviewed`
- `backend/supabase/migrations/20261125190000_team_console_access.sql` — `text-reviewed`
- `backend/supabase/migrations/20261126120000_team_managers_admin_access.sql` — `text-reviewed`
- `backend/supabase/migrations/20261126130000_team_rpc_scope_isolation.sql` — `text-reviewed`
- `backend/supabase/tests/database/31_member_team_insights.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/32_member_password_join_identity_adoption.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/33_meetings_attendance.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/34_reference_links.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/35_team_ledger.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/36_member_password_direct_reset.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/37_member_leaderboard.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/38_admin_capabilities.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/38_member_account_deletion.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/39_telegram_bot.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/40_icpc_hub.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/41_member_github_link.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/42_telegram_auto_link.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/43_owner_member_hard_delete.test.sql` — `text-reviewed`
- `backend/supabase/tests/database/_helpers.psql` — `text-reviewed`

### Module 08 — Supabase Edge Functions and public API entry points
- `backend/supabase/functions/admin-delete-account/index.ts` — `text-reviewed`
- `backend/supabase/functions/admin-invite/index.ts` — `text-reviewed`
- `backend/supabase/functions/member-account-deletion/index.ts` — `text-reviewed`
- `backend/supabase/functions/member-password-enrollment/controller.test.ts` — `text-reviewed`
- `backend/supabase/functions/member-password-enrollment/controller.ts` — `text-reviewed`
- `backend/supabase/functions/member-password-enrollment/index.ts` — `text-reviewed`
- `backend/supabase/functions/member-password-enrollment/pureorigins.test.ts` — `text-reviewed`
- `backend/supabase/functions/member-password-enrollment/pureorigins.ts` — `text-reviewed`
- `backend/supabase/functions/member-password-enrollment/recovery.test.ts` — `text-reviewed`
- `backend/supabase/functions/member-password-enrollment/recovery.ts` — `text-reviewed`
- `backend/supabase/functions/owner-member-erasure/index.test.mjs` — `text-reviewed`
- `backend/supabase/functions/owner-member-erasure/index.ts` — `text-reviewed`
- `backend/supabase/functions/phantoms-ai/index.ts` — `text-reviewed`
- `backend/supabase/functions/push-notify/index.ts` — `text-reviewed`
- `backend/supabase/functions/telegram-bot/index.ts` — `text-reviewed`
- `backend/supabase/functions/whatsapp-tasks/index.ts` — `text-reviewed`

### Module 09 — Node WhatsApp service and bridge APIs
- `backend/whatsapp-bridge/.env.example` — `text-reviewed`
- `backend/whatsapp-bridge/import-members.ts` — `text-reviewed`
- `backend/whatsapp-bridge/import.sql` — `text-reviewed`
- `backend/whatsapp-bridge/parse-excel.ts` — `text-reviewed`
- `backend/whatsapp-bridge/src/adminAuth.ts` — `text-reviewed`
- `backend/whatsapp-bridge/src/config.ts` — `text-reviewed`
- `backend/whatsapp-bridge/src/connection.ts` — `text-reviewed`
- `backend/whatsapp-bridge/src/server.ts` — `text-reviewed`
- `backend/whatsapp-bridge/src/sessionStore.ts` — `text-reviewed`
- `backend/whatsapp-bridge/src/taskMessage.test.ts` — `text-reviewed`
- `backend/whatsapp-bridge/src/taskMessage.ts` — `text-reviewed`
- `backend/whatsapp-bridge/tsconfig.json` — `text-reviewed`
- `backend/whatsapp-service/.env.example` — `text-reviewed`
- `backend/whatsapp-service/src/config.ts` — `text-reviewed`
- `backend/whatsapp-service/src/index.ts` — `text-reviewed`
- `backend/whatsapp-service/src/middleware/auth.ts` — `text-reviewed`
- `backend/whatsapp-service/src/middleware/errorHandler.ts` — `text-reviewed`
- `backend/whatsapp-service/src/routes/diagnostics.ts` — `text-reviewed`
- `backend/whatsapp-service/src/routes/push.ts` — `text-reviewed`
- `backend/whatsapp-service/src/routes/whatsapp.ts` — `text-reviewed`
- `backend/whatsapp-service/src/services/mockBaileysManager.ts` — `text-reviewed`
- `backend/whatsapp-service/src/tests/service.test.ts` — `text-reviewed`
- `backend/whatsapp-service/src/tests/set-test-env.ts` — `text-reviewed`
- `backend/whatsapp-service/tsconfig.json` — `text-reviewed`

### Module 10 — Frontend scripts and end-to-end safety
- `frontend/e2e/auth-local.spec.ts` — `text-reviewed`
- `frontend/e2e/dashboard-local.spec.ts` — `text-reviewed`
- `frontend/scripts/admin-capabilities.test.mjs` — `text-reviewed`
- `frontend/scripts/app-download.test.mjs` — `text-reviewed`
- `frontend/scripts/app-toast.test.mjs` — `text-reviewed`
- `frontend/scripts/app-update.test.ts` — `text-reviewed`
- `frontend/scripts/app-usage.test.mjs` — `text-reviewed`
- `frontend/scripts/audit-legacy-identity.mjs` — `text-reviewed`
- `frontend/scripts/auth-callback-state.test.mjs` — `text-reviewed`
- `frontend/scripts/auth-e2e-helpers.mjs` — `text-reviewed`
- `frontend/scripts/auth-e2e-safety.test.mjs` — `text-reviewed`
- `frontend/scripts/auth-errors.test.ts` — `text-reviewed`
- `frontend/scripts/auth-fixture-lifecycle.mjs` — `text-reviewed`
- `frontend/scripts/auth-fixture-lifecycle.test.mjs` — `text-reviewed`
- `frontend/scripts/auth-flow.test.ts` — `text-reviewed`
- `frontend/scripts/auth-safe-reporter.mjs` — `text-reviewed`
- `frontend/scripts/brand-transition-test.mjs` — `text-reviewed`
- `frontend/scripts/build-apk.mjs` — `text-reviewed`
- `frontend/scripts/capture-responsive.mjs` — `text-reviewed`
- `frontend/scripts/capture-visual-audit.mjs` — `text-reviewed`
- `frontend/scripts/check-layout.mjs` — `text-reviewed`
- `frontend/scripts/dashboard-e2e-evidence.mjs` — `text-reviewed`
- `frontend/scripts/dashboard-e2e-evidence.test.mjs` — `text-reviewed`
- `frontend/scripts/dashboard-state.test.ts` — `text-reviewed`
- `frontend/scripts/generate-brand-assets.py` — `text-reviewed`
- `frontend/scripts/icpc-hub.test.mjs` — `text-reviewed`
- `frontend/scripts/inspect-drawer.mjs` — `text-reviewed`
- `frontend/scripts/internal-team-access.test.ts` — `text-reviewed`
- `frontend/scripts/internal-team-workspace-mounted.test.mjs` — `text-reviewed`
- `frontend/scripts/internal-team-workspace.test.mjs` — `text-reviewed`
- `frontend/scripts/internal-teams-ui.test.mjs` — `text-reviewed`
- `frontend/scripts/ios-install.test.ts` — `text-reviewed`
- `frontend/scripts/ledger-global.test.mjs` — `text-reviewed`
- `frontend/scripts/local-stack-runtime.mjs` — `text-reviewed`
- `frontend/scripts/local-stack-runtime.test.mjs` — `text-reviewed`
- `frontend/scripts/member-auth-storage.test.ts` — `text-reviewed`
- `frontend/scripts/member-credential-variants.test.ts` — `text-reviewed`
- `frontend/scripts/member-deletion.test.ts` — `text-reviewed`
- `frontend/scripts/member-identity-avatar.test.mjs` — `text-reviewed`
- `frontend/scripts/member-insights.test.ts` — `text-reviewed`
- `frontend/scripts/member-logout.test.ts` — `text-reviewed`
- `frontend/scripts/member-password-component.test.mjs` — `text-reviewed`
- `frontend/scripts/member-password-real-safety.test.mjs` — `text-reviewed`
- `frontend/scripts/member-password-real.test.mjs` — `text-reviewed`
- `frontend/scripts/member-password.test.ts` — `text-reviewed`
- `frontend/scripts/member-projections.test.ts` — `text-reviewed`
- `frontend/scripts/member-settings-component.test.mjs` — `text-reviewed`
- `frontend/scripts/mobile-header-spacing.test.mjs` — `text-reviewed`
- `frontend/scripts/native-supabase-process-ownership.mjs` — `text-reviewed`
- `frontend/scripts/native-supabase-process-ownership.test.mjs` — `text-reviewed`
- `frontend/scripts/owner-admin-demotion.test.mjs` — `text-reviewed`
- `frontend/scripts/owner-member-deletion.test.mjs` — `text-reviewed`
- `frontend/scripts/owner-member-erasure.test.mjs` — `text-reviewed`
- `frontend/scripts/owner-member-identity.test.mjs` — `text-reviewed`
- `frontend/scripts/owner-member-visibility.test.mjs` — `text-reviewed`
- `frontend/scripts/phantoms-db-audit.mjs` — `text-reviewed`
- `frontend/scripts/phantoms-deploy.mjs` — `text-reviewed`
- `frontend/scripts/phantoms-generate-vapid.mjs` — `text-reviewed`
- `frontend/scripts/phantoms-health-check.mjs` — `text-reviewed`
- `frontend/scripts/phantoms-palette.test.ts` — `text-reviewed`
- `frontend/scripts/portal-ranking.test.mjs` — `text-reviewed`
- `frontend/scripts/profile-fields.test.ts` — `text-reviewed`
- `frontend/scripts/push-deferred.test.ts` — `text-reviewed`
- `frontend/scripts/pwa-apk-install.test.mjs` — `text-reviewed`
- `frontend/scripts/redesign-locale.test.ts` — `text-reviewed`
- `frontend/scripts/run-disposable-auth-e2e.mjs` — `text-reviewed`
- `frontend/scripts/run-disposable-dashboard-e2e.mjs` — `text-reviewed`
- `frontend/scripts/run-migrations.mjs` — `text-reviewed`
- `frontend/scripts/safe-xlsx-test.ts` — `text-reviewed`
- `frontend/scripts/screenshot-all.mjs` — `text-reviewed`
- `frontend/scripts/screenshot-phase1-extra.mjs` — `text-reviewed`
- `frontend/scripts/screenshot-phase1.mjs` — `text-reviewed`
- `frontend/scripts/screenshot-phase2.mjs` — `text-reviewed`
- `frontend/scripts/security-regression.mjs` — `text-reviewed`
- `frontend/scripts/security-runtime-integration.mjs` — `text-reviewed`
- `frontend/scripts/seed.mjs` — `text-reviewed`
- `frontend/scripts/sidebar-navigation.test.mjs` — `text-reviewed`
- `frontend/scripts/supabase-cli-safety.test.mjs` — `text-reviewed`
- `frontend/scripts/supabase-transport.test.ts` — `text-reviewed`
- `frontend/scripts/task-assignment-audience.test.ts` — `text-reviewed`
- `frontend/scripts/task-contribution-invalidation.test.ts` — `text-reviewed`
- `frontend/scripts/task-contributions.test.ts` — `text-reviewed`
- `frontend/scripts/teams-management-mounted.test.mjs` — `text-reviewed`
- `frontend/scripts/telegram-bot.test.mjs` — `text-reviewed`
- `frontend/scripts/test-drawer-edge-cases.mjs` — `text-reviewed`
- `frontend/scripts/test-storage-migration.ts` — `text-reviewed`
- `frontend/scripts/ux-audit.mjs` — `text-reviewed`
- `frontend/scripts/ux-guard.mjs` — `text-reviewed`
- `frontend/scripts/validate-secrets.mjs` — `text-reviewed`
- `frontend/scripts/verify-drawer.mjs` — `text-reviewed`
- `frontend/scripts/web-projects-access.test.ts` — `text-reviewed`
- `frontend/scripts/web-projects-api.test.mjs` — `text-reviewed`
- `frontend/scripts/web-projects-domain.test.ts` — `text-reviewed`
- `frontend/scripts/web-projects-live.test.mjs` — `text-reviewed`
- `frontend/scripts/web-projects-navigation.test.mjs` — `text-reviewed`

### Module 11 — CI, deployment, backend tooling, and Android configuration
- `.github/workflows/build-apk.yml` — `text-reviewed`
- `.github/workflows/database-runtime-validation.yml` — `text-reviewed`
- `.github/workflows/deploy.yml` — `text-reviewed`
- `.github/workflows/verify-deployment-credentials.yml` — `text-reviewed`
- `backend/patch.sql` — `text-reviewed`
- `backend/scripts/bootstrap-owner-template.sql` — `text-reviewed`
- `backend/scripts/bootstrap-phantoms-owner.mjs` — `text-reviewed`
- `backend/scripts/bootstrap-phantoms-owner.test.mjs` — `text-reviewed`
- `backend/scripts/configure-disposable-stack.mjs` — `text-reviewed`
- `backend/scripts/configure-disposable-stack.test.mjs` — `text-reviewed`
- `backend/scripts/configure-password-disposable-stack.mjs` — `text-reviewed`
- `backend/scripts/configure-password-disposable-stack.test.mjs` — `text-reviewed`
- `backend/scripts/database-runtime-validation-workflow.test.mjs` — `text-reviewed`
- `backend/scripts/extract-sql-function.py` — `text-reviewed`
- `backend/scripts/fixtures/production-initialization-baseline.json` — `text-reviewed`
- `backend/scripts/forward-migrations.mjs` — `text-reviewed`
- `backend/scripts/forward-migrations.test.mjs` — `text-reviewed`
- `backend/scripts/internal-team-access-hardening.test.mjs` — `text-reviewed`
- `backend/scripts/internal-team-announcements.test.mjs` — `text-reviewed`
- `backend/scripts/internal-team-records.test.mjs` — `text-reviewed`
- `backend/scripts/internal-team-tasks.test.mjs` — `text-reviewed`
- `backend/scripts/internal-teams-foundation.test.mjs` — `text-reviewed`
- `backend/scripts/member-password-inventory-evidence.mjs` — `text-reviewed`
- `backend/scripts/member-password-inventory-evidence.test.mjs` — `text-reviewed`
- `backend/scripts/member-password-inventory.integration.test.mjs` — `text-reviewed`
- `backend/scripts/member-password-inventory.sql` — `text-reviewed`
- `backend/scripts/member-password-inventory.test.mjs` — `text-reviewed`
- `backend/scripts/member-password-sql-concurrency.py` — `text-reviewed`
- `backend/scripts/migration-deployment-safety.test.mjs` — `text-reviewed`
- `backend/scripts/migration-manifest.mjs` — `text-reviewed`
- `backend/scripts/migration-manifest.test.mjs` — `text-reviewed`
- `backend/scripts/validate-web-projects-local.sh` — `text-reviewed`
- `backend/scripts/web-projects-sql-contract.test.mjs` — `text-reviewed`
- `backend/supabase/.gitignore` — `text-reviewed`
- `backend/supabase/config.toml` — `text-reviewed`
- `backend/supabase/forward-migration-manifest.json` — `text-reviewed`
- `backend/supabase/production-initialization-manifest.json` — `text-reviewed`
- `backend/supabase/templates/confirmation.html` — `text-reviewed`
- `backend/supabase/templates/magic_link.html` — `text-reviewed`
- `backend/supabase_setup.sql` — `text-reviewed`
- `frontend/.env.example` — `text-reviewed`
- `frontend/.gitignore` — `text-reviewed`
- `frontend/android/.gitignore` — `text-reviewed`
- `frontend/android/app/.gitignore` — `text-reviewed`
- `frontend/android/app/build.gradle` — `text-reviewed`
- `frontend/android/app/capacitor.build.gradle` — `text-reviewed`
- `frontend/android/app/proguard-rules.pro` — `text-reviewed`
- `frontend/android/app/src/androidTest/java/com/getcapacitor/myapp/ExampleInstrumentedTest.java` — `text-reviewed`
- `frontend/android/app/src/main/AndroidManifest.xml` — `text-reviewed`
- `frontend/android/app/src/main/java/com/phantoms/app/MainActivity.java` — `text-reviewed`
- `frontend/android/app/src/main/res/drawable-land-hdpi/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/drawable-land-mdpi/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/drawable-land-xhdpi/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/drawable-land-xxhdpi/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/drawable-land-xxxhdpi/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/drawable-port-hdpi/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/drawable-port-mdpi/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/drawable-port-xhdpi/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/drawable-port-xxhdpi/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/drawable-port-xxxhdpi/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/drawable-v24/ic_launcher_foreground.xml` — `text-reviewed`
- `frontend/android/app/src/main/res/drawable/ic_launcher_background.xml` — `text-reviewed`
- `frontend/android/app/src/main/res/drawable/splash.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/layout/activity_main.xml` — `text-reviewed`
- `frontend/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml` — `text-reviewed`
- `frontend/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml` — `text-reviewed`
- `frontend/android/app/src/main/res/mipmap-hdpi/ic_launcher.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-hdpi/ic_launcher_foreground.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-hdpi/ic_launcher_round.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-mdpi/ic_launcher.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-mdpi/ic_launcher_foreground.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-mdpi/ic_launcher_round.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-xhdpi/ic_launcher.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-xhdpi/ic_launcher_foreground.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-xhdpi/ic_launcher_round.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-xxhdpi/ic_launcher.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-xxhdpi/ic_launcher_foreground.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-xxhdpi/ic_launcher_round.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png` — `binary-metadata-reviewed`
- `frontend/android/app/src/main/res/values/ic_launcher_background.xml` — `text-reviewed`
- `frontend/android/app/src/main/res/values/strings.xml` — `text-reviewed`
- `frontend/android/app/src/main/res/values/styles.xml` — `text-reviewed`
- `frontend/android/app/src/main/res/xml/file_paths.xml` — `text-reviewed`
- `frontend/android/app/src/test/java/com/getcapacitor/myapp/ExampleUnitTest.java` — `text-reviewed`
- `frontend/android/build.gradle` — `text-reviewed`
- `frontend/android/capacitor.settings.gradle` — `text-reviewed`
- `frontend/android/gradle.properties` — `text-reviewed`
- `frontend/android/gradle/wrapper/gradle-wrapper.jar` — `binary-metadata-reviewed`
- `frontend/android/gradle/wrapper/gradle-wrapper.properties` — `text-reviewed`
- `frontend/android/gradlew` — `text-reviewed`
- `frontend/android/gradlew.bat` — `text-reviewed`
- `frontend/android/settings.gradle` — `text-reviewed`
- `frontend/android/variables.gradle` — `text-reviewed`
- `frontend/capacitor.config.json` — `text-reviewed`
- `frontend/dev-dist/registerSW.js` — `text-reviewed`
- `frontend/index.html` — `text-reviewed`
- `frontend/playwright.auth.config.ts` — `text-reviewed`
- `frontend/playwright.dashboard.config.ts` — `text-reviewed`
- `frontend/public/manifest.json` — `text-reviewed`
- `frontend/public/manus-routes.json` — `text-reviewed`
- `frontend/public/offline.html` — `text-reviewed`
- `frontend/tsconfig.app.json` — `text-reviewed`
- `frontend/tsconfig.json` — `text-reviewed`
- `frontend/tsconfig.node.json` — `text-reviewed`
- `frontend/vercel.json` — `text-reviewed`
- `frontend/vite.config.ts` — `text-reviewed`

### Module 12 — Repository documentation, historical audit evidence, and static assets
- `.agents/teamwork/ORIGINAL_REQUEST.md` — `text-reviewed`
- `.agents/teamwork/implementer_1/context.md` — `text-reviewed`
- `.agents/teamwork/implementer_2/context.md` — `text-reviewed`
- `.agents/teamwork/implementer_3/.gitkeep` — `text-reviewed`
- `.agents/teamwork/implementer_3/handoff.md` — `text-reviewed`
- `.agents/teamwork/reviewer_1/.gitkeep` — `text-reviewed`
- `.agents/teamwork/reviewer_1/handoff.md` — `text-reviewed`
- `.agents/teamwork/reviewer_2/.gitkeep` — `text-reviewed`
- `.agents/teamwork/sentinel/BRIEFING.md` — `text-reviewed`
- `.agents/teamwork/swe_1/.gitkeep` — `text-reviewed`
- `.agents/teamwork/swe_1/BRIEFING.md` — `text-reviewed`
- `.agents/teamwork/swe_1/DISPATCH.md` — `text-reviewed`
- `.agents/teamwork/swe_1/plan.md` — `text-reviewed`
- `.agents/teamwork/swe_1/progress.md` — `text-reviewed`
- `.agents/teamwork/swe_2/.gitkeep` — `text-reviewed`
- `.agents/teamwork/swe_2/BRIEFING.md` — `text-reviewed`
- `.agents/teamwork/swe_2/DISPATCH.md` — `text-reviewed`
- `.agents/teamwork/swe_2/plan.md` — `text-reviewed`
- `.agents/teamwork/swe_2/progress.md` — `text-reviewed`
- `.gitignore` — `text-reviewed`
- `.vercel/project.json` — `text-reviewed`
- `CHANGELOG.md` — `text-reviewed`
- `COMPLETION_REPORT.md` — `text-reviewed`
- `PROJECT_BLUEPRINT.md` — `text-reviewed`
- `README.md` — `text-reviewed`
- `TODO.md` — `text-reviewed`
- `WEB_PROJECTS_API_CONTRACT.md` — `text-reviewed`
- `WEB_PROJECTS_DATABASE_DISCOVERY.md` — `text-reviewed`
- `WEB_PROJECTS_FINAL_REPORT.md` — `text-reviewed`
- `WEB_PROJECTS_INDEPENDENT_REVIEW.md` — `text-reviewed`
- `WEB_PROJECTS_LOCAL_VALIDATION.md` — `text-reviewed`
- `audit/members/after/1024.png` — `binary-metadata-reviewed`
- `audit/members/after/1440.png` — `binary-metadata-reviewed`
- `audit/members/after/390.png` — `binary-metadata-reviewed`
- `audit/members/after/768.png` — `binary-metadata-reviewed`
- `audit/members/before/1024.png` — `binary-metadata-reviewed`
- `audit/members/before/1440.png` — `binary-metadata-reviewed`
- `audit/members/before/390.png` — `binary-metadata-reviewed`
- `audit/members/before/768.png` — `binary-metadata-reviewed`
- `audit/pilot-unauth.mjs` — `text-reviewed`
- `audit/redesign/after-sidebar/dashboard-1024.png` — `binary-metadata-reviewed`
- `audit/redesign/after-sidebar/dashboard-1440.png` — `binary-metadata-reviewed`
- `audit/redesign/after-sidebar/dashboard-390.png` — `binary-metadata-reviewed`
- `audit/redesign/after-sidebar/dashboard-768.png` — `binary-metadata-reviewed`
- `audit/redesign/after-sidebar/drawer-390.png` — `binary-metadata-reviewed`
- `audit/redesign/after-sidebar/drawer-768.png` — `binary-metadata-reviewed`
- `audit/redesign/after-sidebar/members-1024.png` — `binary-metadata-reviewed`
- `audit/redesign/after-sidebar/members-1440.png` — `binary-metadata-reviewed`
- `audit/redesign/after-sidebar/members-390.png` — `binary-metadata-reviewed`
- `audit/redesign/after-sidebar/members-768.png` — `binary-metadata-reviewed`
- `audit/redesign/before/dashboard-1024.png` — `binary-metadata-reviewed`
- `audit/redesign/before/dashboard-1440.png` — `binary-metadata-reviewed`
- `audit/redesign/before/dashboard-390.png` — `binary-metadata-reviewed`
- `audit/redesign/before/dashboard-768.png` — `binary-metadata-reviewed`
- `audit/redesign/before/members-1024.png` — `binary-metadata-reviewed`
- `audit/redesign/before/members-1440.png` — `binary-metadata-reviewed`
- `audit/redesign/before/members-390.png` — `binary-metadata-reviewed`
- `audit/redesign/before/members-768.png` — `binary-metadata-reviewed`
- `audit/reports/PHANTOMS_CHANGE_INVENTORY.md` — `text-reviewed`
- `audit/reports/PHANTOMS_DASHBOARD_DATA_LOADING_FIX.md` — `text-reviewed`
- `audit/reports/PHANTOMS_DASHBOARD_FIRST_LAUNCH_AUDIT.md` — `text-reviewed`
- `audit/reports/PHANTOMS_DATABASE_MIGRATION_REPAIR.md` — `text-reviewed`
- `audit/reports/PHANTOMS_DATABASE_READINESS_AUDIT.md` — `text-reviewed`
- `audit/reports/PHANTOMS_DEPLOYMENT_AND_ANDROID_RELEASE_RECOVERY.md` — `text-reviewed`
- `audit/reports/PHANTOMS_ENVIRONMENT_CONFIGURATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_FULL_AUDIT.md` — `text-reviewed`
- `audit/reports/PHANTOMS_FULL_IDENTITY_MIGRATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_GIT_PUSH_PROTECTION_REMEDIATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_GLOBAL_SECRET_AUDIT.md` — `text-reviewed`
- `audit/reports/PHANTOMS_LEGACY_IDENTIFIER_INVENTORY.md` — `text-reviewed`
- `audit/reports/PHANTOMS_MEMBER_ACCESS_PRODUCTION_APPLIED_2026_11_16.md` — `text-reviewed`
- `audit/reports/PHANTOMS_MEMBER_PROJECTION_FIX_PR.md` — `text-reviewed`
- `audit/reports/PHANTOMS_MIGRATION_GUIDE.md` — `text-reviewed`
- `audit/reports/PHANTOMS_NAMING_MIGRATION_VERIFICATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE1_1_INDEPENDENT_VERIFICATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE1_2_BASELINE.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE1_2_SECURITY_STATUS.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE1_3_RUNTIME_SECRET_CLOSURE.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE1_4_CREDENTIAL_ROTATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE1_REMEDIATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE1_VERIFICATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE2_1_ACCEPTANCE_AUDIT.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE2_2_VISUAL_IDENTITY_COMPLETION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE2_4_OFFICIAL_BRAND_INTEGRATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE2_5_IDENTITY_MIGRATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PHASE2_BRAND_TRANSITION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_POST_REMEDIATION_REVIEW.md` — `text-reviewed`
- `audit/reports/PHANTOMS_PRODUCTION_INITIALIZATION_2026_11_14.md` — `text-reviewed`
- `audit/reports/PHANTOMS_REMEDIATION_BASELINE.md` — `text-reviewed`
- `audit/reports/PHANTOMS_REMEDIATION_REPORT.md` — `text-reviewed`
- `audit/reports/PHANTOMS_REPOSITORY_ALIGNMENT.md` — `text-reviewed`
- `audit/reports/PHANTOMS_REPOSITORY_TIMESTAMP_ALIGNMENT.md` — `text-reviewed`
- `audit/reports/PHANTOMS_SECRET_REVIEW.md` — `text-reviewed`
- `audit/reports/PHANTOMS_SECURITY_VERIFICATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_SPREADSHEET_REMEDIATION.md` — `text-reviewed`
- `audit/reports/PHANTOMS_SUPABASE_WHATSAPP_ARCHITECTURE.md` — `text-reviewed`
- `audit/reports/PHANTOMS_VERCEL_FIRST_MIGRATION_AUDIT.md` — `text-reviewed`
- `audit/reports/PHANTOMS_WHATSAPP_ARCHITECTURE_VALIDATION_V2.md` — `text-reviewed`
- `audit/reports/PHANTOMS_WHATSAPP_ARCHITECTURE_VALIDATION_V3.md` — `text-reviewed`
- `audit/reports/PHANTOMS_ZERO_IDENTITY_MIGRATION.md` — `text-reviewed`
- `audit/shot-drawer.mjs` — `text-reviewed`
- `audit/shot-interact.mjs` — `text-reviewed`
- `audit/shot-mock.mjs` — `text-reviewed`
- `audit/shot.mjs` — `text-reviewed`
- `backend/RUNBOOK_SECURITY_HARDENING.md` — `text-reviewed`
- `backend/WHATSAPP_QR_SETUP.md` — `text-reviewed`
- `backend/WHATSAPP_SETUP.md` — `text-reviewed`
- `docs/member-password/existing-account-migration.md` — `text-reviewed`
- `docs/member-password/operator-runbook.md` — `text-reviewed`
- `docs/superpowers/plans/2026-11-05-infinite-member-bonus.md` — `text-reviewed`
- `docs/superpowers/specs/2026-11-05-infinite-member-bonus-design.md` — `text-reviewed`
- `frontend/PROJECT_BLUEPRINT.md` — `text-reviewed`
- `frontend/drawer-debug/drawer-desktop-1440-dark.png` — `binary-metadata-reviewed`
- `frontend/drawer-debug/drawer-desktop-1440-light.png` — `binary-metadata-reviewed`
- `frontend/drawer-debug/drawer-desktop.png` — `binary-metadata-reviewed`
- `frontend/drawer-debug/drawer-mobile-390-dark.png` — `binary-metadata-reviewed`
- `frontend/drawer-debug/drawer-mobile-390-light.png` — `binary-metadata-reviewed`
- `frontend/drawer-debug/drawer-mobile.png` — `binary-metadata-reviewed`
- `frontend/public/branding/phantoms-mark-192.png` — `binary-metadata-reviewed`
- `frontend/public/branding/phantoms-mark-512.png` — `binary-metadata-reviewed`
- `frontend/public/branding/phantoms-mark-64.png` — `binary-metadata-reviewed`
- `frontend/public/branding/phantoms-mark.png` — `binary-metadata-reviewed`
- `frontend/public/branding/source/phantoms-brand-system-v1.png` — `binary-metadata-reviewed`
- `frontend/public/branding/source/phantoms-logo-master.png` — `binary-metadata-reviewed`
- `frontend/public/favicon.ico` — `binary-metadata-reviewed`
- `frontend/public/favicon.png` — `binary-metadata-reviewed`
- `frontend/public/icons/apple-touch-icon.png` — `binary-metadata-reviewed`
- `frontend/public/icons/icon-192.png` — `binary-metadata-reviewed`
- `frontend/public/icons/icon-512.png` — `binary-metadata-reviewed`
- `frontend/public/splash.png` — `binary-metadata-reviewed`
- `frontend/public/splash/splash-1170x2532.png` — `binary-metadata-reviewed`
- `frontend/public/splash/splash-1179x2556.png` — `binary-metadata-reviewed`
- `frontend/public/splash/splash-1284x2778.png` — `binary-metadata-reviewed`
- `frontend/public/splash/splash-1290x2796.png` — `binary-metadata-reviewed`
- `frontend/public/splash/splash-2048x2732.png` — `binary-metadata-reviewed`
- `frontend/public/splash/splash-750x1334.png` — `binary-metadata-reviewed`
- `logo.png` — `binary-metadata-reviewed`
- `plan.md` — `text-reviewed`
- `specs/tech-architecture/tech-stack.md` — `text-reviewed`
- `vercel.json` — `text-reviewed`

### Module 13 — Dependency manifests, lockfiles, and current security advisories
- `backend/whatsapp-bridge/package-lock.json` — `text-reviewed`
- `backend/whatsapp-bridge/package.json` — `text-reviewed`
- `backend/whatsapp-service/package-lock.json` — `text-reviewed`
- `backend/whatsapp-service/package.json` — `text-reviewed`
- `frontend/package-lock.json` — `text-reviewed`
- `frontend/package.json` — `text-reviewed`


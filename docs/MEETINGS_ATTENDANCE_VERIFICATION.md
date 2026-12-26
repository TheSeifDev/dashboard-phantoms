# PHANTOMS Meetings & QR Attendance Verification Report

Meetings and attendance on `/admin/meetings` now pair meeting scheduling with a server-signed, expiring QR attendance check-in flow bound strictly to each authenticated member's academic ID.

## Server-Signed Expiring QR Flow

| Component | Path | Security & Functional Guarantees |
| --- | --- | --- |
| Token Signer & Verifier | `frontend/src/next/server/qr-attendance.ts` | Signs meeting ID, title, issuedAt, expiresAt, lateAfter, and random nonce with `HMAC-SHA256`; verifies with constant-time `crypto.timingSafeEqual`; rejects expired tokens (`HTTP 410`) and duplicate check-ins (`HTTP 409`). |
| Organizer QR Issuer | `frontend/app/api/meetings/qr-token/route.ts` | Enforces `requireSameOrigin`, `sessionToken()`, and `get_admin_access` role check before issuing a time-bounded QR token (5–180 minute window, configurable late grace period). |
| Member Academic-ID Check-In | `frontend/app/api/meetings/qr-checkin/route.ts` | Enforces `requireSameOrigin`, `sessionToken()`, and `getMemberPasswordAccess`; derives the member's `id` and `academic_number` strictly from `public.members` on the server (never trusts client-supplied member IDs); classifies `present` vs `late` in `Africa/Cairo` time. |
| Interactive UI | `frontend/src/next/components/MeetingsAttendanceView.tsx` | Renders a deterministic client-side SVG QR matrix with zero third-party QR image requests, token copy helper, verified check-in form, live attendance feed, and CSV export. |

## Verification Results

`npm run typecheck`, `npm run lint`, `npm run test:security` (53/53), `npm run build`, `npm run audit:build-secrets` (0 findings), and `npm run test:hydration` (including `/admin/meetings` on desktop and mobile) all passed with zero errors.

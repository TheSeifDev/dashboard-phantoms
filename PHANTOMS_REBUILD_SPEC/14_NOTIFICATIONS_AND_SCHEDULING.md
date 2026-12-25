# Notifications and Scheduling

## Source of truth
Domain events create notification jobs. Delivery channels consume jobs.

## Channels
- In-app: primary
- Push: immediate mobile/web delivery
- Telegram: optional external delivery

## Requirements
- One event must not create duplicate messages.
- Every delivery has status, attempts, error, and timestamp.
- All date formatting uses an explicit `Africa/Cairo` policy for PHANTOMS users.
- Scheduling supports task deadlines, meetings, ICPC sessions, and reminders through one event model.
- Failed delivery must not fail the underlying business mutation.

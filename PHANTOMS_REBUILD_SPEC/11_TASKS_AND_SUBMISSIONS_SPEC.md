# Tasks and Submissions

## Entities
Task → Assignment → Submission → Review → Approval/Rejection.

## Required behavior
- Assignment scope is explicit.
- A member sees only assigned work.
- Submission history is retained.
- Review feedback is attached to a submission.
- Approval creates a performance event atomically.
- Notifications are emitted from domain events, not duplicated from page code.
- Deadline values are stored as timezone-aware instants with a defined Cairo display policy.

## UX
The task detail screen is the single place for context, requirements, files/links, deadline, submission, review, and history.

# Domain Model

## Core domains
- Identity: users, members, roles, sessions
- Workspace: member, team, admin
- Teams: teams, memberships, seats, team scope
- Tasks: task, assignment, submission, review, approval
- Performance: performance events, evaluations, ranking projection
- Projects: projects, project roles, project tasks, project updates
- ICPC: training plans, problems, assignments, contests, sessions
- Schedule: events, reminders, attendance
- Notifications: in-app notifications, delivery attempts, Telegram delivery

## Source of truth
Notes are communication records only. They must not encode points in text. Ranking is derived from performance events, not parsed note markers.

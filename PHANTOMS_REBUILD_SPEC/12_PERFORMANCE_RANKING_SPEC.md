# Performance and Ranking

## Replace duplicated systems
Merge ratings, task bonuses, evaluation points, strikes, and note-based bonuses into a governed Performance Event model.

## Event fields
`member_id`, `type`, `points`, `reason`, `source_type`, `source_id`, `created_by`, `created_at`, `reversed_at`.

## Notes
Notes may reference a performance event, but deleting or editing a note must not silently alter ranking.

## Views
- Member performance summary
- Team leaderboard
- Evaluation history
- Event audit trail

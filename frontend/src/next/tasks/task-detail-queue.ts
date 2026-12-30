import type { CanonicalTaskAssignment, TaskSubmission } from '../server/tasks-types';

const DELIVERED_STATES = new Set(['submitted', 'under_review', 'reviewed', 'changes_requested', 'revision_requested', 'approved', 'rejected']);
const REVIEW_STATES = new Set(['submitted', 'under_review', 'reviewed']);

/** Build the people and review rows from the authorized task-detail projection. */
export function taskDetailQueue(assignments: CanonicalTaskAssignment[], submissions: TaskSubmission[]) {
  const latestByAssignment = new Map<string, TaskSubmission>();
  for (const submission of submissions) {
    const previous = latestByAssignment.get(submission.assignmentId);
    if (!previous || submission.submittedAt > previous.submittedAt) {
      latestByAssignment.set(submission.assignmentId, submission);
    }
  }
  const people = assignments.map((assignment) => ({
    assignment,
    latestSubmission: latestByAssignment.get(assignment.assignmentId) ?? null,
    hasSubmitted: DELIVERED_STATES.has(assignment.state) || latestByAssignment.has(assignment.assignmentId),
    pendingReview: REVIEW_STATES.has(assignment.state),
  }));
  return {
    people,
    pending: people.filter((person) => person.pendingReview),
    submittedCount: people.filter((person) => person.hasSubmitted).length,
    waitingCount: people.filter((person) => !person.hasSubmitted && person.assignment.state !== 'cancelled').length,
  };
}

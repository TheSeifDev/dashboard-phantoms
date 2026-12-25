export type TaskStatus =
  | 'assigned'
  | 'in_progress'
  | 'submitted'
  | 'under_review'
  | 'revision_requested'
  | 'approved'
  | 'cancelled';

export type PerformanceEventType =
  | 'task_approved'
  | 'evaluation'
  | 'manual_adjustment'
  | 'reversal';

export interface TaskAssignment {
  taskId: number;
  memberId: number;
  assignedAt: string;
}

export interface Submission {
  id: string;
  taskId: number;
  memberId: number;
  submittedAt: string;
  status: Extract<TaskStatus, 'submitted' | 'under_review' | 'revision_requested' | 'approved'>;
  note: string | null;
  submissionUrl: string | null;
}

export interface PerformanceEvent {
  id: string;
  memberId: number;
  type: PerformanceEventType;
  points: number;
  reason: string;
  sourceType: string;
  sourceId: string;
  createdBy: string;
  createdAt: string;
  reversedAt: string | null;
}


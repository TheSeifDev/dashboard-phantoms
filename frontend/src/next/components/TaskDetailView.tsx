'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock3,
  ExternalLink,
  FileText,
  History,
  Link2,
  MessageSquarePlus,
  MinusCircle,
  Pencil,
  Play,
  PlusCircle,
  RotateCcw,
  Send,
  ShieldCheck,
  UserRound,
  Users,
  XCircle,
} from 'lucide-react';
import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';
import { safeExternalUrl } from '../lib/safe-url';
import { clearTaskIdempotencyKey, taskIdempotencyKey } from '../tasks/idempotency';
import { taskEditScopeForTask } from '../tasks/task-edit-scope';
import type {
  CanonicalTaskAssignment,
  CanonicalTaskDetail,
  TaskPerson,
  TaskPriority,
  TaskReferenceType,
  TaskReview,
  TaskScoreEvent,
  TaskState,
  TaskSubmission,
  TaskTimelineEvent,
} from '../server/tasks-types';

type PickerTargets = {
  members: Array<{ id: number; name: string }>;
  teams: Array<{ id: string; name: string }>;
  reviewers: Array<{ id: string; name: string; role: string }>;
};

type ReviewerActionKind = 'approve' | 'changes_requested' | 'reject' | 'review_note' | 'bonus' | 'minus';
type ActiveComposer = { assignmentId: string; kind: ReviewerActionKind } | null;

function readTargetRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || 'PH';
}

function stateLabel(state: string, t: (ar: string, en: string) => string): string {
  const labels: Record<string, [string, string]> = {
    assigned: ['لم يبدأ', 'Not Started'],
    started: ['قيد التنفيذ', 'In Progress'],
    in_progress: ['قيد التنفيذ', 'In Progress'],
    submitted: ['تم التسليم', 'Submitted'],
    under_review: ['تحت المراجعة', 'Under Review'],
    reviewed: ['تحت المراجعة', 'Under Review'],
    revision_requested: ['مطلوب تعديل', 'Changes Requested'],
    changes_requested: ['مطلوب تعديل', 'Changes Requested'],
    approved: ['معتمدة', 'Approved'],
    rejected: ['مرفوضة', 'Rejected'],
    cancelled: ['ملغاة', 'Cancelled'],
    unknown: ['غير معروفة', 'Unknown'],
  };
  const [ar, en] = labels[state] ?? [state, state.replaceAll('_', ' ')];
  return t(ar, en);
}

function stateTone(state: string, overdue = false): 'primary' | 'success' | 'warning' | 'danger' | 'neutral' {
  if (state === 'approved') return 'success';
  if (state === 'rejected' || state === 'changes_requested' || state === 'revision_requested') return 'danger';
  if (overdue && state !== 'cancelled') return 'danger';
  if (state === 'submitted' || state === 'under_review' || state === 'reviewed') return 'warning';
  if (state === 'in_progress' || state === 'started') return 'primary';
  return 'neutral';
}

function priorityLabel(priority: TaskPriority, t: (ar: string, en: string) => string): { label: string; tone: 'neutral' | 'primary' | 'warning' | 'danger' } {
  const map: Record<TaskPriority, { ar: string; en: string; tone: 'neutral' | 'primary' | 'warning' | 'danger' }> = {
    low: { ar: 'منخفضة', en: 'Low', tone: 'neutral' },
    normal: { ar: 'عادية', en: 'Normal', tone: 'primary' },
    high: { ar: 'عالية', en: 'High', tone: 'warning' },
    urgent: { ar: 'عاجلة', en: 'Urgent', tone: 'danger' },
  };
  const item = map[priority] ?? map.normal;
  return { label: t(item.ar, item.en), tone: item.tone };
}

function roleLabel(role: string | null | undefined, t: (ar: string, en: string) => string): string | null {
  if (!role) return null;
  const labels: Record<string, [string, string]> = {
    owner: ['المالك', 'Owner'],
    admin: ['مدير', 'Admin'],
    head: ['رئيس فريق', 'Head'],
    monitor: ['مراقب', 'Monitor'],
    member: ['عضو', 'Member'],
    lead: ['قائد', 'Lead'],
    reviewer: ['مراجع', 'Reviewer'],
  };
  const match = labels[role.toLowerCase()];
  return match ? t(match[0], match[1]) : role;
}

function deadlineStateLabel(state: string | null | undefined, t: (ar: string, en: string) => string): string | null {
  if (!state) return null;
  const labels: Record<string, [string, string]> = {
    on_time: ['في الوقت', 'On time'],
    overdue: ['متأخرة', 'Overdue'],
    completed: ['مكتملة', 'Completed'],
    no_deadline: ['بدون موعد نهائي', 'No deadline'],
  };
  const match = labels[state];
  return match ? t(match[0], match[1]) : state;
}

function timelineEventLabel(type: string, t: (ar: string, en: string) => string): string {
  const labels: Record<string, [string, string]> = {
    created: ['تم إنشاء المهمة', 'Task created'],
    task_created: ['تم إنشاء المهمة', 'Task created'],
    edited: ['تم تعديل المهمة', 'Task edited'],
    updated: ['تم تحديث المهمة', 'Task updated'],
    task_updated: ['تم تحديث المهمة', 'Task updated'],
    assigned: ['تم إسناد المهمة', 'Task assigned'],
    task_assigned: ['تم إسناد المهمة', 'Task assigned'],
    task_reassigned: ['تحديث قائمة المكلفين', 'Assignment updated'],
    started: ['بدأ العمل', 'Work started'],
    task_started: ['بدأ العمل', 'Work started'],
    submitted: ['تم التسليم للمراجعة', 'Submitted for review'],
    task_submitted: ['تم التسليم للمراجعة', 'Submitted for review'],
    review_started: ['بدأت المراجعة', 'Review started'],
    task_review_started: ['بدأت المراجعة', 'Review started'],
    review_note_added: ['أُضيفت ملاحظة مراجعة', 'Review note added'],
    task_review_note: ['أُضيفت ملاحظة مراجعة', 'Review note added'],
    score_adjusted: ['تعديل نقاط (مكافأة / خصم)', 'Score adjusted (bonus / minus)'],
    task_score_adjusted: ['تعديل نقاط (مكافأة / خصم)', 'Score adjusted (bonus / minus)'],
    assignment_reviewed: ['قرار مراجعة', 'Review decision'],
    reviewed: ['تمت مراجعة التسليم', 'Submission reviewed'],
    approved: ['تم اعتماد المهمة', 'Task approved'],
    task_approved: ['تم اعتماد المهمة', 'Task approved'],
    rejected: ['تم رفض التسليم', 'Submission rejected'],
    task_rejected: ['تم رفض التسليم', 'Submission rejected'],
    revision_requested: ['طُلب تعديل التسليم', 'Changes requested'],
    task_revision_requested: ['طُلب تعديل التسليم', 'Changes requested'],
    changes_requested: ['طُلب تعديل التسليم', 'Changes requested'],
    cancelled: ['تم إلغاء المهمة', 'Task cancelled'],
  };
  const label = labels[type];
  return label ? t(label[0], label[1]) : t('حدث في سجل المهمة', type.replaceAll('_', ' '));
}

function auditFieldLabel(key: string, t: (ar: string, en: string) => string): string {
  const labels: Record<string, [string, string]> = {
    title: ['العنوان', 'Title'],
    description: ['الوصف', 'Description'],
    points: ['النقاط الأساسية', 'Base points'],
    priority: ['الأولوية', 'Priority'],
    category: ['التصنيف', 'Category'],
    bonus: ['المكافأة', 'Bonus'],
    minus: ['الخصم', 'Minus on rejection'],
    deadline: ['الموعد النهائي', 'Deadline'],
    assignmentScope: ['نطاق الإسناد', 'Assignment scope'],
    assignment_scope: ['نطاق الإسناد', 'Assignment scope'],
    teamId: ['الفريق', 'Team'],
    team_id: ['الفريق', 'Team'],
    memberIds: ['الأعضاء المكلّفون', 'Assignees'],
    member_ids: ['الأعضاء المكلّفون', 'Assignees'],
    collaboratorIds: ['المتعاونون', 'Collaborators'],
    collaborator_ids: ['المتعاونون', 'Collaborators'],
    reviewerIds: ['المراجعون', 'Reviewers'],
    reviewer_ids: ['المراجعون', 'Reviewers'],
    reference: ['المرجع', 'Reference'],
  };
  const label = labels[key];
  return label ? t(label[0], label[1]) : key.replaceAll('_', ' ');
}

function auditValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(auditValue).join(', ') || '—';
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function formatCairo(iso: string | null | undefined, locale: 'ar' | 'en'): string {
  if (!iso) return '—';
  try {
    return formatCairoDateTime(iso, locale);
  } catch {
    return iso;
  }
}

function memberFilterHref(backHref: string, memberId: number | null): string | null {
  if (memberId === null) return null;
  const separator = backHref.includes('?') ? '&' : '?';
  return `${backHref}${separator}member=${encodeURIComponent(String(memberId))}`;
}

function submissionStatusLabel(
  assignment: CanonicalTaskAssignment,
  submissionsCount: number,
  t: (ar: string, en: string) => string,
): { label: string; tone: 'neutral' | 'primary' | 'warning' | 'success' | 'danger' } {
  if (submissionsCount === 0 && !assignment.submissionUrl && !assignment.note) {
    if (assignment.overdue) return { label: t('لم يُسلَّم · متأخر', 'Not Submitted · Overdue'), tone: 'danger' };
    if (assignment.state === 'in_progress' || assignment.state === 'started') {
      return { label: t('قيد التجهيز', 'Drafting / In Progress'), tone: 'primary' };
    }
    return { label: t('لم يُسلَّم بعد', 'Not Submitted'), tone: 'neutral' };
  }
  if (assignment.state === 'changes_requested' || assignment.state === 'revision_requested') {
    return {
      label: submissionsCount > 1
        ? t(`بانتظار إعادة التسليم (آخر محاولة #${submissionsCount})`, `Resubmission Needed (v${submissionsCount})`)
        : t('بانتظار إعادة التسليم', 'Resubmission Needed'),
      tone: 'danger',
    };
  }
  if (assignment.state === 'approved') {
    return {
      label: submissionsCount > 1
        ? t(`تم التسليم والاعتماد (محاولة #${submissionsCount})`, `Submitted & Approved (v${submissionsCount})`)
        : t('تم التسليم والاعتماد', 'Submitted & Approved'),
      tone: 'success',
    };
  }
  if (assignment.state === 'rejected') {
    return { label: t('تم التسليم والرفض', 'Submitted & Rejected'), tone: 'danger' };
  }
  return {
    label: submissionsCount > 1
      ? t(`أُعيد التسليم (محاولة #${submissionsCount})`, `Resubmitted (v${submissionsCount})`)
      : t('تم التسليم', 'Submitted'),
    tone: 'warning',
  };
}

function reviewStatusLabel(
  assignment: CanonicalTaskAssignment,
  latestReview: TaskReview | null,
  t: (ar: string, en: string) => string,
): { label: string; tone: 'neutral' | 'warning' | 'success' | 'danger' } {
  if (assignment.state === 'approved') return { label: t('معتمدة', 'Approved'), tone: 'success' };
  if (assignment.state === 'rejected') return { label: t('مرفوضة', 'Rejected'), tone: 'danger' };
  if (assignment.state === 'changes_requested' || assignment.state === 'revision_requested') {
    return { label: t('مطلوب تعديل', 'Changes Requested'), tone: 'danger' };
  }
  if (assignment.state === 'under_review' || assignment.state === 'reviewed') {
    return { label: t('تحت المراجعة الآن', 'Under Review'), tone: 'warning' };
  }
  if (assignment.state === 'submitted') {
    return { label: t('بانتظار المراجعة', 'Awaiting Review'), tone: 'warning' };
  }
  if (latestReview) {
    return { label: stateLabel(latestReview.decision, t), tone: stateTone(latestReview.decision) as 'neutral' | 'warning' | 'success' | 'danger' };
  }
  return { label: t('لم تبدأ المراجعة', 'Not Reviewed Yet'), tone: 'neutral' };
}

function AvatarCircle({ name, avatarUrl, size = 34 }: { name: string; avatarUrl: string | null; size?: number }) {
  return (
    <span
      className="ph-ws-avatar"
      style={{ width: size, height: size, flexBasis: size, fontSize: Math.max(10, Math.round(size * 0.36)) }}
    >
      {avatarUrl ? <img src={avatarUrl} alt={name} loading="lazy" /> : <span aria-hidden="true">{initials(name)}</span>}
    </span>
  );
}

export function TaskDetailView({
  kind,
  teamId,
  backHref,
  detail,
}: {
  kind: 'member' | 'admin' | 'team';
  teamId?: string;
  backHref: string;
  detail: CanonicalTaskDetail;
}) {
  const router = useRouter();
  const { locale, t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [discardAction, setDiscardAction] = useState<'close' | 'navigate' | null>(null);
  const allowNavigationRef = useRef(false);

  // Member submission state
  const [note, setNote] = useState('');
  const [url, setUrl] = useState('');

  // Per-person inline reviewer composer state
  const [activeComposer, setActiveComposer] = useState<ActiveComposer>(null);
  const [reviewText, setReviewText] = useState('');
  const [reviewNoteText, setReviewNoteText] = useState('');
  const [scorePoints, setScorePoints] = useState('5');
  const [scoreReason, setScoreReason] = useState('');

  // Edit task draft state
  const [editTitle, setEditTitle] = useState(detail.task.title);
  const [editDesc, setEditDesc] = useState(detail.task.description ?? '');
  const [editPoints, setEditPoints] = useState(String(detail.task.points));
  const [editPriority, setEditPriority] = useState<TaskPriority>(detail.task.priority);
  const [editCategory, setEditCategory] = useState(detail.task.category ?? 'general');
  const [editBonus, setEditBonus] = useState(String(detail.task.bonus));
  const [editMinus, setEditMinus] = useState(String(detail.task.minus));
  const [editDeadline, setEditDeadline] = useState('');
  const [clearDeadline, setClearDeadline] = useState(false);
  const [editReferenceType, setEditReferenceType] = useState<TaskReferenceType | ''>(detail.task.reference?.type ?? '');
  const [editReferenceValue, setEditReferenceValue] = useState(detail.task.reference?.value ?? '');
  const [editReferenceLabel, setEditReferenceLabel] = useState(detail.task.reference?.label ?? '');
  const [editTeamId, setEditTeamId] = useState(detail.task.teamId ?? '');
  const [editMemberIds, setEditMemberIds] = useState<number[]>(
    detail.task.assignedMembers.flatMap((person) => (person.memberId === null ? [] : [person.memberId])),
  );
  const [editCollaboratorIds, setEditCollaboratorIds] = useState<number[]>(
    detail.task.collaborators.flatMap((person) => (person.memberId === null ? [] : [person.memberId])),
  );
  const [editReviewerIds, setEditReviewerIds] = useState<string[]>(detail.task.reviewers.map((person) => person.id));
  const [targets, setTargets] = useState<PickerTargets>({ members: [], teams: [], reviewers: [] });

  const state: TaskState = detail.assignment.state;
  const collaboratorOnlyView = kind === 'member' && detail.permissions.isCollaborator && !detail.permissions.isAssignee;
  const canEdit = detail.task.actionable && kind !== 'member' && detail.permissions.isManager;
  const isAuthorizedReviewer =
    detail.task.actionable && kind !== 'member' && (detail.permissions.isManager || detail.permissions.isReviewer);
  const canFilterByMember = kind !== 'member';

  const canStartOrResume =
    detail.task.actionable &&
    kind === 'member' &&
    detail.permissions.isAssignee &&
    ['assigned', 'changes_requested', 'revision_requested'].includes(state);
  const canSubmit =
    detail.task.actionable &&
    kind === 'member' &&
    detail.permissions.isAssignee &&
    ['assigned', 'in_progress', 'started', 'changes_requested', 'revision_requested'].includes(state);

  // Per-assignment lookup maps for submissions, reviews, review notes, and score events
  const perAssignmentData = useMemo(() => {
    const subsByAssignment = new Map<string, TaskSubmission[]>();
    const submissionToAssignment = new Map<string, string>();
    for (const sub of detail.submissions) {
      submissionToAssignment.set(sub.id, sub.assignmentId);
      const list = subsByAssignment.get(sub.assignmentId) ?? [];
      list.push(sub);
      subsByAssignment.set(sub.assignmentId, list);
    }
    for (const list of subsByAssignment.values()) {
      list.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
    }

    const reviewsByAssignment = new Map<string, TaskReview[]>();
    for (const rev of detail.reviews) {
      const targetId = submissionToAssignment.get(rev.submissionId) ?? detail.assignment.id;
      const list = reviewsByAssignment.get(targetId) ?? [];
      list.push(rev);
      reviewsByAssignment.set(targetId, list);
    }
    for (const list of reviewsByAssignment.values()) {
      list.sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt));
    }

    const notesByAssignment = new Map<string, TaskTimelineEvent[]>();
    for (const ev of detail.events) {
      if (ev.type === 'task_review_note' || ev.type === 'review_note_added') {
        const key = ev.assignmentId ?? detail.assignment.id;
        const list = notesByAssignment.get(key) ?? [];
        list.push(ev);
        notesByAssignment.set(key, list);
      }
    }

    const scoresByAssignment = new Map<string, TaskScoreEvent[]>();
    for (const ev of detail.scoreEvents) {
      const key = ev.assignmentId ?? detail.assignment.id;
      const list = scoresByAssignment.get(key) ?? [];
      list.push(ev);
      scoresByAssignment.set(key, list);
    }

    return { subsByAssignment, reviewsByAssignment, notesByAssignment, scoresByAssignment };
  }, [detail.submissions, detail.reviews, detail.events, detail.scoreEvents, detail.assignment.id]);

  // Active assigned people to show in the per-person matrix
  const displayedAssignments = useMemo(() => {
    const active = detail.task.assignments.filter((a) => a.state !== 'cancelled');
    return active.length > 0 ? active : detail.task.assignments;
  }, [detail.task.assignments]);

  // Reviewer overview breakdown counts across all assigned people
  const breakdown = useMemo(() => {
    const active = displayedAssignments;
    let approved = 0;
    let submitted = 0;
    let underReview = 0;
    let changesRequested = 0;
    let rejected = 0;
    let notSubmitted = 0;
    let late = 0;
    for (const a of active) {
      if (a.state === 'approved') approved += 1;
      else if (a.state === 'submitted') submitted += 1;
      else if (a.state === 'under_review' || a.state === 'reviewed') underReview += 1;
      else if (a.state === 'changes_requested' || a.state === 'revision_requested') changesRequested += 1;
      else if (a.state === 'rejected') rejected += 1;
      else notSubmitted += 1;
      if (a.overdue) late += 1;
    }
    return {
      total: active.length,
      approved,
      submitted,
      underReview,
      changesRequested,
      rejected,
      notSubmitted,
      late,
      waitingReview: submitted + underReview,
    };
  }, [displayedAssignments]);

  const currentAssignmentReviews = perAssignmentData.reviewsByAssignment.get(detail.assignment.id) ?? detail.reviews;
  const latestReview = currentAssignmentReviews.length > 0 ? currentAssignmentReviews[currentAssignmentReviews.length - 1] : null;

  useEffect(() => {
    if (!editing || !canEdit) return;
    const qs = new URLSearchParams({ kind });
    const targetTeamId = kind === 'team' ? teamId : editTeamId;
    if (targetTeamId) qs.set('team', targetTeamId);
    const controller = new AbortController();
    setTargets({ members: [], teams: [], reviewers: [] });
    fetch(`/api/work/task-targets?${qs}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Could not load task targets');
        return response.json() as Promise<Record<string, unknown>>;
      })
      .then((data) => {
        const members = readTargetRows(data.members).flatMap((row) => {
          const id = Number(row.id ?? row.member_id);
          const name = row.name ?? row.full_name;
          return Number.isSafeInteger(id) && typeof name === 'string' ? [{ id, name }] : [];
        });
        setTargets({
          members,
          teams: readTargetRows(data.teams).flatMap((row) => {
            const id = row.id ?? row.team_id;
            return typeof id === 'string' && typeof row.name === 'string' ? [{ id, name: row.name }] : [];
          }),
          reviewers: readTargetRows(data.reviewers).flatMap((row) =>
            typeof row.id === 'string' && typeof row.name === 'string'
              ? [{ id: row.id, name: row.name, role: typeof row.role === 'string' ? row.role : 'reviewer' }]
              : [],
          ),
        });
        setEditMemberIds((previous) => previous.filter((id) => members.some((member) => member.id === id)));
        setEditCollaboratorIds((previous) => previous.filter((id) => members.some((member) => member.id === id)));
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        setFeedback({
          tone: 'danger',
          text:
            locale === 'ar'
              ? 'تعذر تحميل أعضاء الفريق وخيارات المراجعة.'
              : 'Could not load team members and reviewer options.',
        });
      });
    return () => controller.abort();
  }, [editing, canEdit, kind, teamId, editTeamId, locale]);

  const unsaved = useMemo(
    () =>
      editTitle.trim() !== detail.task.title ||
      editDesc !== (detail.task.description ?? '') ||
      Number(editPoints) !== detail.task.points ||
      editPriority !== detail.task.priority ||
      editCategory.trim() !== (detail.task.category ?? 'general') ||
      Number(editBonus) !== detail.task.bonus ||
      Number(editMinus) !== detail.task.minus ||
      Boolean(editDeadline) ||
      clearDeadline ||
      editReferenceType !== (detail.task.reference?.type ?? '') ||
      editReferenceValue !== (detail.task.reference?.value ?? '') ||
      editReferenceLabel !== (detail.task.reference?.label ?? '') ||
      editTeamId !== (detail.task.teamId ?? '') ||
      editMemberIds
        .slice()
        .sort((a, b) => a - b)
        .join(',') !==
        detail.task.assignedMembers
          .flatMap((p) => (p.memberId === null ? [] : [p.memberId]))
          .sort((a, b) => a - b)
          .join(',') ||
      editCollaboratorIds
        .slice()
        .sort()
        .join(',') !==
        detail.task.collaborators
          .flatMap((p) => (p.memberId === null ? [] : [p.memberId]))
          .sort()
          .join(',') ||
      editReviewerIds
        .slice()
        .sort()
        .join(',') !== detail.task.reviewers.map((p) => p.id).sort().join(','),
    [
      editTitle,
      editDesc,
      editPoints,
      editPriority,
      editCategory,
      editBonus,
      editMinus,
      editDeadline,
      clearDeadline,
      editReferenceType,
      editReferenceValue,
      editReferenceLabel,
      editTeamId,
      editMemberIds,
      editCollaboratorIds,
      editReviewerIds,
      detail.task,
    ],
  );

  useEffect(() => {
    if (!editing || !unsaved) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (allowNavigationRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const handlePopState = () => {
      if (allowNavigationRef.current) return;
      window.history.pushState({ ...window.history.state, taskEditGuard: true }, '', window.location.href);
      setDiscardAction('navigate');
    };
    window.history.pushState({ ...window.history.state, taskEditGuard: true }, '', window.location.href);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('popstate', handlePopState);
    };
  }, [editing, unsaved]);

  async function sendTaskCommand(
    payload: Record<string, unknown>,
    successText: string,
    targetVersion: number,
  ) {
    setBusy(true);
    setFeedback(null);
    const requestBody = { workspace: { kind, ...(teamId ? { teamId } : {}) }, payload };
    const action = typeof payload.action === 'string' ? payload.action : 'unknown';
    const assignmentId = typeof payload.assignmentId === 'string' ? payload.assignmentId : 'none';
    const intent = `task-command:${detail.task.id}:${assignmentId}:${action}:${targetVersion}`;
    try {
      const response = await fetch('/api/work/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': taskIdempotencyKey(intent, requestBody),
        },
        body: JSON.stringify(requestBody),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setFeedback({
          tone: 'danger',
          text:
            response.status === 409
              ? t('تم تحديث المهمة من جلسة أخرى. حدّث الصفحة وأعد المحاولة.', 'This task changed elsewhere. Refresh and retry.')
              : body.error || t('تعذر تنفيذ الإجراء.', 'Action failed.'),
        });
        return;
      }
      clearTaskIdempotencyKey(intent, requestBody);
      setFeedback({ tone: 'success', text: successText });
      setNote('');
      setUrl('');
      setReviewText('');
      setReviewNoteText('');
      setScoreReason('');
      setActiveComposer(null);
      router.refresh();
    } catch {
      setFeedback({
        tone: 'danger',
        text: t(
          'تعذر الاتصال بالخادم. لم يُؤكّد الإرسال؛ أعد المحاولة بأمان.',
          'Network error. The action was not confirmed; retry safely.',
        ),
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleEditTask(event: React.FormEvent) {
    event.preventDefault();
    const titleValue = editTitle.trim();
    const categoryValue = editCategory.trim() || 'general';
    const pointsValue = Number(editPoints);
    const bonusValue = Number(editBonus);
    const minusValue = Number(editMinus);
    const refValue = editReferenceValue.trim();
    const refUrl = safeExternalUrl(refValue);
    const referenceMaxLength =
      ['url', 'github', 'figma'].includes(editReferenceType) ||
      (['document', 'file'].includes(editReferenceType) && Boolean(refUrl))
        ? 2048
        : 1000;
    if (
      !titleValue ||
      titleValue.length > 200 ||
      editDesc.length > 10000 ||
      !editMemberIds.length ||
      !Number.isInteger(pointsValue) ||
      pointsValue < 0 ||
      pointsValue > 50 ||
      !Number.isInteger(bonusValue) ||
      bonusValue < 0 ||
      bonusValue > 50 ||
      !Number.isInteger(minusValue) ||
      minusValue < 0 ||
      minusValue > 50 ||
      !categoryValue ||
      categoryValue.length > 80 ||
      editReferenceLabel.trim().length > 120 ||
      refValue.length > referenceMaxLength ||
      (editReferenceType && refValue && ['url', 'github', 'figma'].includes(editReferenceType) && !refUrl) ||
      (editReferenceType === 'file' && refValue && !refUrl && refValue !== detail.task.reference?.value)
    ) {
      setFeedback({
        tone: 'danger',
        text: t(
          'تحقق من العنوان والوصف والأعضاء والنقاط والمكافأة والخصم والتصنيف والمرجع.',
          'Check title, description, assignees, points, bonus/minus, category, and reference values.',
        ),
      });
      return;
    }
    const reference =
      !editReferenceType || !refValue
        ? null
        : {
            kind: editReferenceType,
            label: editReferenceLabel.trim() || null,
            ...(['url', 'github', 'figma'].includes(editReferenceType) ||
            (['document', 'file'].includes(editReferenceType) && refUrl)
              ? { url: refUrl ?? refValue }
              : { text: refValue }),
          };
    const deadline = clearDeadline ? null : editDeadline ? cairoInputToInstant(editDeadline) : detail.task.deadline;
    const taskScope = taskEditScopeForTask(detail.task.assignmentScope, editTeamId);
    const requestBody = {
      workspace: { kind, ...(teamId ? { teamId } : {}) },
      taskId: detail.task.id,
      version: detail.task.editVersion,
      title: titleValue,
      description: editDesc,
      points: pointsValue,
      priority: editPriority,
      category: categoryValue,
      bonus: bonusValue,
      minus: minusValue,
      deadline,
      ...taskScope,
      memberIds: editMemberIds,
      reference,
      collaboratorIds: editCollaboratorIds,
      reviewerIds: editReviewerIds,
    };
    const intent = `task-edit:${detail.task.id}`;
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/work/task-edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': taskIdempotencyKey(intent, requestBody) },
        body: JSON.stringify(requestBody),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setFeedback({
          tone: 'danger',
          text:
            response.status === 409
              ? t('تعارض إصدار — حُدّثت المهمة للتو. حدّث الصفحة.', 'Version conflict — refresh and try again.')
              : body.error || t('تعذر حفظ تعديلات المهمة.', 'Could not save task changes.'),
        });
        return;
      }
      clearTaskIdempotencyKey(intent, requestBody);
      setEditing(false);
      setFeedback({ tone: 'success', text: t('تم حفظ التعديلات وسُجّلت في سجل المهمة.', 'Changes saved and recorded in task history.') });
      router.refresh();
    } catch {
      setFeedback({
        tone: 'danger',
        text: t(
          'تعذر الاتصال بالخادم. لم يُؤكّد حفظ التعديلات؛ أعد المحاولة بأمان.',
          'Network error. The edit was not confirmed; retry safely.',
        ),
      });
    } finally {
      setBusy(false);
    }
  }

  function resetEditDraft() {
    setEditTitle(detail.task.title);
    setEditDesc(detail.task.description ?? '');
    setEditPoints(String(detail.task.points));
    setEditPriority(detail.task.priority);
    setEditCategory(detail.task.category ?? 'general');
    setEditBonus(String(detail.task.bonus));
    setEditMinus(String(detail.task.minus));
    setEditDeadline('');
    setClearDeadline(false);
    setEditReferenceType(detail.task.reference?.type ?? '');
    setEditReferenceValue(detail.task.reference?.value ?? '');
    setEditReferenceLabel(detail.task.reference?.label ?? '');
    setEditTeamId(detail.task.teamId ?? '');
    setEditMemberIds(detail.task.assignedMembers.flatMap((person) => (person.memberId === null ? [] : [person.memberId])));
    setEditCollaboratorIds(detail.task.collaborators.flatMap((person) => (person.memberId === null ? [] : [person.memberId])));
    setEditReviewerIds(detail.task.reviewers.map((person) => person.id));
  }

  function closeEditor() {
    if (unsaved) {
      setDiscardAction('close');
      return;
    }
    setEditing(false);
  }

  function handleBackNavigation(event: React.MouseEvent<HTMLAnchorElement>) {
    if (!editing || !unsaved) return;
    event.preventDefault();
    setDiscardAction('navigate');
  }

  function confirmDiscardAction() {
    const action = discardAction;
    setDiscardAction(null);
    if (action === 'close') {
      resetEditDraft();
      setEditing(false);
    } else if (action === 'navigate') {
      allowNavigationRef.current = true;
      router.push(backHref);
    }
  }

  function toggleComposer(assignmentId: string, composerKind: ReviewerActionKind, defaultPoints?: string) {
    if (activeComposer?.assignmentId === assignmentId && activeComposer.kind === composerKind) {
      setActiveComposer(null);
      return;
    }
    setActiveComposer({ assignmentId, kind: composerKind });
    setReviewText('');
    setReviewNoteText('');
    setScoreReason('');
    if (defaultPoints) setScorePoints(defaultPoints);
  }

  const headerStatusTone = stateTone(state, detail.task.overdue);
  const prio = priorityLabel(detail.task.priority, t);
  const safeReferenceUrl = detail.task.reference ? safeExternalUrl(detail.task.reference.value) : null;
  const totalTaskScoreImpact = useMemo(() => {
    if (kind === 'member') return detail.task.scoreImpact;
    if (detail.scoreEvents.length > 0) {
      return detail.scoreEvents.reduce((acc, ev) => acc + ev.points, 0);
    }
    return detail.task.scoreImpact;
  }, [kind, detail.scoreEvents, detail.task.scoreImpact]);

  function renderPersonPill(person: TaskPerson, badge?: string) {
    const href = canFilterByMember ? memberFilterHref(backHref, person.memberId) : null;
    const inner = (
      <>
        <AvatarCircle name={person.name} avatarUrl={person.avatarUrl} size={22} />
        <span className="ph-td-person-name">{person.name}</span>
        {person.role && <span className="ph-td-person-role">{roleLabel(person.role, t)}</span>}
        {badge && <span className="ph-td-person-badge">{badge}</span>}
      </>
    );
    if (href) {
      return (
        <Link
          key={person.id}
          href={href}
          className="ph-td-person-pill ph-td-person-link"
          data-testid={person.memberId !== null ? `detail-member-link-${person.memberId}` : undefined}
          title={t(`عرض مهام ${person.name} فقط`, `Filter tasks to ${person.name} only`)}
        >
          {inner}
        </Link>
      );
    }
    return (
      <span key={person.id} className="ph-td-person-pill">
        {inner}
      </span>
    );
  }

  return (
    <div className="ph-page ph-td-root" data-testid="task-detail" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      {/* ================================================================= */}
      {/* FOCUSED TASK HEADER                                               */}
      {/* ================================================================= */}
      <header className="ph-card ph-td-header">
        <div className="ph-td-header-top">
          <Link href={backHref} onClick={handleBackNavigation} className="ph-td-back-link">
            {locale === 'ar' ? <ArrowRight size={15} aria-hidden="true" /> : <ArrowLeft size={15} aria-hidden="true" />}
            <span>{t('العودة إلى مساحة المهام', 'Back to Tasks Workspace')}</span>
          </Link>
          <div className="ph-td-header-actions">
            {detail.task.source === 'legacy' && (
              <span className="ph-badge" data-tone="info" data-testid="task-detail-source-legacy">
                {t('سجل سابق', 'Legacy')} · {detail.task.taskId}
              </span>
            )}
            {canEdit && (
              <button
                type="button"
                className="ph-btn-secondary"
                data-testid="action-edit-task"
                onClick={() => (editing ? closeEditor() : setEditing(true))}
              >
                <Pencil size={14} aria-hidden="true" />
                {editing ? t('إغلاق التحرير', 'Close Editor') : t('تعديل المهمة', 'Edit Task')}
              </button>
            )}
          </div>
        </div>

        <div className="ph-td-title-block">
          <h1 className="ph-td-title">{detail.task.title}</h1>
          <div className="ph-td-badges">
            {collaboratorOnlyView ? (
              <span className="ph-badge" data-tone="primary" data-testid="task-collaborator-view">
                {t('متعاون · عرض فقط', 'Collaborator · View Only')}
              </span>
            ) : (
              <span className="ph-badge" data-tone={headerStatusTone} data-testid="task-detail-status">
                {stateLabel(state, t)}
              </span>
            )}
            {detail.task.overdue && state !== 'approved' && state !== 'rejected' && (
              <span className="ph-badge" data-tone="danger">
                <AlertTriangle size={12} aria-hidden="true" />
                {t('متأخرة', 'Overdue')}
              </span>
            )}
            <span className="ph-badge" data-tone={prio.tone}>
              {t('الأولوية:', 'Priority:')} {prio.label}
            </span>
            {detail.task.deadline && (
              <span className="ph-badge" data-tone={detail.task.overdue ? 'danger' : undefined}>
                <CalendarClock size={13} aria-hidden="true" />
                {formatCairo(detail.task.deadline, locale)}
              </span>
            )}
            {detail.task.teamName && (
              <span className="ph-badge">
                <Building2 size={13} aria-hidden="true" />
                {detail.task.teamName}
              </span>
            )}
            {detail.task.createdByName && (
              <span className="ph-badge">
                <UserRound size={13} aria-hidden="true" />
                {t('المنشئ:', 'Creator:')} {detail.task.createdByName}
              </span>
            )}
            <span className="ph-badge" data-tone="primary" dir="ltr">
              +{detail.task.points} {t('أساسي', 'base')}
            </span>
            {detail.task.bonus > 0 && (
              <span className="ph-badge" data-tone="success" dir="ltr">
                +{detail.task.bonus} {t('مكافأة', 'bonus')}
              </span>
            )}
            {detail.task.minus > 0 && (
              <span className="ph-badge" data-tone="danger" dir="ltr">
                −{detail.task.minus} {t('خصم', 'minus')}
              </span>
            )}
            <span
              className="ph-badge"
              data-tone={totalTaskScoreImpact < 0 ? 'danger' : totalTaskScoreImpact > 0 ? 'success' : 'neutral'}
              data-testid="task-detail-score-impact"
            >
              <Award size={13} aria-hidden="true" />
              <span dir="ltr">
                {totalTaskScoreImpact > 0 ? '+' : ''}
                {totalTaskScoreImpact} pts
              </span>
            </span>
          </div>
        </div>

        {/* Header People Summary Strip (Assignees, Collaborators, Reviewers) */}
        <div className="ph-td-header-people">
          {detail.task.assignedMembers.length > 0 && (
            <div className="ph-td-hp-group">
              <span className="ph-td-hp-label">{t('المكلّفون', 'Assigned')} ({detail.task.assignedMembers.length})</span>
              <div className="ph-td-hp-list">
                {detail.task.assignedMembers.map((person) => {
                  const personAssignment = displayedAssignments.find((a) => a.memberId === person.memberId);
                  return renderPersonPill(person, personAssignment ? stateLabel(personAssignment.state, t) : undefined);
                })}
              </div>
            </div>
          )}
          {detail.task.collaborators.length > 0 && (
            <div className="ph-td-hp-group">
              <span className="ph-td-hp-label">{t('متعاونون', 'Collaborators')}</span>
              <div className="ph-td-hp-list">
                {detail.task.collaborators.map((person) => renderPersonPill(person))}
              </div>
            </div>
          )}
          {detail.task.reviewers.length > 0 && (
            <div className="ph-td-hp-group">
              <span className="ph-td-hp-label">{t('المراجعون', 'Reviewers')}</span>
              <div className="ph-td-hp-list">
                {detail.task.reviewers.map((person) => renderPersonPill(person))}
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Action Feedback Alert */}
      {feedback && (
        <div className="ph-alert" data-tone={feedback.tone} role="status" data-testid="task-action-feedback">
          {feedback.text}
        </div>
      )}

      {/* Read-Only Legacy Notice */}
      {!detail.task.actionable && detail.task.source === 'legacy' && (
        <div className="ph-alert" data-tone="info" data-testid="legacy-task-readonly">
          <AlertCircle size={16} aria-hidden="true" />
          <span>
            {t(
              'هذه مهمة محفوظة من السجل السابق (public.tasks) للعرض والفحص فقط؛ تم الحفاظ على معرفها الأصلي وتاريخها دون تعديل النقاط التاريخية.',
              'This preserved historical task from public.tasks is read-only. Its original task ID, assignees, deadline, and tracking history remain intact without altering historical scores.',
            )}
          </span>
        </div>
      )}

      {/* Inline Edit Task Panel (No Stacked Modals) */}
      {editing && canEdit && (
        <form onSubmit={handleEditTask} className="ph-card ph-td-edit-panel" data-testid="task-edit-form">
          <div className="ph-card-head">
            <h2 className="ph-card-title">{t('تحرير تفاصيل المهمة', 'Edit Task Details')}</h2>
            {unsaved && <span className="ph-badge" data-tone="warning">{t('تغييرات غير محفوظة', 'Unsaved changes')}</span>}
          </div>
          <div className="ph-ws-form-grid">
            <label className="ph-label ph-ws-span-2">
              <span>{t('العنوان', 'Title')}</span>
              <input className="ph-input" value={editTitle} maxLength={200} onChange={(e) => setEditTitle(e.target.value)} required />
            </label>
            <label className="ph-label">
              <span>{t('النقاط الأساسية', 'Base points')}</span>
              <input className="ph-input" type="number" min={0} max={50} value={editPoints} onChange={(e) => setEditPoints(e.target.value)} required />
            </label>
            <label className="ph-label">
              <span>{t('الأولوية', 'Priority')}</span>
              <select className="ph-select" value={editPriority} onChange={(e) => setEditPriority(e.target.value as TaskPriority)}>
                <option value="low">{t('منخفضة', 'Low')}</option>
                <option value="normal">{t('عادية', 'Normal')}</option>
                <option value="high">{t('عالية', 'High')}</option>
                <option value="urgent">{t('عاجلة', 'Urgent')}</option>
              </select>
            </label>
            <label className="ph-label">
              <span>{t('التصنيف', 'Category')}</span>
              <input className="ph-input" value={editCategory} maxLength={80} onChange={(e) => setEditCategory(e.target.value)} required />
            </label>
            <label className="ph-label">
              <span>{t('سياسة المكافأة (+)', 'Bonus policy (+)')}</span>
              <input className="ph-input" type="number" min={0} max={50} value={editBonus} onChange={(e) => setEditBonus(e.target.value)} />
            </label>
            <label className="ph-label">
              <span>{t('سياسة الخصم عند الرفض (−)', 'Minus on rejection (−)')}</span>
              <input className="ph-input" type="number" min={0} max={50} value={editMinus} onChange={(e) => setEditMinus(e.target.value)} />
            </label>
            <label className="ph-label">
              <span>{t('موعد نهائي جديد بتوقيت القاهرة', 'New Cairo deadline')}</span>
              <input
                className="ph-input"
                type="datetime-local"
                value={editDeadline}
                onChange={(e) => {
                  setEditDeadline(e.target.value);
                  setClearDeadline(false);
                }}
              />
            </label>
            <label className="ph-label" style={{ alignSelf: 'end' }}>
              <span>{t('الموعد الحالي', 'Current deadline')}</span>
              <span className="ph-inline-choice">
                <input
                  type="checkbox"
                  checked={clearDeadline}
                  onChange={(e) => {
                    setClearDeadline(e.target.checked);
                    setEditDeadline('');
                  }}
                />
                {t('إزالة الموعد النهائي', 'Clear deadline')}
              </span>
            </label>
            {kind === 'admin' && targets.teams.length > 0 && (
              <label className="ph-label">
                <span>{t('الفريق', 'Team')}</span>
                <select className="ph-select" value={editTeamId} onChange={(e) => setEditTeamId(e.target.value)}>
                  <option value="">{t('عام / بدون فريق', 'General / No team')}</option>
                  {targets.teams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <label className="ph-label">
            <span>{t('الوصف والتعليمات', 'Description & Instructions')}</span>
            <textarea className="ph-textarea" value={editDesc} maxLength={10000} onChange={(e) => setEditDesc(e.target.value)} />
          </label>
          <div className="ph-ws-form-grid">
            <label className="ph-label">
              <span>{t('مرجع اختياري', 'Optional Reference Type')}</span>
              <select
                className="ph-select"
                value={editReferenceType}
                onChange={(e) => setEditReferenceType(e.target.value as TaskReferenceType | '')}
              >
                <option value="">{t('بدون مرجع', 'No reference')}</option>
                <option value="url">URL</option>
                <option value="github">GitHub Issue / PR</option>
                <option value="figma">Figma</option>
                <option value="document">{t('مستند', 'Document Link')}</option>
                <option value="file">{t('رابط ملف / صورة خارجي', 'External File / Image Link')}</option>
                <option value="text">{t('ملاحظة نصية', 'Text Note')}</option>
              </select>
            </label>
            <label className="ph-label">
              <span>{t('الرابط أو النص', 'Reference URL or text')}</span>
              <input
                className="ph-input"
                value={editReferenceValue}
                maxLength={
                  ['url', 'github', 'figma'].includes(editReferenceType) ||
                  (['document', 'file'].includes(editReferenceType) && Boolean(safeExternalUrl(editReferenceValue)))
                    ? 2048
                    : 1000
                }
                disabled={!editReferenceType}
                onChange={(e) => setEditReferenceValue(e.target.value)}
              />
            </label>
            <label className="ph-label">
              <span>{t('اسم المرجع', 'Reference label')}</span>
              <input
                className="ph-input"
                value={editReferenceLabel}
                maxLength={120}
                disabled={!editReferenceType}
                onChange={(e) => setEditReferenceLabel(e.target.value)}
              />
            </label>
          </div>
          <div className="ph-ws-pickers">
            <fieldset className="ph-task-picker-fieldset">
              <legend>
                {t('الأعضاء المكلّفون', 'Assignees')} ({editMemberIds.length})
              </legend>
              {targets.members.length === 0 ? (
                <span>{t('جارٍ تحميل الأعضاء…', 'Loading members…')}</span>
              ) : (
                targets.members.map((member) => (
                  <label key={member.id}>
                    <input
                      type="checkbox"
                      checked={editMemberIds.includes(member.id)}
                      onChange={(e) =>
                        setEditMemberIds((prev) => (e.target.checked ? [...prev, member.id] : prev.filter((id) => id !== member.id)))
                      }
                    />
                    {member.name}
                  </label>
                ))
              )}
            </fieldset>
            <fieldset className="ph-task-picker-fieldset">
              <legend>{t('المتعاونون', 'Collaborators')}</legend>
              {targets.members.map((member) => (
                <label key={member.id}>
                  <input
                    type="checkbox"
                    checked={editCollaboratorIds.includes(member.id)}
                    onChange={(e) =>
                      setEditCollaboratorIds((prev) => (e.target.checked ? [...prev, member.id] : prev.filter((id) => id !== member.id)))
                    }
                  />
                  {member.name}
                </label>
              ))}
            </fieldset>
            <fieldset className="ph-task-picker-fieldset">
              <legend>{t('المراجعون المعتمدون', 'Authorized Reviewers')}</legend>
              {targets.reviewers.map((reviewer) => (
                <label key={reviewer.id}>
                  <input
                    type="checkbox"
                    checked={editReviewerIds.includes(reviewer.id)}
                    onChange={(e) =>
                      setEditReviewerIds((prev) => (e.target.checked ? [...prev, reviewer.id] : prev.filter((id) => id !== reviewer.id)))
                    }
                  />
                  {reviewer.name} <small>{reviewer.role}</small>
                </label>
              ))}
            </fieldset>
          </div>
          <div className="ph-task-edit-footer">
            <span>
              {t(
                `الإصدار ${detail.task.editVersion} · يسجل الخادم القيم السابقة والجديدة تلقائيًا.`,
                `Version ${detail.task.editVersion} · every edit is audited with before/after values.`,
              )}
            </span>
            <div className="ph-action-buttons">
              <button type="button" className="ph-btn-secondary" onClick={closeEditor}>
                {t('إلغاء', 'Cancel')}
              </button>
              <button type="submit" className="ph-btn-primary" disabled={busy || !unsaved}>
                {busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ التغييرات', 'Save changes')}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ================================================================= */}
      {/* MEMBER WORKSPACE: REQUESTED CHANGES BANNER & SUBMISSION WORKBENCH */}
      {/* ================================================================= */}
      {kind === 'member' && latestReview && ['changes_requested', 'revision_requested', 'rejected', 'approved'].includes(state) && (
        <div
          className="ph-alert ph-td-review-banner"
          data-tone={state === 'approved' ? 'success' : state === 'rejected' ? 'danger' : 'warning'}
          data-testid="task-review-result-banner"
        >
          <ShieldCheck size={18} aria-hidden="true" />
          <div style={{ flex: 1 }}>
            <strong>
              {state === 'approved'
                ? t('نتيجة المراجعة: معتمدة', 'Review result: Approved')
                : state === 'rejected'
                  ? t('نتيجة المراجعة: مرفوضة', 'Review result: Rejected')
                  : t('تعديلات مطلوبة قبل الاعتماد — يمكنك تعديل تسليمك وإعادة الإرسال', 'Changes Requested — review the feedback below and resubmit')}
            </strong>
            {latestReview.feedback && <p style={{ margin: '5px 0 0', fontSize: 13.5 }}>{latestReview.feedback}</p>}
            <small style={{ display: 'block', marginTop: 5, opacity: 0.85 }}>
              {latestReview.reviewerName ?? t('مراجع', 'Reviewer')}
              {latestReview.reviewerRole ? ` (${roleLabel(latestReview.reviewerRole, t)})` : ''} ·{' '}
              {formatCairo(latestReview.reviewedAt, locale)}
            </small>
          </div>
        </div>
      )}

      {kind === 'member' && (canStartOrResume || canSubmit) && (
        <section className="ph-card ph-td-member-workbench" data-testid="member-action-workbench">
          <div className="ph-card-head">
            <div>
              <h2 className="ph-card-title">
                {state === 'changes_requested' || state === 'revision_requested'
                  ? t('تحديث وإعادة التسليم', 'Update & Resubmit Work')
                  : t('تنفيذ وتسليم المهمة', 'Work & Submit Deliverable')}
              </h2>
              <p className="ph-task-history-meta" style={{ marginTop: 2 }}>
                {detail.submissions.length > 0
                  ? t(
                      `لديك ${detail.submissions.length} تسليم سابق محفوظ في السجل — إعادة التسليم تُضيف محاولة جديدة دون حذف السجل السابق.`,
                      `${detail.submissions.length} previous submission(s) are preserved in history — resubmitting appends a new version.`,
                    )
                  : t('أرفق رابط العمل أو ملخصًا واضحًا لما أنجزته.', 'Attach your deliverable link and a concise summary of what you completed.')}
              </p>
            </div>
            {canStartOrResume && (
              <button
                type="button"
                className="ph-btn-secondary"
                data-testid="action-start-task"
                disabled={busy}
                onClick={() =>
                  sendTaskCommand(
                    {
                      action: 'start',
                      assignmentId: detail.assignment.id,
                      expectedVersion: detail.assignment.version,
                    },
                    t('تم تحديث الحالة إلى قيد التنفيذ.', 'Status updated to In Progress.'),
                    detail.assignment.version,
                  )
                }
              >
                <Play size={14} aria-hidden="true" />
                {state === 'assigned' ? t('بدء العمل', 'Start Work') : t('استئناف العمل', 'Resume Work')}
              </button>
            )}
          </div>

          {canSubmit && (
            <form
              className="ph-td-submit-form"
              data-testid="member-submit-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!note.trim() && !url.trim()) {
                  setFeedback({ tone: 'danger', text: t('أضف ملخصًا أو رابطًا للتسليم.', 'Add submission notes or a deliverable URL.') });
                  return;
                }
                sendTaskCommand(
                  {
                    action: 'submit',
                    assignmentId: detail.assignment.id,
                    expectedVersion: detail.assignment.version,
                    note: note.trim(),
                    url: url.trim() || null,
                  },
                  detail.submissions.length > 0
                    ? t('تم إرسال إعادة التسليم للمراجعة مع حفظ المحاولات السابقة.', 'Resubmitted for review; previous attempts remain in history.')
                    : t('تم إرسال التسليم للمراجعة.', 'Submitted for review.'),
                  detail.assignment.version,
                );
              }}
            >
              <div className="ph-ws-form-grid">
                <label className="ph-label">
                  <span>{t('رابط التسليم (GitHub / Figma / URL)', 'Submission Link (GitHub / Figma / URL)')}</span>
                  <input
                    className="ph-input"
                    data-testid="member-submit-url"
                    type="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    maxLength={2048}
                    placeholder="https://github.com/..."
                  />
                </label>
                <label className="ph-label">
                  <span>{t('ملاحظة التسليم', 'Submission Note')}</span>
                  <textarea
                    className="ph-textarea"
                    data-testid="member-submit-note"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={2000}
                    placeholder={
                      state === 'changes_requested' || state === 'revision_requested'
                        ? t('اشرح التعديلات التي نفّذتها استجابةً لملاحظات المراجع…', 'Describe what you updated to address the reviewer feedback…')
                        : t('لخّص ما أنجزته في هذا التسليم…', 'Summarize what you delivered…')
                    }
                  />
                </label>
              </div>
              <div className="ph-action-buttons">
                <button
                  type="submit"
                  className="ph-btn-primary"
                  data-testid="action-submit-task"
                  disabled={busy || (!note.trim() && !url.trim())}
                >
                  <Send size={15} aria-hidden="true" />
                  {busy
                    ? t('جارٍ الإرسال…', 'Submitting…')
                    : state === 'changes_requested' || state === 'revision_requested'
                      ? t('إعادة التسليم للمراجعة', 'Resubmit for Review')
                      : t('إرسال التسليم للمراجعة', 'Submit for Review')}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* ================================================================= */}
      {/* SECTION 1 (OVERVIEW) & SECTION 2 (OPTIONAL REFERENCE) + SECTION 3 (PEOPLE) */}
      {/* ================================================================= */}
      <div className="ph-td-top-grid">
        <section className="ph-card ph-td-section" data-testid="task-section-overview">
          <div className="ph-card-head">
            <h2 className="ph-card-title">
              <FileText size={16} aria-hidden="true" />
              {t('نظرة عامة وتعليمات المهمة', 'Overview & Instructions')}
            </h2>
            {detail.task.category && <span className="ph-badge">{detail.task.category}</span>}
          </div>
          <p className="ph-td-description">
            {detail.task.description?.trim()
              ? detail.task.description
              : t('لا توجد تعليمات نصية إضافية لهذه المهمة.', 'No additional written instructions provided for this task.')}
          </p>

          {/* Reviewer At-a-Glance Per-Person Completion Strip */}
          {breakdown.total > 0 && (
            <div className="ph-td-progress-box">
              <div className="ph-ws-card-progress-head">
                <span>
                  {t('التقدم الفردي للمكلّفين', 'Per-Person Completion')} ({breakdown.approved}/{breakdown.total}{' '}
                  {t('معتمدة', 'approved')})
                </span>
                <strong>{detail.task.progress}%</strong>
              </div>
              <div className="ph-progress-track">
                <div className="ph-progress-fill" style={{ width: `${detail.task.progress}%` }} />
              </div>
              <div className="ph-td-breakdown-pills">
                <span className="ph-td-bpill" data-tone="warning">
                  {breakdown.waitingReview} {t('بانتظار/تحت المراجعة', 'awaiting / under review')}
                </span>
                <span className="ph-td-bpill" data-tone="neutral">
                  {breakdown.notSubmitted} {t('لم يسلّموا', 'not submitted')}
                </span>
                <span className="ph-td-bpill" data-tone="success">
                  {breakdown.approved} {t('معتمدون', 'approved')}
                </span>
                <span className="ph-td-bpill" data-tone="danger">
                  {breakdown.changesRequested} {t('يحتاجون إعادة تسليم', 'need resubmit')}
                </span>
                {breakdown.rejected > 0 && (
                  <span className="ph-td-bpill" data-tone="danger">
                    {breakdown.rejected} {t('مرفوضون', 'rejected')}
                  </span>
                )}
                {breakdown.late > 0 && (
                  <span className="ph-td-bpill" data-tone="danger">
                    {breakdown.late} {t('متأخرون', 'late')}
                  </span>
                )}
              </div>
            </div>
          )}

          <dl className="ph-td-meta-grid">
            <div>
              <dt>{t('الموعد النهائي (القاهرة)', 'Deadline (Cairo)')}</dt>
              <dd>{detail.task.deadline ? formatCairo(detail.task.deadline, locale) : t('بدون موعد', 'No deadline')}</dd>
            </div>
            <div>
              <dt>{t('آخر تحديث', 'Last Updated')}</dt>
              <dd>{formatCairo(detail.task.taskUpdatedAt ?? detail.task.updatedAt, locale)}</dd>
            </div>
            <div>
              <dt>{t('سياسة النقاط', 'Scoring Policy')}</dt>
              <dd dir="ltr">
                +{detail.task.points} base · +{detail.task.bonus} bonus · −{detail.task.minus} minus
              </dd>
            </div>
            <div>
              <dt>{t('إصدار المهمة', 'Task Version')}</dt>
              <dd>v{detail.task.editVersion}</dd>
            </div>
          </dl>
        </section>

        <div className="ph-td-side-stack">
          {/* SECTION 2: OPTIONAL REFERENCE */}
          <section className="ph-card ph-td-section" data-testid="task-reference">
            <div className="ph-card-head">
              <h2 className="ph-card-title">
                <Link2 size={16} aria-hidden="true" />
                {t('المرجع الاختياري', 'Optional Reference')}
              </h2>
              <span className="ph-badge">{detail.task.reference ? detail.task.reference.type : t('اختياري', 'Optional')}</span>
            </div>
            {detail.task.reference ? (
              <div className="ph-task-reference-detail">
                {detail.task.reference.label && <strong style={{ fontSize: 13.5 }}>{detail.task.reference.label}</strong>}
                {safeReferenceUrl ? (
                  <a href={safeReferenceUrl} target="_blank" rel="noopener noreferrer" className="ph-td-ref-link">
                    <span dir="ltr">{detail.task.reference.value}</span>
                    <ExternalLink size={14} aria-hidden="true" />
                  </a>
                ) : (
                  <p>{detail.task.reference.value}</p>
                )}
              </div>
            ) : (
              <p className="ph-task-empty-label" style={{ margin: 0 }}>
                {t('لم يُرفق مرجع لهذه المهمة (حقل اختياري).', 'No reference attached to this task (optional).')}
              </p>
            )}
          </section>

          {/* SECTION 3: PEOPLE */}
          <section className="ph-card ph-td-section" data-testid="task-detail-people">
            <div className="ph-card-head">
              <h2 className="ph-card-title">
                <Users size={16} aria-hidden="true" />
                {t('الأشخاص والأدوار', 'People & Roles')}
              </h2>
              {canFilterByMember && (
                <span className="ph-task-history-meta" style={{ margin: 0 }}>
                  {t('اضغط على أي عضو لفلترة مهامه', 'Click a member to view only their tasks')}
                </span>
              )}
            </div>
            <div className="ph-td-people-rows">
              {detail.task.createdByName && (
                <div className="ph-td-people-row">
                  <span className="ph-td-people-key">{t('أنشأها', 'Creator')}</span>
                  <span className="ph-td-people-val">{detail.task.createdByName}</span>
                </div>
              )}
              <div className="ph-td-people-row">
                <span className="ph-td-people-key">{t('الفريق', 'Team')}</span>
                <span className="ph-td-people-val">{detail.task.teamName ?? t('عام', 'General')}</span>
              </div>
              <div className="ph-td-people-row">
                <span className="ph-td-people-key">{t('المكلّفون', 'Assigned')}</span>
                <div className="ph-td-hp-list">
                  {detail.task.assignedMembers.length > 0
                    ? detail.task.assignedMembers.map((p) => renderPersonPill(p))
                    : <span className="ph-task-empty-label">—</span>}
                </div>
              </div>
              <div className="ph-td-people-row">
                <span className="ph-td-people-key">{t('المتعاونون', 'Collaborators')}</span>
                <div className="ph-td-hp-list">
                  {detail.task.collaborators.length > 0
                    ? detail.task.collaborators.map((p) => renderPersonPill(p))
                    : <span className="ph-task-empty-label">{t('لا يوجد', 'None')}</span>}
                </div>
              </div>
              <div className="ph-td-people-row">
                <span className="ph-td-people-key">{t('المراجعون', 'Reviewers')}</span>
                <div className="ph-td-hp-list">
                  {detail.task.reviewers.length > 0
                    ? detail.task.reviewers.map((p) => renderPersonPill(p))
                    : <span className="ph-task-empty-label">{t('أي مراجع مخوّل', 'Any authorized reviewer')}</span>}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* ================================================================= */}
      {/* SECTION 4 & 5: PER-PERSON SUBMISSIONS MATRIX & INLINE REVIEW CONTROLS */}
      {/* ================================================================= */}
      <section className="ph-card ph-td-section" data-testid="task-submissions-section">
        <div className="ph-card-head">
          <div>
            <h2 className="ph-card-title">
              <ShieldCheck size={17} aria-hidden="true" />
              {isAuthorizedReviewer
                ? t('حالة التسليمات والمراجعة لكل عضو على حدة', 'Per-Person Submissions & Review Controls')
                : t('حالة التسليم والمراجعة', 'Submission & Review Status')}
            </h2>
            <p className="ph-task-history-meta" style={{ marginTop: 2 }}>
              {isAuthorizedReviewer
                ? t(
                    'كل عضو مكلّف له بطاقة مستقلة بحالته ورابط تسليمه وملاحظاته وأثر نقاطه وأزرار المراجعة المباشرة.',
                    'Every assigned person has an independent submission state, review status, score impact, and inline review controls.',
                  )
                : t('يعرض أحدث تسليم وحالة المراجعة وأثر النقاط والمحاولات السابقة.', 'Shows latest submission, review status, score impact, and prior attempts.')}
            </p>
          </div>
          <span className="ph-badge" data-tone="primary">
            {displayedAssignments.length} {t('مكلّف', displayedAssignments.length === 1 ? 'assignee' : 'assignees')}
          </span>
        </div>

        <div className="ph-td-people-matrix" data-testid={isAuthorizedReviewer ? 'task-review-controls' : undefined}>
          {displayedAssignments.map((assignment) => {
            const personName = assignment.memberName ?? `#${assignment.memberId ?? ''}`;
            const personHref = canFilterByMember ? memberFilterHref(backHref, assignment.memberId) : null;
            const subs = perAssignmentData.subsByAssignment.get(assignment.assignmentId) ?? [];
            const revs = perAssignmentData.reviewsByAssignment.get(assignment.assignmentId) ?? [];
            const reviewNotes = perAssignmentData.notesByAssignment.get(assignment.assignmentId) ?? [];
            const scoreList = perAssignmentData.scoresByAssignment.get(assignment.assignmentId) ?? [];

            const latestSub = subs.length > 0 ? subs[subs.length - 1] : null;
            const latestRev = revs.length > 0 ? revs[revs.length - 1] : null;
            const latestNoteEvent = reviewNotes.length > 0 ? reviewNotes[reviewNotes.length - 1] : null;

            const effectiveSubId = assignment.latestSubmissionId ?? latestSub?.id ?? (assignment.assignmentId === detail.assignment.id ? detail.latestSubmissionId : null);
            const effectiveSubUrl = safeExternalUrl(latestSub?.url ?? assignment.submissionUrl);
            const effectiveSubNote = latestSub?.note || assignment.note || null;
            const effectiveSubTime = latestSub?.submittedAt ?? (subs.length > 0 || assignment.submissionUrl || assignment.note ? assignment.updatedAt : null);
            const effectiveVersion = assignment.version ?? (assignment.assignmentId === detail.assignment.id ? detail.assignment.version : 1);

            const bonusSum = scoreList.filter((ev) => ev.kind === 'bonus').reduce((acc, ev) => acc + ev.points, 0);
            const minusSum = scoreList.filter((ev) => ev.kind === 'minus' || ev.kind === 'task_rejected').reduce((acc, ev) => acc + Math.abs(ev.points), 0);
            const netImpact = scoreList.length > 0 ? scoreList.reduce((acc, ev) => acc + ev.points, 0) : assignment.scoreImpact;
            const approvalAward = detail.task.points + detail.task.bonus;
            const projectedApprovalTotal = netImpact + approvalAward;

            const assignTone = stateTone(assignment.state, assignment.overdue);
            const subStatus = submissionStatusLabel(assignment, subs.length, t);
            const revStatus = reviewStatusLabel(assignment, latestRev, t);

            const personCanStartReview = isAuthorizedReviewer && assignment.actionable && assignment.state === 'submitted';
            const personCanDecide =
              isAuthorizedReviewer &&
              assignment.actionable &&
              (assignment.state === 'submitted' || assignment.state === 'under_review') &&
              Boolean(effectiveSubId);
            const personCanNoteOrScore = isAuthorizedReviewer && assignment.actionable && assignment.state !== 'cancelled';

            const isFocusedComposer = activeComposer?.assignmentId === assignment.assignmentId ? activeComposer.kind : null;
            const cardTestId = `person-submission-card-${assignment.memberId ?? assignment.assignmentId}`;
            const roleTeamLabel = [
              roleLabel(assignment.memberRole ?? 'member', t),
              detail.task.teamName ?? t('عام', 'General'),
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <article
                key={assignment.key}
                className="ph-td-person-card"
                data-testid={cardTestId}
                data-assignment-state={assignment.state}
                data-active={assignment.assignmentId === detail.assignment.id ? 'true' : 'false'}
              >
                {/* Top Identity + Assignment Status + Score Impact */}
                <div className="ph-td-pc-head">
                  <div className="ph-td-pc-identity">
                    <AvatarCircle name={personName} avatarUrl={assignment.memberAvatarUrl} size={40} />
                    <div>
                      <div className="ph-td-pc-name-row">
                        {personHref ? (
                          <Link
                            href={personHref}
                            className="ph-td-pc-name-link"
                            data-testid={`person-card-member-link-${assignment.memberId}`}
                          >
                            {personName}
                          </Link>
                        ) : (
                          <strong className="ph-td-pc-name">{personName}</strong>
                        )}
                        <span className="ph-td-pc-role">{roleTeamLabel}</span>
                      </div>
                      <div className="ph-td-pc-badges">
                        <span className="ph-badge" data-tone={assignTone} data-testid="person-assignment-status">
                          {stateLabel(assignment.state, t)}
                        </span>
                        {assignment.overdue && assignment.state !== 'approved' && assignment.state !== 'rejected' && (
                          <span className="ph-badge" data-tone="danger" data-testid="person-overdue-badge">
                            <AlertTriangle size={12} aria-hidden="true" />
                            {t('متأخر', 'Overdue')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="ph-td-pc-score" data-testid="person-score-impact">
                    <span className="ph-td-pc-score-label">{t('أثر النقاط', 'Score Impact')}</span>
                    <strong
                      className="ph-td-pc-score-val"
                      data-tone={netImpact > 0 ? 'success' : netImpact < 0 ? 'danger' : 'neutral'}
                      dir="ltr"
                    >
                      {netImpact > 0 ? '+' : ''}
                      {netImpact} pts
                    </strong>
                    <small dir="ltr">
                      {t('مكافأة', 'Bonus')} +{bonusSum} · {t('خصم', 'Minus')} −{minusSum}
                    </small>
                  </div>
                </div>

                {/* Structured 12-Field Per-Person Details Grid */}
                <dl className="ph-td-pc-fields">
                  <div className="ph-td-pc-field">
                    <dt>{t('حالة التسليم', 'Submission Status')}</dt>
                    <dd>
                      <span className="ph-badge" data-tone={subStatus.tone} data-testid="person-submission-status">
                        {subStatus.label}
                      </span>
                    </dd>
                  </div>

                  <div className="ph-td-pc-field">
                    <dt>{t('وقت التسليم (القاهرة)', 'Submitted Time (Cairo)')}</dt>
                    <dd data-testid="person-submitted-time">
                      {effectiveSubTime ? formatCairo(effectiveSubTime, locale) : t('لم يُسلَّم', 'Not submitted')}
                    </dd>
                  </div>

                  <div className="ph-td-pc-field">
                    <dt>{t('رابط التسليم', 'Submission Link')}</dt>
                    <dd data-testid="person-submission-link">
                      {effectiveSubUrl ? (
                        <a href={effectiveSubUrl} target="_blank" rel="noopener noreferrer" className="ph-td-ref-link">
                          <ExternalLink size={13} aria-hidden="true" />
                          <span>{t('فتح رابط التسليم', 'Open submission link')}</span>
                        </a>
                      ) : (
                        <span className="ph-task-empty-label">—</span>
                      )}
                    </dd>
                  </div>

                  <div className="ph-td-pc-field">
                    <dt>{t('حالة المراجعة', 'Review Status')}</dt>
                    <dd>
                      <span className="ph-badge" data-tone={revStatus.tone} data-testid="person-review-status">
                        {revStatus.label}
                      </span>
                    </dd>
                  </div>

                  <div className="ph-td-pc-field">
                    <dt>{t('المراجع', 'Reviewer')}</dt>
                    <dd data-testid="person-reviewer">
                      {latestRev?.reviewerName
                        ? `${latestRev.reviewerName}${latestRev.reviewerRole ? ` · ${roleLabel(latestRev.reviewerRole, t)}` : ''}`
                        : latestNoteEvent?.actorName
                          ? `${latestNoteEvent.actorName}${latestNoteEvent.actorRole ? ` · ${roleLabel(latestNoteEvent.actorRole, t)}` : ''}`
                          : detail.task.reviewers.length > 0
                            ? detail.task.reviewers.map((r) => r.name).join(', ')
                            : '—'}
                    </dd>
                  </div>

                  <div className="ph-td-pc-field ph-td-pc-field-wide">
                    <dt>{t('ملاحظة التسليم', 'Submission Note')}</dt>
                    <dd data-testid="person-submission-note">
                      {effectiveSubNote ?? <span className="ph-task-empty-label">{t('لا توجد ملاحظة تسليم بعد.', 'No submission note yet.')}</span>}
                    </dd>
                  </div>

                  <div className="ph-td-pc-field ph-td-pc-field-wide">
                    <dt>{t('ملاحظة المراجعة', 'Review Note')}</dt>
                    <dd data-testid="person-review-note">
                      {latestRev?.feedback || latestNoteEvent?.detail ? (
                        <div className="ph-td-pc-notes-stack">
                          {latestRev?.feedback && <p>{latestRev.feedback}</p>}
                          {latestNoteEvent?.detail && latestNoteEvent.detail !== latestRev?.feedback && (
                            <p className="ph-td-pc-secondary-note">
                              <strong>{t('ملاحظة مراجع:', 'Note:')}</strong> {latestNoteEvent.detail}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="ph-task-empty-label">{t('لا توجد ملاحظات مراجعة بعد.', 'No review notes yet.')}</span>
                      )}
                    </dd>
                  </div>
                </dl>

                {/* Preserved Multi-Attempt Submission & Review Trail */}
                {(subs.length > 1 || revs.length > 1) && (
                  <details className="ph-td-pc-history" open data-testid="person-attempt-history">
                    <summary>
                      {t(
                        `سجل المحاولات والمراجعات السابقة (${subs.length} تسليم · ${revs.length} مراجعة)`,
                        `Submission & Review History (${subs.length} submissions · ${revs.length} reviews)`,
                      )}
                    </summary>
                    <div className="ph-td-pc-history-grid">
                      <div>
                        <h4>{t('التسليمات', 'Submissions')}</h4>
                        <ul>
                          {subs.map((sub, idx) => (
                            <li key={sub.id}>
                              <strong>
                                {t(`محاولة #${idx + 1}`, `Submission #${idx + 1}`)} · {formatCairo(sub.submittedAt, locale)}
                              </strong>
                              {sub.note && <p>{sub.note}</p>}
                              {safeExternalUrl(sub.url) && (
                                <a href={safeExternalUrl(sub.url) ?? undefined} target="_blank" rel="noopener noreferrer">
                                  <span dir="ltr">{sub.url}</span>
                                </a>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                      {revs.length > 0 && (
                        <div>
                          <h4>{t('المراجعات', 'Reviews')}</h4>
                          <ul>
                            {revs.map((rev, idx) => (
                              <li key={rev.id}>
                                <strong>
                                  #{idx + 1} · {stateLabel(rev.decision, t)} · {rev.reviewerName ?? t('مراجع', 'Reviewer')} ·{' '}
                                  {formatCairo(rev.reviewedAt, locale)}
                                </strong>
                                {rev.feedback && <p>{rev.feedback}</p>}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  </details>
                )}

                {/* REAL INLINE REVIEW CONTROLS FOR THIS PERSON */}
                {isAuthorizedReviewer && assignment.actionable && (
                  <div className="ph-td-pc-controls">
                    <div className="ph-action-buttons">
                      {personCanStartReview && (
                        <button
                          type="button"
                          className="ph-btn-primary"
                          data-testid="action-start-review"
                          disabled={busy}
                          onClick={() =>
                            sendTaskCommand(
                              {
                                action: 'start_review',
                                assignmentId: assignment.assignmentId,
                                expectedVersion: effectiveVersion,
                              },
                              t(
                                `بدأت مراجعة تسليم ${personName} — الحالة الآن تحت المراجعة.`,
                                `Started reviewing ${personName}'s submission — status is now Under Review.`,
                              ),
                              effectiveVersion,
                            )
                          }
                        >
                          <Play size={14} aria-hidden="true" />
                          {t('بدء المراجعة', 'Start Review')}
                        </button>
                      )}

                      {personCanDecide && (
                        <>
                          <button
                            type="button"
                            className="ph-btn-success"
                            data-testid="action-approve"
                            disabled={busy}
                            onClick={() => toggleComposer(assignment.assignmentId, 'approve')}
                          >
                            <CheckCircle2 size={15} aria-hidden="true" />
                            {t('اعتماد', 'Approve')}
                          </button>
                          <button
                            type="button"
                            className="ph-btn-warning"
                            data-testid="action-request-changes"
                            disabled={busy}
                            onClick={() => toggleComposer(assignment.assignmentId, 'changes_requested')}
                          >
                            <RotateCcw size={14} aria-hidden="true" />
                            {t('طلب تعديل', 'Request Changes')}
                          </button>
                          <button
                            type="button"
                            className="ph-btn-danger"
                            data-testid="action-reject"
                            disabled={busy}
                            onClick={() => toggleComposer(assignment.assignmentId, 'reject')}
                          >
                            <XCircle size={15} aria-hidden="true" />
                            {t('رفض', 'Reject')}
                          </button>
                        </>
                      )}

                      {personCanNoteOrScore && (
                        <>
                          <button
                            type="button"
                            className="ph-btn-secondary"
                            data-testid="action-review-note"
                            disabled={busy}
                            onClick={() => toggleComposer(assignment.assignmentId, 'review_note')}
                          >
                            <MessageSquarePlus size={14} aria-hidden="true" />
                            {t('ملاحظة مراجعة', 'Add Review Note')}
                          </button>
                          <button
                            type="button"
                            className="ph-btn-secondary"
                            data-testid="action-add-bonus"
                            disabled={busy}
                            onClick={() => toggleComposer(assignment.assignmentId, 'bonus', '5')}
                          >
                            <PlusCircle size={14} aria-hidden="true" />
                            {t('مكافأة (+)', 'Add Bonus')}
                          </button>
                          <button
                            type="button"
                            className="ph-btn-secondary"
                            data-testid="action-add-minus"
                            disabled={busy}
                            onClick={() => toggleComposer(assignment.assignmentId, 'minus', '2')}
                          >
                            <MinusCircle size={14} aria-hidden="true" />
                            {t('خصم (−)', 'Add Minus')}
                          </button>
                        </>
                      )}
                    </div>

                    {!personCanDecide && !['approved', 'rejected', 'cancelled'].includes(assignment.state) && (
                      <p className="ph-task-history-meta" style={{ margin: '6px 0 0' }}>
                        {t(
                          'أزرار الاعتماد وطلب التعديل والرفض تتفعّل بمجرد إرسال هذا العضو لتسليمه.',
                          'Approve, Request Changes, and Reject unlock once this member submits work.',
                        )}
                      </p>
                    )}

                    {/* INLINE APPROVE / REQUEST CHANGES / REJECT COMPOSER */}
                    {(isFocusedComposer === 'approve' ||
                      isFocusedComposer === 'changes_requested' ||
                      isFocusedComposer === 'reject') &&
                      personCanDecide && (
                        <form
                          className="ph-action-composer ph-td-inline-composer"
                          data-testid={`composer-${isFocusedComposer}`}
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (isFocusedComposer !== 'approve' && !reviewText.trim()) {
                              setFeedback({
                                tone: 'danger',
                                text: t('السبب والملاحظات مطلوبة لهذا القرار.', 'A clear reason/note is required for this decision.'),
                              });
                              return;
                            }
                            if (isFocusedComposer === 'reject') {
                              sendTaskCommand(
                                {
                                  action: 'reject',
                                  assignmentId: assignment.assignmentId,
                                  submissionId: effectiveSubId,
                                  expectedVersion: effectiveVersion,
                                  feedback: reviewText.trim(),
                                },
                                t(
                                  `تم رفض تسليم ${personName} وتسجيل السبب وأثر النقاط.`,
                                  `Rejected ${personName}'s submission with recorded reason and score impact.`,
                                ),
                                effectiveVersion,
                              );
                            } else {
                              sendTaskCommand(
                                {
                                  action: 'review',
                                  assignmentId: assignment.assignmentId,
                                  submissionId: effectiveSubId,
                                  expectedVersion: effectiveVersion,
                                  decision: isFocusedComposer === 'approve' ? 'approved' : 'changes_requested',
                                  feedback: reviewText.trim(),
                                },
                                isFocusedComposer === 'approve'
                                  ? t(`تم اعتماد تسليم ${personName} وتسجيل أثر النقاط.`, `Approved ${personName}'s submission and recorded score impact.`)
                                  : t(`تم طلب تعديلات من ${personName}.`, `Requested changes from ${personName}.`),
                                effectiveVersion,
                              );
                            }
                          }}
                        >
                          {/* MANDATORY FINAL SCORE IMPACT PREVIEW BEFORE APPROVAL CONFIRMATION */}
                          {isFocusedComposer === 'approve' && (
                            <div className="ph-td-score-preview" data-testid="approve-score-preview">
                              <div className="ph-td-sp-head">
                                <Award size={16} aria-hidden="true" />
                                <strong>{t('معاينة أثر النقاط النهائي قبل الاعتماد', 'Final Score Impact Preview Before Confirmation')}</strong>
                              </div>
                              <div className="ph-td-sp-grid">
                                <div>
                                  <span>{t('النقاط الأساسية + مكافأة المهمة', 'Task Base + Policy Bonus')}</span>
                                  <strong dir="ltr">
                                    +{detail.task.points}
                                    {detail.task.bonus > 0 ? ` + ${detail.task.bonus}` : ''} = +{approvalAward} pts
                                  </strong>
                                </div>
                                <div>
                                  <span>{t('التعديلات المسجّلة مسبقًا لهذا العضو', 'Prior Bonus / Minus Recorded')}</span>
                                  <strong dir="ltr">
                                    {netImpact > 0 ? '+' : ''}
                                    {netImpact} pts
                                  </strong>
                                </div>
                                <div className="ph-td-sp-final">
                                  <span>{t('إجمالي أثر هذه المهمة للعضو', 'Projected Final Score Impact')}</span>
                                  <strong dir="ltr">
                                    {projectedApprovalTotal > 0 ? '+' : ''}
                                    {projectedApprovalTotal} pts
                                  </strong>
                                </div>
                              </div>
                            </div>
                          )}

                          {isFocusedComposer === 'reject' && detail.task.minus > 0 && (
                            <div className="ph-td-score-preview" data-tone="danger" data-testid="reject-score-preview">
                              <div className="ph-td-sp-head">
                                <AlertTriangle size={15} aria-hidden="true" />
                                <strong>
                                  {t(
                                    `سيُسجّل خصم رفض −${detail.task.minus} نقطة على ${personName} بعد التأكيد.`,
                                    `Rejection policy will record −${detail.task.minus} pts for ${personName} upon confirmation.`,
                                  )}
                                </strong>
                              </div>
                            </div>
                          )}

                          <label className="ph-label">
                            <span>
                              {isFocusedComposer === 'approve'
                                ? t(`ملاحظة الاعتماد لـ ${personName} (اختياري)`, `Approval note for ${personName} (optional)`)
                                : isFocusedComposer === 'changes_requested'
                                  ? t(`التعديلات المطلوبة من ${personName} (إلزامي)`, `Requested changes for ${personName} (required)`)
                                  : t(`سبب الرفض لـ ${personName} (إلزامي)`, `Rejection reason for ${personName} (required)`)}
                            </span>
                            <textarea
                              className="ph-textarea"
                              data-testid="review-feedback-input"
                              value={reviewText}
                              onChange={(e) => setReviewText(e.target.value)}
                              maxLength={1000}
                              required={isFocusedComposer !== 'approve'}
                              placeholder={
                                isFocusedComposer === 'approve'
                                  ? t('أضف ملاحظة تشجيعية أو ملخص المراجعة…', 'Optional review summary…')
                                  : t('اشرح التعديلات أو سبب الرفض بوضوح…', 'Explain the requested changes or rejection reason clearly…')
                              }
                            />
                          </label>
                          <div className="ph-action-buttons">
                            <button
                              type="submit"
                              className={
                                isFocusedComposer === 'approve'
                                  ? 'ph-btn-success'
                                  : isFocusedComposer === 'reject'
                                    ? 'ph-btn-danger'
                                    : 'ph-btn-warning'
                              }
                              data-testid="confirm-review-submit"
                              disabled={busy || (isFocusedComposer !== 'approve' && !reviewText.trim())}
                            >
                              {busy
                                ? t('جارٍ الحفظ…', 'Saving…')
                                : isFocusedComposer === 'approve'
                                  ? t(`تأكيد الاعتماد (+${approvalAward} نقطة)`, `Confirm Approval (+${approvalAward} pts)`)
                                  : isFocusedComposer === 'changes_requested'
                                    ? t('إرسال طلب التعديل', 'Send Requested Changes')
                                    : t('تأكيد الرفض', 'Confirm Rejection')}
                            </button>
                            <button type="button" className="ph-btn-secondary" onClick={() => setActiveComposer(null)}>
                              {t('إلغاء', 'Cancel')}
                            </button>
                          </div>
                        </form>
                      )}

                    {/* INLINE REVIEW NOTE COMPOSER */}
                    {isFocusedComposer === 'review_note' && personCanNoteOrScore && (
                      <form
                        className="ph-action-composer ph-td-inline-composer"
                        data-testid="composer-review-note"
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (!reviewNoteText.trim()) return;
                          sendTaskCommand(
                            {
                              action: 'review_note',
                              assignmentId: assignment.assignmentId,
                              expectedVersion: effectiveVersion,
                              note: reviewNoteText.trim(),
                            },
                            t(`تمت إضافة ملاحظة مراجعة لـ ${personName}.`, `Review note recorded for ${personName}.`),
                            effectiveVersion,
                          );
                        }}
                      >
                        <label className="ph-label">
                          <span>{t(`ملاحظة مراجعة لـ ${personName} (تُحفظ في السجل)`, `Review note for ${personName} (recorded in history)`)}</span>
                          <textarea
                            className="ph-textarea"
                            data-testid="review-note-input"
                            value={reviewNoteText}
                            onChange={(e) => setReviewNoteText(e.target.value)}
                            maxLength={1000}
                            required
                            placeholder={t('اكتب ملاحظة مراجعة واضحة…', 'Write an auditable review note…')}
                          />
                        </label>
                        <div className="ph-action-buttons">
                          <button type="submit" className="ph-btn-primary" data-testid="confirm-review-note" disabled={busy || !reviewNoteText.trim()}>
                            {busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ الملاحظة', 'Save Review Note')}
                          </button>
                          <button type="button" className="ph-btn-secondary" onClick={() => setActiveComposer(null)}>
                            {t('إلغاء', 'Cancel')}
                          </button>
                        </div>
                      </form>
                    )}

                    {/* INLINE BONUS / MINUS COMPOSER */}
                    {(isFocusedComposer === 'bonus' || isFocusedComposer === 'minus') && personCanNoteOrScore && (
                      <form
                        className="ph-action-composer ph-td-inline-composer"
                        data-testid={`composer-score-${isFocusedComposer}`}
                        onSubmit={(event) => {
                          event.preventDefault();
                          const pts = Number(scorePoints);
                          if (!Number.isInteger(pts) || pts < 1 || pts > 50 || !scoreReason.trim()) {
                            setFeedback({ tone: 'danger', text: t('أدخل نقاطًا بين 1 و50 مع سبب واضح.', 'Enter 1–50 points and a clear reason.') });
                            return;
                          }
                          sendTaskCommand(
                            {
                              action: 'adjust_score',
                              assignmentId: assignment.assignmentId,
                              expectedVersion: effectiveVersion,
                              kind: isFocusedComposer,
                              points: pts,
                              reason: scoreReason.trim(),
                            },
                            isFocusedComposer === 'bonus'
                              ? t(`تم تسجيل مكافأة +${pts} نقطة لـ ${personName}.`, `Recorded +${pts} bonus points for ${personName}.`)
                              : t(`تم تسجيل خصم −${pts} نقطة على ${personName}.`, `Recorded −${pts} minus points for ${personName}.`),
                            effectiveVersion,
                          );
                        }}
                      >
                        <div className="ph-ws-form-grid">
                          <label className="ph-label">
                            <span>
                              {isFocusedComposer === 'bonus'
                                ? t(`نقاط المكافأة لـ ${personName} (+1 إلى +50)`, `Bonus points for ${personName} (+1 to +50)`)
                                : t(`نقاط الخصم على ${personName} (−1 إلى −50)`, `Minus points for ${personName} (−1 to −50)`)}
                            </span>
                            <input
                              type="number"
                              className="ph-input"
                              data-testid="score-points-input"
                              min={1}
                              max={50}
                              step={1}
                              value={scorePoints}
                              onChange={(e) => setScorePoints(e.target.value)}
                              required
                            />
                          </label>
                          <label className="ph-label">
                            <span>{t('السبب (إلزامي ويُحفظ نهائيًا)', 'Reason (mandatory & immutable)')}</span>
                            <input
                              type="text"
                              className="ph-input"
                              data-testid="score-reason-input"
                              maxLength={1000}
                              value={scoreReason}
                              onChange={(e) => setScoreReason(e.target.value)}
                              placeholder={
                                isFocusedComposer === 'bonus'
                                  ? t('مثال: جودة تنفيذ استثنائية', 'e.g. Exceptional delivery quality')
                                  : t('مثال: تأخر غير مبرر عن التسليم', 'e.g. Unexcused late handoff')
                              }
                              required
                            />
                          </label>
                        </div>
                        <div className="ph-action-buttons">
                          <button
                            type="submit"
                            className={isFocusedComposer === 'bonus' ? 'ph-btn-success' : 'ph-btn-danger'}
                            data-testid="confirm-score-adjust"
                            disabled={busy || !scoreReason.trim()}
                          >
                            {busy
                              ? t('جارٍ التسجيل…', 'Recording…')
                              : isFocusedComposer === 'bonus'
                                ? t(`تسجيل مكافأة (+${scorePoints})`, `Record Bonus (+${scorePoints})`)
                                : t(`تسجيل خصم (−${scorePoints})`, `Record Minus (−${scorePoints})`)}
                          </button>
                          <button type="button" className="ph-btn-secondary" onClick={() => setActiveComposer(null)}>
                            {t('إلغاء', 'Cancel')}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {/* ================================================================= */}
      {/* SECTION 6: COMPLETE HISTORY (TIMELINE + SCORE LEDGER + EDIT AUDIT) */}
      {/* ================================================================= */}
      <div className="ph-td-history-grid">
        <section className="ph-card ph-td-section" data-testid="task-timeline-section">
          <div className="ph-card-head">
            <h2 className="ph-card-title">
              <History size={16} aria-hidden="true" />
              {t('سجل المهمة الكامل (بتوقيت القاهرة)', 'Complete Task History (Africa/Cairo)')}
            </h2>
            <span className="ph-badge">{detail.events.length}</span>
          </div>
          {detail.events.length === 0 ? (
            <p className="ph-task-empty-label">{t('لا توجد أحداث مسجلة بعد.', 'No timeline events recorded yet.')}</p>
          ) : (
            <ol className="ph-task-timeline">
              {detail.events.map((event) => {
                const actorRoleText = roleLabel(event.actorRole, t);
                const deadlineText = deadlineStateLabel(event.deadlineState, t);
                return (
                  <li key={`${event.id}:${event.type}`}>
                    <span className="ph-task-timeline-dot" />
                    <div>
                      <div className="ph-timeline-meta-row">
                        <strong>{timelineEventLabel(event.type, t)}</strong>
                        {event.previousStatus && event.nextStatus && event.previousStatus !== event.nextStatus && (
                          <span className="ph-badge" style={{ fontSize: 11 }}>
                            {stateLabel(event.previousStatus, t)} → {stateLabel(event.nextStatus, t)}
                          </span>
                        )}
                        {actorRoleText && (
                          <span className="ph-badge" data-tone="primary" style={{ fontSize: 11 }}>
                            {actorRoleText}
                          </span>
                        )}
                        {(event.bonus ?? 0) > 0 && (
                          <span className="ph-badge" data-tone="success" style={{ fontSize: 11 }} dir="ltr">
                            +{event.bonus}
                          </span>
                        )}
                        {(event.minus ?? 0) > 0 && (
                          <span className="ph-badge" data-tone="danger" style={{ fontSize: 11 }} dir="ltr">
                            −{event.minus}
                          </span>
                        )}
                        {deadlineText && (
                          <span className="ph-badge" style={{ fontSize: 11 }}>
                            {deadlineText}
                          </span>
                        )}
                      </div>
                      {event.detail && <p>{event.detail}</p>}
                      <small>
                        {event.actorName ?? t('الفاعل التاريخي غير مسجل', 'Historical actor not recorded')}
                        {event.memberName ? ` · ${t(`العضو: ${event.memberName}`, `Member: ${event.memberName}`)}` : ''}
                        {' · '}
                        {formatCairo(event.at, locale)}
                      </small>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <div className="ph-td-side-stack">
          {/* Score, Bonus & Minus Ledger */}
          <section className="ph-card ph-td-section" data-testid="task-score-events-section">
            <div className="ph-card-head">
              <h2 className="ph-card-title">
                <Award size={16} aria-hidden="true" />
                {t('سجل النقاط والمكافآت والخصومات', 'Score, Bonus & Minus Ledger')}
              </h2>
              <span className="ph-badge">{detail.scoreEvents.length}</span>
            </div>
            {detail.scoreEvents.length === 0 ? (
              <p className="ph-task-empty-label" style={{ margin: 0 }}>
                {t('لم تُسجّل أحداث نقاط لهذه المهمة بعد.', 'No score events recorded for this task yet.')}
              </p>
            ) : (
              <ul className="ph-list">
                {detail.scoreEvents.map((event) => (
                  <li key={event.id} className="ph-list-row">
                    <div>
                      <strong>
                        {event.kind === 'bonus'
                          ? t('مكافأة (+)', 'Bonus')
                          : event.kind === 'minus'
                            ? t('خصم (−)', 'Minus')
                            : event.kind === 'task_approved'
                              ? t('اعتماد المهمة', 'Task Approved')
                              : event.kind === 'task_rejected'
                                ? t('رفض المهمة', 'Task Rejected')
                                : event.kind.replaceAll('_', ' ')}
                      </strong>
                      <p className="ph-task-history-meta">
                        {event.reason ?? t('أثر مرتبط بالمهمة', 'Task score impact')} · {event.memberName ?? `#${event.memberId}`} ·{' '}
                        {event.actorName ?? t('مراجع', 'Reviewer')}
                        {event.actorRole ? ` (${roleLabel(event.actorRole, t)})` : ''} · {formatCairo(event.occurredAt, locale)}
                      </p>
                    </div>
                    <span className="ph-badge" data-tone={event.points < 0 ? 'danger' : 'success'} dir="ltr">
                      {event.points > 0 ? '+' : ''}
                      {event.points} pts
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Audited Task Edit History */}
          <section className="ph-card ph-td-section" data-testid="task-edits-section">
            <div className="ph-card-head">
              <h2 className="ph-card-title">
                <Clock3 size={16} aria-hidden="true" />
                {t('سجل تعديلات المهمة', 'Edit Audit History')}
              </h2>
              <span className="ph-badge">{detail.edits.length}</span>
            </div>
            {detail.edits.length === 0 ? (
              <p className="ph-task-empty-label" style={{ margin: 0 }}>
                {t('لم تُعدّل تفاصيل المهمة بعد.', 'No task metadata edits recorded yet.')}
              </p>
            ) : (
              <ul className="ph-list">
                {detail.edits.map((edit) => {
                  const changedFields = Object.keys(edit.newValues).filter(
                    (key) => JSON.stringify(edit.previousValues[key]) !== JSON.stringify(edit.newValues[key]),
                  );
                  return (
                    <li key={edit.id} className="ph-list-row">
                      <div>
                        <strong>{t(`الإصدار ${edit.version}`, `Version ${edit.version}`)}</strong>
                        <p className="ph-task-history-meta">
                          {edit.actorName ?? t('الفاعل التاريخي غير مسجل', 'Historical actor not recorded')} ·{' '}
                          {formatCairo(edit.editedAt, locale)}
                        </p>
                        {changedFields.length > 0 ? (
                          <dl className="ph-task-history-text">
                            {changedFields.map((key) => (
                              <div key={key}>
                                <dt style={{ fontWeight: 700, display: 'inline' }}>{auditFieldLabel(key, t)}: </dt>
                                <dd style={{ display: 'inline', margin: 0 }}>
                                  <span>{auditValue(edit.previousValues[key])}</span> → <span>{auditValue(edit.newValues[key])}</span>
                                </dd>
                              </div>
                            ))}
                          </dl>
                        ) : (
                          <p className="ph-task-history-text">{t('تحديث تفاصيل المهمة', 'Task details updated')}</p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>

      <ConfirmDialog
        isOpen={discardAction !== null}
        onClose={() => setDiscardAction(null)}
        onConfirm={confirmDiscardAction}
        title={t('تجاهل التغييرات غير المحفوظة؟', 'Discard unsaved changes?')}
        description={t('ستفقد التغييرات التي لم تحفظها.', 'Your unsaved edits will be discarded.')}
        confirmLabel={t('تجاهل التغييرات', 'Discard changes')}
      />
    </div>
  );
}

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Bell,
  MessageSquarePlus,
  MinusCircle,
  Pencil,
  Play,
  PlusCircle,
  RotateCcw,
  Send,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';
import { safeExternalUrl } from '../lib/safe-url';
import { clearTaskIdempotencyKey, taskIdempotencyKey } from '../tasks/idempotency';
import { taskEditScopeForTask } from '../tasks/task-edit-scope';
import { taskDetailQueue } from '../tasks/task-detail-queue';
import { LegacyTaskActions } from './LegacyTaskActions';
import type { CanonicalTaskDetail, TaskPriority, TaskReferenceType, TaskState } from '../server/tasks-types';
import { toast } from '../../store/toast';
import { GithubAvatar } from './GithubAvatar';

type PickerTargets = {
  members: Array<{ id: number; name: string }>;
  teams: Array<{ id: string; name: string }>;
  reviewers: Array<{ id: string; name: string; role: string }>;
};

type ReviewerComposer = null | 'approve' | 'changes_requested' | 'reject' | 'review_note' | 'bonus' | 'minus';
type ReviewTarget = { assignmentId: string; submissionId: string; version: number };
type LegacyReviewDecision = null | 'approve' | 'revision' | 'reject';

function readTargetRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
}

function stateLabel(state: string, t: (ar: string, en: string) => string): string {
  const labels: Record<string, [string, string]> = {
    assigned: ['مُكلَّفة', 'Assigned'],
    started: ['قيد التنفيذ', 'In progress'],
    in_progress: ['قيد التنفيذ', 'In progress'],
    submitted: ['مُسلَّمة للمراجعة', 'Submitted'],
    under_review: ['تحت المراجعة', 'Under review'],
    reviewed: ['تمت المراجعة', 'Reviewed'],
    revision_requested: ['مطلوب تعديل', 'Changes requested'],
    changes_requested: ['مطلوب تعديل', 'Changes requested'],
    approved: ['معتمدة', 'Approved'],
    rejected: ['مرفوضة', 'Rejected'],
    cancelled: ['ملغاة', 'Cancelled'],
    unknown: ['غير معروفة', 'Unknown'],
  };
  const [ar, en] = labels[state] ?? [state, state.replaceAll('_', ' ')];
  return t(ar, en);
}

function roleLabel(role: string | null | undefined, t: (ar: string, en: string) => string): string | null {
  if (!role) return null;
  const labels: Record<string, [string, string]> = {
    owner: ['المالك', 'Owner'],
    admin: ['مدير', 'Admin'],
    head: ['رئيس فريق', 'Head'],
    monitor: ['مراقب', 'Monitor'],
    member: ['عضو', 'Member'],
  };
  const match = labels[role];
  return match ? t(match[0], match[1]) : role;
}

function auditFieldLabel(key: string, t: (ar: string, en: string) => string): string {
  const labels: Record<string, [string, string]> = {
    title: ['العنوان', 'Title'], description: ['الوصف', 'Description'], points: ['النقاط الأساسية', 'Base points'],
    priority: ['الأولوية', 'Priority'], category: ['التصنيف', 'Category'], bonus: ['المكافأة', 'Bonus'],
    minus: ['الخصم', 'Rejection deduction'], deadline: ['الموعد النهائي', 'Deadline'],
    assignmentScope: ['نطاق الإسناد', 'Assignment scope'], assignment_scope: ['نطاق الإسناد', 'Assignment scope'],
    teamId: ['الفريق', 'Team'], team_id: ['الفريق', 'Team'], memberIds: ['الأعضاء المكلّفون', 'Assignees'],
    member_ids: ['الأعضاء المكلّفون', 'Assignees'], collaboratorIds: ['المتعاونون', 'Collaborators'],
    collaborator_ids: ['المتعاونون', 'Collaborators'], reviewerIds: ['المراجعون', 'Reviewers'],
    reviewer_ids: ['المراجعون', 'Reviewers'], reference: ['المرجع', 'Reference'],
  };
  const label = labels[key];
  return label ? t(label[0], label[1]) : key.replaceAll('_', ' ');
}

function auditValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(auditValue).join(', ') || '—';
  try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
}

function githubAvatarFromSubmission(url: string | null | undefined): string | null {
  if (typeof url !== 'string') return null;
  const match = /^https:\/\/(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)(?:\/|$)/i.exec(url.trim());
  return match ? `https://github.com/${encodeURIComponent(match[1])}.png?size=80` : null;
}

function TaskAvatar({ url, githubUrl, alt = 'GitHub profile picture' }: { url: string | null; githubUrl?: string | null; alt?: string }) {
  return <span className="ph-task-record-avatar">
    <GithubAvatar src={url ?? githubAvatarFromSubmission(githubUrl)} alt={alt} />
  </span>;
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
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const notifyFeedback = (next: { tone: 'success' | 'danger'; text: string }) => {
    if (next.tone === 'danger') toast.error(next.text);
    else toast.success(next.text);
  };
  const [discardAction, setDiscardAction] = useState<'close' | 'navigate' | null>(null);
  const allowNavigationRef = useRef(false);

  // Member submission state
  const [note, setNote] = useState('');
  const [url, setUrl] = useState('');

  // Reviewer inline action composer state
  const [composer, setComposer] = useState<ReviewerComposer>(null);
  const [reviewText, setReviewText] = useState('');
  const [reviewNoteText, setReviewNoteText] = useState('');
  const [scorePoints, setScorePoints] = useState('5');
  const [scoreReason, setScoreReason] = useState('');
  const [reviewSubmissionId, setReviewSubmissionId] = useState<string | null>(null);
  const [reviewTarget, setReviewTarget] = useState<ReviewTarget | null>(null);
  const [legacyReviewDecision, setLegacyReviewDecision] = useState<LegacyReviewDecision>(null);
  const [legacyReviewFeedback, setLegacyReviewFeedback] = useState('');
  const [copiedSubmissionUrl, setCopiedSubmissionUrl] = useState(false);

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
  const [editMemberIds, setEditMemberIds] = useState<number[]>(detail.task.assignedMembers.flatMap((person) => person.memberId === null ? [] : [person.memberId]));
  const [editCollaboratorIds, setEditCollaboratorIds] = useState<number[]>(detail.task.collaborators.flatMap((person) => person.memberId === null ? [] : [person.memberId]));
  const [editReviewerIds, setEditReviewerIds] = useState<string[]>(detail.task.reviewers.map((person) => person.id));
  const [targets, setTargets] = useState<PickerTargets>({ members: [], teams: [], reviewers: [] });

  const state: TaskState = detail.assignment.state;
  const collaboratorOnlyView = kind === 'member' && detail.permissions.isCollaborator && !detail.permissions.isAssignee;
  const canEdit = detail.task.actionable && kind !== 'member' && detail.permissions.isManager;
  const isAuthorizedReviewer = detail.task.actionable && kind !== 'member' && (detail.permissions.isManager || detail.permissions.isReviewer);
  const canStartReview = isAuthorizedReviewer && state === 'submitted';
  const canDecideReview = isAuthorizedReviewer && (state === 'submitted' || state === 'under_review') && Boolean(detail.latestSubmissionId);
  const canAddReviewNote = isAuthorizedReviewer && state !== 'cancelled';
  const canAdjustScore = isAuthorizedReviewer && state !== 'cancelled';

  const canStartOrResume = detail.task.actionable && kind === 'member' && detail.permissions.isAssignee && ['assigned', 'changes_requested', 'revision_requested'].includes(state);
  const canSubmit = detail.task.actionable && kind === 'member' && detail.permissions.isAssignee && ['assigned', 'in_progress', 'changes_requested', 'revision_requested'].includes(state);

  const latestReview = detail.reviews.length > 0 ? detail.reviews[detail.reviews.length - 1] : null;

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
          reviewers: readTargetRows(data.reviewers).flatMap((row) => typeof row.id === 'string' && typeof row.name === 'string'
            ? [{ id: row.id, name: row.name, role: typeof row.role === 'string' ? row.role : 'reviewer' }]
            : []),
        });
        setEditMemberIds((previous) => previous.filter((id) => members.some((member) => member.id === id)));
        setEditCollaboratorIds((previous) => previous.filter((id) => members.some((member) => member.id === id)));
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        notifyFeedback({ tone: 'danger', text: locale === 'ar' ? 'تعذر تحميل أعضاء الفريق وخيارات المراجعة.' : 'Could not load team members and reviewer options.' });
      });
    return () => controller.abort();
  }, [editing, canEdit, kind, teamId, editTeamId, locale]);

  const unsaved = useMemo(() => (
    editTitle.trim() !== detail.task.title ||
    editDesc !== (detail.task.description ?? '') ||
    Number(editPoints) !== detail.task.points ||
    editPriority !== detail.task.priority ||
    editCategory.trim() !== (detail.task.category ?? 'general') ||
    Number(editBonus) !== detail.task.bonus ||
    Number(editMinus) !== detail.task.minus ||
    Boolean(editDeadline) || clearDeadline ||
    editReferenceType !== (detail.task.reference?.type ?? '') ||
    editReferenceValue !== (detail.task.reference?.value ?? '') ||
    editReferenceLabel !== (detail.task.reference?.label ?? '') ||
    editTeamId !== (detail.task.teamId ?? '') ||
    editMemberIds.slice().sort((a, b) => a - b).join(',') !== detail.task.assignedMembers.flatMap((p) => p.memberId === null ? [] : [p.memberId]).sort((a, b) => a - b).join(',') ||
    editCollaboratorIds.slice().sort().join(',') !== detail.task.collaborators.flatMap((p) => p.memberId === null ? [] : [p.memberId]).sort().join(',') ||
    editReviewerIds.slice().sort().join(',') !== detail.task.reviewers.map((p) => p.id).sort().join(',')
  ), [editTitle, editDesc, editPoints, editPriority, editCategory, editBonus, editMinus, editDeadline, clearDeadline, editReferenceType, editReferenceValue, editReferenceLabel, editTeamId, editMemberIds, editCollaboratorIds, editReviewerIds, detail.task]);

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

  async function sendTaskCommand(payload: Record<string, unknown>, successText: string) {
    setBusy(true);
    const requestBody = { workspace: { kind, ...(teamId ? { teamId } : {}) }, payload };
    const action = typeof payload.action === 'string' ? payload.action : 'unknown';
    const assignmentId = typeof payload.assignmentId === 'string' ? payload.assignmentId : 'none';
    const intent = `task-command:${detail.task.id}:${assignmentId}:${action}:${detail.assignment.version}`;
    try {
      const response = await fetch('/api/work/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': taskIdempotencyKey(intent, requestBody) },
        body: JSON.stringify(requestBody),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        notifyFeedback({
          tone: 'danger',
          text: response.status === 409
            ? t('تم تحديث المهمة من جلسة أخرى. حدّث الصفحة وأعد المحاولة.', 'This task changed elsewhere. Refresh and retry.')
            : body.error || t('تعذر تنفيذ الإجراء.', 'Action failed.'),
        });
        return;
      }
      clearTaskIdempotencyKey(intent, requestBody);
      notifyFeedback({ tone: 'success', text: successText });
      setNote('');
      setUrl('');
      setReviewText('');
      setReviewNoteText('');
      setScoreReason('');
      setComposer(null);
      setReviewTarget(null);
      router.refresh();
    } catch {
      notifyFeedback({ tone: 'danger', text: t('تعذر الاتصال بالخادم. لم يُؤكّد الإرسال؛ أعد المحاولة بأمان.', 'Network error. The action was not confirmed; retry safely.') });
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
    const referenceMaxLength = ['url', 'github', 'figma'].includes(editReferenceType) ||
      (['document', 'file'].includes(editReferenceType) && Boolean(refUrl)) ? 2048 : 1000;
    if (!titleValue || titleValue.length > 200 || editDesc.length > 10000 || !editMemberIds.length ||
      !Number.isInteger(pointsValue) || pointsValue < 0 || pointsValue > 50 ||
      !Number.isInteger(bonusValue) || bonusValue < 0 || bonusValue > 50 ||
      !Number.isInteger(minusValue) || minusValue < 0 || minusValue > 50 ||
      !categoryValue || categoryValue.length > 80 || editReferenceLabel.trim().length > 120 ||
      refValue.length > referenceMaxLength ||
      (editReferenceType && refValue && ['url', 'github', 'figma'].includes(editReferenceType) && !refUrl) ||
      (editReferenceType === 'file' && refValue && !refUrl && refValue !== detail.task.reference?.value)) {
      notifyFeedback({ tone: 'danger', text: t('تحقق من العنوان والوصف والأعضاء والنقاط والمكافأة والخصم والتصنيف والمرجع.', 'Check title, description, assignees, points, bonus/minus, category, and reference values.') });
      return;
    }
    const reference = !editReferenceType || !refValue ? null : {
      kind: editReferenceType,
      label: editReferenceLabel.trim() || null,
      ...(['url', 'github', 'figma'].includes(editReferenceType) || (['document', 'file'].includes(editReferenceType) && refUrl)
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
    try {
      const response = await fetch('/api/work/task-edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': taskIdempotencyKey(intent, requestBody) },
        body: JSON.stringify(requestBody),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        notifyFeedback({
          tone: 'danger',
          text: response.status === 409
            ? t('تعارض إصدار — حُدّثت المهمة للتو. حدّث الصفحة.', 'Version conflict — refresh and try again.')
            : body.error || t('تعذر حفظ تعديلات المهمة.', 'Could not save task changes.'),
        });
        return;
      }
      clearTaskIdempotencyKey(intent, requestBody);
      setEditing(false);
      notifyFeedback({ tone: 'success', text: t('تم حفظ التعديلات وسجلها.', 'Changes saved and audited.') });
      router.refresh();
    } catch {
      notifyFeedback({ tone: 'danger', text: t('تعذر الاتصال بالخادم. لم يُؤكّد حفظ التعديلات؛ أعد المحاولة بأمان.', 'Network error. The edit was not confirmed; retry safely.') });
    } finally {
      setBusy(false);
    }
  }

  async function sendLegacyReviewDecision(decision: Exclude<LegacyReviewDecision, null>) {
    if (!selectedReview || selectedReview.assignment.memberId === null) return;
    const match = /^legacy:([1-9]\d*):[1-9]\d*$/.exec(selectedReview.assignment.assignmentId);
    if (!match) return;
    const feedback = legacyReviewFeedback.trim();
    if (decision !== 'approve' && feedback.length < 3) {
      notifyFeedback({ tone: 'danger', text: t('اكتب ملاحظة واضحة قبل طلب التعديل أو الرفض.', 'Add clear feedback before requesting changes or rejecting.') });
      return;
    }
    const payload = {
      action: decision,
      taskId: match[1],
      memberId: selectedReview.assignment.memberId,
      feedback,
    };
    const requestBody = { workspace: { kind, ...(teamId ? { teamId } : {}) }, payload };
    const intent = `legacy-review:${selectedReview.assignment.assignmentId}:${decision}:${selectedReview.assignment.version ?? 0}`;
    setBusy(true);
    try {
      const response = await fetch('/api/work/legacy-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': taskIdempotencyKey(intent, requestBody) },
        body: JSON.stringify(requestBody),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        notifyFeedback({ tone: 'danger', text: body.error || t('تعذر تنفيذ قرار المراجعة للمهمة القديمة.', 'Could not apply the legacy task review decision.') });
        return;
      }
      clearTaskIdempotencyKey(intent, requestBody);
      setReviewSubmissionId(null);
      setLegacyReviewDecision(null);
      setLegacyReviewFeedback('');
      notifyFeedback({ tone: 'success', text: decision === 'approve' ? t('تم اعتماد التسليم.', 'Submission approved.') : decision === 'revision' ? t('تم طلب تعديل التسليم.', 'Changes requested.') : t('تم رفض التسليم.', 'Submission rejected.') });
      router.refresh();
    } catch {
      notifyFeedback({ tone: 'danger', text: t('تعذر الاتصال بالخادم. أعد المحاولة بأمان.', 'Network error. Retry safely.') });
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
    setEditMemberIds(detail.task.assignedMembers.flatMap((person) => person.memberId === null ? [] : [person.memberId]));
    setEditCollaboratorIds(detail.task.collaborators.flatMap((person) => person.memberId === null ? [] : [person.memberId]));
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

  const statusTone = state === 'approved'
    ? 'success'
    : state === 'rejected' || state === 'changes_requested' || state === 'revision_requested'
      ? 'danger'
      : state === 'under_review' || state === 'submitted'
        ? 'warning'
        : 'primary';
  const safeReferenceUrl = detail.task.reference ? safeExternalUrl(detail.task.reference.value) : null;
  const currentAssignment = detail.task.assignments.find((assignment) => assignment.assignmentId === detail.assignment.id);
  const taskQueue = taskDetailQueue(detail.task.assignments, detail.submissions);
  const selectedReview = taskQueue.people.find(({ assignment }) => assignment.assignmentId === reviewSubmissionId) ?? null;
  const selectedReviewCanDecide = Boolean(
    selectedReview &&
    isAuthorizedReviewer &&
    ['submitted', 'under_review'].includes(selectedReview.assignment.state) &&
    selectedReview.latestSubmission?.id,
  );
  const legacyModalReviewable = Boolean(
    selectedReview &&
    detail.task.source === 'legacy' &&
    kind !== 'member' &&
    detail.permissions.isManager &&
    selectedReview.assignment.memberId !== null &&
    ['submitted', 'under_review'].includes(selectedReview.assignment.state),
  );
  const activeReviewAssignmentId = reviewTarget?.assignmentId ?? detail.assignment.id;
  const activeReviewSubmissionId = reviewTarget?.submissionId ?? detail.latestSubmissionId;
  const activeReviewVersion = reviewTarget?.version ?? detail.assignment.version;
  const canDecideActiveReview = reviewTarget ? isAuthorizedReviewer && Boolean(activeReviewSubmissionId) : canDecideReview;
  const submittedPeople = taskQueue.people.filter((person) => person.hasSubmitted);
  const waitingPeople = taskQueue.people.filter((person) => !person.hasSubmitted && person.assignment.state !== 'cancelled');

  return (
    <div className="ph-page" data-testid="task-detail" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <div className="ph-task-detail-top">
        <section className="ph-page-header ph-task-detail-hero">
          <div className="ph-task-detail-hero-copy">
          <Link
            href={backHref}
            onClick={handleBackNavigation}
            className="ph-task-back-button"
            aria-label={t('العودة إلى قائمة المهام', 'Back to tasks')}
          >
            <span className="ph-task-back-icon" aria-hidden="true">
              {locale === 'ar' ? <ArrowRight size={16} /> : <ArrowLeft size={16} />}
            </span>
            <span>{t('العودة إلى قائمة المهام', 'Back to tasks')}</span>
          </Link>
          <h1 className="ph-page-title">{detail.task.title}</h1>
          {detail.task.description && (
            <div className={`ph-task-detail-description-wrap${descriptionExpanded ? ' is-expanded' : ''}`}>
              <p className="ph-page-desc ph-task-detail-description">{detail.task.description}</p>
              {detail.task.description.length > 260 && (
                <button
                  type="button"
                  className="ph-task-description-toggle"
                  aria-expanded={descriptionExpanded}
                  onClick={() => setDescriptionExpanded((expanded) => !expanded)}
                >
                  <span>{descriptionExpanded ? t('عرض أقل', 'Show less') : t('عرض المزيد', 'Show more')}</span>
                  {descriptionExpanded ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                </button>
              )}
            </div>
          )}
          <span className="sr-only" data-testid="task-detail-status">
            {collaboratorOnlyView ? t('متعاون · عرض فقط', 'Collaborator · view only') : stateLabel(state, t)}
          </span>
          </div>
          <div className="ph-task-detail-hero-side">
          <div className="ph-task-detail-summary" aria-label={t('ملخص المهمة', 'Task summary')}>
            <div className="ph-task-detail-summary-item">
              <span>{t('النقاط الأساسية', 'Base points')}</span>
              <strong dir="ltr">+{detail.task.points}</strong>
            </div>
            <div className="ph-task-detail-summary-item">
              <span>{t('أثر النقاط', 'Score impact')}</span>
              <strong dir="ltr" data-tone={detail.task.scoreImpact < 0 ? 'danger' : 'success'} data-testid="task-detail-score-impact">{detail.task.scoreImpact > 0 ? '+' : ''}{detail.task.scoreImpact}</strong>
            </div>
            <div className="ph-task-detail-summary-item">
              <span>{t('الأعضاء', 'Members')}</span>
              <strong>{detail.task.assignedMembers.length}</strong>
            </div>
            <div className="ph-task-detail-summary-item">
              <span>{t('قرارات المراجعة', 'Reviews')}</span>
              <strong>{detail.reviews.length}</strong>
            </div>
          </div>
          {detail.task.source === 'legacy' && <LegacyTaskActions detail={detail} kind={kind} teamId={teamId} />}
          {canEdit && (
            <button
              type="button"
              className="ph-btn-secondary ph-task-detail-edit-button"
              data-testid="action-edit-task"
              onClick={() => (editing ? closeEditor() : setEditing(true))}
            >
              <Pencil size={14} aria-hidden="true" />
              {editing ? t('إغلاق التحرير', 'Close editor') : t('تعديل المهمة', 'Edit task')}
            </button>
          )}
          </div>
        </section>
      </div>

      {/* Prominent Role-Aware Reviewer / Manager Action Panel */}
      {isAuthorizedReviewer && (
        <section id="task-review-controls" className="ph-card ph-action-bar" data-testid="task-review-controls">
          <div className="ph-card-head">
            <div>
              <h2 className="ph-card-title">{t('إجراءات المراجعة والنقاط', 'Review & Scoring Controls')}</h2>
              <p className="ph-task-history-meta" style={{ marginTop: 2 }}>
                {currentAssignment?.memberName
                  ? t(`التكليف المحدد: ${currentAssignment.memberName} · الحالة: ${stateLabel(state, t)}`, `Active assignment: ${currentAssignment.memberName} · Status: ${stateLabel(state, t)}`)
                  : t(`الحالة الحالية: ${stateLabel(state, t)}`, `Current status: ${stateLabel(state, t)}`)}
              </p>
            </div>
            <span className="ph-badge" data-tone={statusTone}>{stateLabel(state, t)}</span>
          </div>

          <div className="ph-action-buttons">
            {canStartReview && (
              <button
                type="button"
                className="ph-btn-primary"
                data-testid="action-start-review"
                disabled={busy}
                onClick={() =>
                  sendTaskCommand(
                    {
                      action: 'start_review',
                      assignmentId: detail.assignment.id,
                      expectedVersion: detail.assignment.version,
                    },
                    t('تم بدء المراجعة وتحديث الحالة إلى تحت المراجعة.', 'Review started — status is now Under review.'),
                  )
                }
              >
                <Play size={14} aria-hidden="true" />
                {t('بدء المراجعة', 'Start review')}
              </button>
            )}

            {canDecideReview && (
              <>
                <button
                  type="button"
                  className="ph-btn-success"
                  data-testid="action-approve"
                  disabled={busy}
                  onClick={() => {
                    setComposer(composer === 'approve' ? null : 'approve');
                    setReviewText('');
                  }}
                >
                  <CheckCircle2 size={15} aria-hidden="true" />
                  {t('اعتماد', 'Approve')}
                </button>
                <button
                  type="button"
                  className="ph-btn-warning"
                  data-testid="action-request-changes"
                  disabled={busy}
                  onClick={() => {
                    setComposer(composer === 'changes_requested' ? null : 'changes_requested');
                    setReviewText('');
                  }}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  {t('طلب تعديل', 'Request changes')}
                </button>
                <button
                  type="button"
                  className="ph-btn-danger"
                  data-testid="action-reject"
                  disabled={busy}
                  onClick={() => {
                    setComposer(composer === 'reject' ? null : 'reject');
                    setReviewText('');
                  }}
                >
                  <XCircle size={15} aria-hidden="true" />
                  {t('رفض', 'Reject')}
                </button>
              </>
            )}

            {canAddReviewNote && (
              <button
                type="button"
                className="ph-btn-secondary"
                data-testid="action-review-note"
                disabled={busy}
                onClick={() => setComposer(composer === 'review_note' ? null : 'review_note')}
              >
                <MessageSquarePlus size={14} aria-hidden="true" />
                {t('إضافة ملاحظة مراجعة', 'Add review note')}
              </button>
            )}

            {canAdjustScore && (
              <>
                <button
                  type="button"
                  className="ph-btn-secondary"
                  data-testid="action-add-bonus"
                  disabled={busy}
                  onClick={() => {
                    setComposer(composer === 'bonus' ? null : 'bonus');
                    setScorePoints('5');
                    setScoreReason('');
                  }}
                >
                  <PlusCircle size={14} aria-hidden="true" />
                  {t('إضافة مكافأة (+)', 'Add bonus')}
                </button>
                <button
                  type="button"
                  className="ph-btn-secondary"
                  data-testid="action-add-minus"
                  disabled={busy}
                  onClick={() => {
                    setComposer(composer === 'minus' ? null : 'minus');
                    setScorePoints('2');
                    setScoreReason('');
                  }}
                >
                  <MinusCircle size={14} aria-hidden="true" />
                  {t('إضافة خصم (−)', 'Add minus')}
                </button>
              </>
            )}
          </div>

          {!canDecideReview && state !== 'approved' && state !== 'rejected' && state !== 'cancelled' && (
            <p className="ph-task-history-meta" style={{ margin: 0 }}>
              {t(
                'أزرار الاعتماد وطلب التعديل والرفض تتفعل فور إرسال العضو للتسليم. يمكنك إضافة ملاحظة مراجعة أو تعديل نقاط أو تحرير المهمة الآن.',
                'Approve, Request changes, and Reject activate once the member submits work. You can add a review note, record bonus/minus, or edit the task anytime.',
              )}
            </p>
          )}

          {/* Inline Approve / Request changes / Reject Composer */}
          {(composer === 'approve' || composer === 'changes_requested' || composer === 'reject') && canDecideActiveReview && (
            <form
              className="ph-action-composer"
              data-testid={`composer-${composer}`}
              onSubmit={(event) => {
                event.preventDefault();
                if (composer !== 'approve' && !reviewText.trim()) {
                  notifyFeedback({ tone: 'danger', text: t('السبب والملاحظات مطلوبة لهذا القرار.', 'A clear reason/feedback is required for this decision.') });
                  return;
                }
                if (composer === 'reject') {
                  sendTaskCommand(
                    {
                      action: 'reject',
                      assignmentId: activeReviewAssignmentId,
                      submissionId: activeReviewSubmissionId,
                      expectedVersion: activeReviewVersion,
                      feedback: reviewText.trim(),
                    },
                    t('تم رفض التسليم وتسجيل السبب وأثر النقاط.', 'Submission rejected with reason and recorded score impact.'),
                  );
                } else {
                  sendTaskCommand(
                    {
                      action: 'review',
                      assignmentId: activeReviewAssignmentId,
                      submissionId: activeReviewSubmissionId,
                      expectedVersion: activeReviewVersion,
                      decision: composer === 'approve' ? 'approved' : 'changes_requested',
                      feedback: reviewText.trim(),
                    },
                    composer === 'approve'
                      ? t('تم الاعتماد وتسجيل أثر النقاط.', 'Approved and score impact recorded.')
                      : t('تم طلب تعديلات وإشعار العضو.', 'Changes requested and member notified.'),
                  );
                }
              }}
            >
              <label className="ph-label">
                <span>
                  {composer === 'approve'
                    ? t('ملاحظات الاعتماد (اختياري)', 'Approval note (optional)')
                    : composer === 'changes_requested'
                      ? t('التعديلات المطلوبة من العضو (مطلوب)', 'Requested changes for the member (required)')
                      : t('سبب الرفض (مطلوب)', 'Rejection reason (required)')}
                </span>
                <textarea
                  className="ph-textarea"
                  data-testid="review-feedback-input"
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  maxLength={1000}
                  required={composer !== 'approve'}
                  placeholder={
                    composer === 'approve'
                      ? t('أضف ملاحظة تشجيعية أو ملخص المراجعة…', 'Optional review summary…')
                      : t('اشرح التعديلات أو السبب بوضوح…', 'Explain the requested changes or reason clearly…')
                  }
                />
              </label>
              <div className="ph-action-buttons">
                <button
                  type="submit"
                  className={composer === 'approve' ? 'ph-btn-success' : composer === 'reject' ? 'ph-btn-danger' : 'ph-btn-warning'}
                  data-testid="confirm-review-submit"
                  disabled={busy || (composer !== 'approve' && !reviewText.trim())}
                >
                  {busy
                    ? t('جارٍ الحفظ…', 'Saving…')
                    : composer === 'approve'
                      ? t('تأكيد الاعتماد', 'Confirm approval')
                      : composer === 'changes_requested'
                        ? t('إرسال طلب التعديل', 'Send requested changes')
                        : t('تأكيد الرفض', 'Confirm rejection')}
                </button>
                <button type="button" className="ph-btn-secondary" onClick={() => setComposer(null)}>
                  {t('إلغاء', 'Cancel')}
                </button>
              </div>
            </form>
          )}

          {/* Inline Review Note Composer */}
          {composer === 'review_note' && canAddReviewNote && (
            <form
              className="ph-action-composer"
              data-testid="composer-review-note"
              onSubmit={(event) => {
                event.preventDefault();
                if (!reviewNoteText.trim()) return;
                sendTaskCommand(
                  {
                    action: 'review_note',
                    assignmentId: detail.assignment.id,
                    expectedVersion: detail.assignment.version,
                    note: reviewNoteText.trim(),
                  },
                  t('تمت إضافة ملاحظة المراجعة إلى السجل.', 'Review note added to audit timeline.'),
                );
              }}
            >
              <label className="ph-label">
                <span>{t('ملاحظة المراجعة (تُسجَّل في سجل المهمة)', 'Review note (recorded in audit timeline)')}</span>
                <textarea
                  className="ph-textarea"
                  data-testid="review-note-input"
                  value={reviewNoteText}
                  onChange={(e) => setReviewNoteText(e.target.value)}
                  maxLength={1000}
                  required
                  placeholder={t('اكتب ملاحظة واضحة للمراجعة…', 'Write an auditable review note…')}
                />
              </label>
              <div className="ph-action-buttons">
                <button type="submit" className="ph-btn-primary" data-testid="confirm-review-note" disabled={busy || !reviewNoteText.trim()}>
                  {busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ الملاحظة', 'Save review note')}
                </button>
                <button type="button" className="ph-btn-secondary" onClick={() => setComposer(null)}>
                  {t('إلغاء', 'Cancel')}
                </button>
              </div>
            </form>
          )}

          {/* Inline Bonus / Minus Scoring Event Composer */}
          {(composer === 'bonus' || composer === 'minus') && canAdjustScore && (
            <form
              className="ph-action-composer"
              data-testid={`composer-score-${composer}`}
              onSubmit={(event) => {
                event.preventDefault();
                const pts = Number(scorePoints);
                if (!Number.isInteger(pts) || pts < 1 || pts > 50 || !scoreReason.trim()) {
                  notifyFeedback({ tone: 'danger', text: t('أدخل نقاطًا بين 1 و50 مع سبب واضح.', 'Enter 1–50 points and a clear reason.') });
                  return;
                }
                sendTaskCommand(
                  {
                    action: 'adjust_score',
                    assignmentId: detail.assignment.id,
                    expectedVersion: detail.assignment.version,
                    kind: composer,
                    points: pts,
                    reason: scoreReason.trim(),
                  },
                  composer === 'bonus'
                    ? t(`تم تسجيل مكافأة +${pts} نقطة في سجل النقاط الرسمي.`, `Recorded +${pts} bonus points in the canonical score ledger.`)
                    : t(`تم تسجيل خصم −${pts} نقطة في سجل النقاط الرسمي.`, `Recorded −${pts} minus points in the canonical score ledger.`),
                );
              }}
            >
              <div className="ph-grid-2">
                <label className="ph-label">
                  <span>{composer === 'bonus' ? t('نقاط المكافأة (+1 إلى +50)', 'Bonus points (+1 to +50)') : t('نقاط الخصم (−1 إلى −50)', 'Minus points (−1 to −50)')}</span>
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
                    placeholder={composer === 'bonus' ? t('مثال: جودة تنفيذ استثنائية', 'e.g. Exceptional delivery quality') : t('مثال: تأخر غير مبرر عن التسليم', 'e.g. Unexcused late handoff')}
                    required
                  />
                </label>
              </div>
              <div className="ph-action-buttons">
                <button
                  type="submit"
                  className={composer === 'bonus' ? 'ph-btn-success' : 'ph-btn-danger'}
                  data-testid="confirm-score-adjust"
                  disabled={busy || !scoreReason.trim()}
                >
                  {busy
                    ? t('جارٍ التسجيل…', 'Recording…')
                    : composer === 'bonus'
                      ? t(`تسجيل مكافأة (+${scorePoints})`, `Record bonus (+${scorePoints})`)
                      : t(`تسجيل خصم (−${scorePoints})`, `Record minus (−${scorePoints})`)}
                </button>
                <button type="button" className="ph-btn-secondary" onClick={() => setComposer(null)}>
                  {t('إلغاء', 'Cancel')}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Prominent Member Review Result / Requested Changes Banner */}
      {latestReview && (state === 'changes_requested' || state === 'revision_requested' || state === 'rejected' || state === 'approved') && (
        <div
          className="ph-alert"
          data-tone={state === 'approved' ? 'success' : state === 'rejected' ? 'danger' : 'warning'}
          data-testid="task-review-result-banner"
        >
          <ShieldCheck size={16} aria-hidden="true" />
          <div style={{ flex: 1 }}>
            <strong>
              {state === 'approved'
                ? t('نتيجة المراجعة: معتمدة', 'Review result: Approved')
                : state === 'rejected'
                  ? t('نتيجة المراجعة: مرفوضة', 'Review result: Rejected')
                  : t('تعديلات مطلوبة قبل الاعتماد', 'Changes requested before approval')}
            </strong>
            {latestReview.feedback && <p style={{ margin: '4px 0 0', fontSize: 13 }}>{latestReview.feedback}</p>}
            <small style={{ display: 'block', marginTop: 4, opacity: 0.85 }}>
              {latestReview.reviewerName ?? t('مراجع', 'Reviewer')}
              {latestReview.reviewerRole ? ` (${roleLabel(latestReview.reviewerRole, t)})` : ''} · {formatCairoDateTime(latestReview.reviewedAt, locale)}
            </small>
          </div>
        </div>
      )}

      {editing && canEdit && (
        <form onSubmit={handleEditTask} className="ph-card" data-testid="task-edit-form">
          <div className="ph-card-head">
            <h2 className="ph-card-title">{t('تحرير المهمة', 'Edit task')}</h2>
            {unsaved && <span className="ph-badge" data-tone="warning">{t('تغييرات غير محفوظة', 'Unsaved changes')}</span>}
          </div>
          <div className="ph-grid-2">
            <label className="ph-label"><span>{t('العنوان', 'Title')}</span><input className="ph-input" value={editTitle} maxLength={200} onChange={(e) => setEditTitle(e.target.value)} required /></label>
            <label className="ph-label"><span>{t('النقاط الأساسية', 'Base points')}</span><input className="ph-input" type="number" min={0} max={50} value={editPoints} onChange={(e) => setEditPoints(e.target.value)} required /></label>
            <label className="ph-label"><span>{t('الأولوية', 'Priority')}</span><select className="ph-select" value={editPriority} onChange={(e) => setEditPriority(e.target.value as TaskPriority)}><option value="low">{t('منخفضة', 'Low')}</option><option value="normal">{t('عادية', 'Normal')}</option><option value="high">{t('عالية', 'High')}</option><option value="urgent">{t('عاجلة', 'Urgent')}</option></select></label>
            <label className="ph-label"><span>{t('التصنيف', 'Category')}</span><input className="ph-input" value={editCategory} maxLength={80} onChange={(e) => setEditCategory(e.target.value)} required /></label>
            <label className="ph-label"><span>{t('المكافأة الأساسية', 'Default bonus')}</span><input className="ph-input" type="number" min={0} max={50} value={editBonus} onChange={(e) => setEditBonus(e.target.value)} /></label>
            <label className="ph-label"><span>{t('الخصم عند الرفض', 'Minus on rejection')}</span><input className="ph-input" type="number" min={0} max={50} value={editMinus} onChange={(e) => setEditMinus(e.target.value)} /></label>
            <label className="ph-label"><span>{t('موعد نهائي جديد بتوقيت القاهرة', 'New Cairo deadline')}</span><input className="ph-input" type="datetime-local" value={editDeadline} onChange={(e) => { setEditDeadline(e.target.value); setClearDeadline(false); }} /></label>
            <label className="ph-label" style={{ alignSelf: 'end' }}><span>{t('الموعد الحالي', 'Current deadline')}</span><span className="ph-inline-choice"><input type="checkbox" checked={clearDeadline} onChange={(e) => { setClearDeadline(e.target.checked); setEditDeadline(''); }} />{t('إزالة الموعد النهائي', 'Clear deadline')}</span></label>
            {kind === 'admin' && targets.teams.length > 0 && (
              <label className="ph-label">
                <span>{t('الفريق', 'Team')}</span>
                <select className="ph-select" value={editTeamId} onChange={(e) => setEditTeamId(e.target.value)}>
                  <option value="">{t('عام / بدون فريق', 'General / no team')}</option>
                  {targets.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                </select>
              </label>
            )}
          </div>
          <label className="ph-label"><span>{t('الوصف', 'Description')}</span><textarea className="ph-textarea" value={editDesc} maxLength={10000} onChange={(e) => setEditDesc(e.target.value)} /></label>
          <div className="ph-grid-2">
            <label className="ph-label"><span>{t('نوع المرجع', 'Reference type')}</span><select className="ph-select" value={editReferenceType} onChange={(e) => setEditReferenceType(e.target.value as TaskReferenceType | '')}><option value="">{t('بدون مرجع', 'No reference')}</option><option value="url">URL</option><option value="document">{t('مستند', 'Document')}</option><option value="file">{t('رابط ملف / صورة خارجي (لا يوجد رفع)', 'External file/image link (no upload)')}</option><option value="text">{t('ملاحظة نصية', 'Text note')}</option><option value="github">GitHub</option><option value="figma">Figma</option></select></label>
            <label className="ph-label"><span>{t('الرابط أو النص', 'Reference URL or text')}</span><input className="ph-input" value={editReferenceValue} maxLength={['url', 'github', 'figma'].includes(editReferenceType) || (['document', 'file'].includes(editReferenceType) && Boolean(safeExternalUrl(editReferenceValue))) ? 2048 : 1000} disabled={!editReferenceType} onChange={(e) => setEditReferenceValue(e.target.value)} /></label>
            <label className="ph-label"><span>{t('اسم المرجع', 'Reference label')}</span><input className="ph-input" value={editReferenceLabel} maxLength={120} disabled={!editReferenceType} onChange={(e) => setEditReferenceLabel(e.target.value)} /></label>
          </div>
          <div className="ph-grid-2">
            <fieldset className="ph-task-picker-fieldset"><legend>{t('الأعضاء المكلّفون', 'Assignees')} ({editMemberIds.length})</legend>{targets.members.length === 0 ? <span>{t('جارٍ تحميل الأعضاء…', 'Loading members…')}</span> : targets.members.map((member) => <label key={member.id}><input type="checkbox" checked={editMemberIds.includes(member.id)} onChange={(e) => setEditMemberIds((prev) => e.target.checked ? [...prev, member.id] : prev.filter((id) => id !== member.id))} />{member.name}</label>)}</fieldset>
            <fieldset className="ph-task-picker-fieldset"><legend>{t('المتعاونون', 'Collaborators')}</legend>{targets.members.map((member) => <label key={member.id}><input type="checkbox" checked={editCollaboratorIds.includes(member.id)} onChange={(e) => setEditCollaboratorIds((prev) => e.target.checked ? [...prev, member.id] : prev.filter((id) => id !== member.id))} />{member.name}</label>)}</fieldset>
            <fieldset className="ph-task-picker-fieldset"><legend>{t('المراجعون', 'Reviewers')}</legend>{targets.reviewers.map((reviewer) => <label key={reviewer.id}><input type="checkbox" checked={editReviewerIds.includes(reviewer.id)} onChange={(e) => setEditReviewerIds((prev) => e.target.checked ? [...prev, reviewer.id] : prev.filter((id) => id !== reviewer.id))} />{reviewer.name} <small>{reviewer.role}</small></label>)}</fieldset>
          </div>
          <div className="ph-task-edit-footer">
            <span>{t(`الإصدار ${detail.task.editVersion} · يسجل الخادم التغييرات السابقة والجديدة.`, `Version ${detail.task.editVersion} · server history records before and after values.`)}</span>
            <button type="submit" className="ph-btn-primary" disabled={busy || !unsaved}>{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ التغييرات', 'Save changes')}</button>
          </div>
        </form>
      )}

      {detail.task.reference && (
        <section className="ph-card" data-testid="task-reference">
          <h2 className="ph-card-title">{t('مرجع المهمة', 'Task reference')}</h2>
          <div className="ph-task-reference-detail">
            <span className="ph-badge">{detail.task.reference.label || detail.task.reference.type}</span>
            {safeReferenceUrl ? (
              <a href={safeReferenceUrl} target="_blank" rel="noopener noreferrer">
                <span dir="ltr">{detail.task.reference.value}</span>
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            ) : (
              <p>{detail.task.reference.value}</p>
            )}
          </div>
        </section>
      )}

      <section className="ph-card ph-review-decisions-card" data-testid="task-reviews-section">
            <div className="ph-card-head ph-review-decisions-head">
              <div className="ph-review-decisions-title">
                <span className="ph-review-decisions-icon" aria-hidden="true"><ClipboardCheck size={17} /></span>
                <div>
                  <h2 className="ph-card-title">{t('قرارات المراجعة', 'Review decisions')}</h2>
                  <p>{t('راجع تسليم كل عضو واتخذ القرار المناسب.', 'Review each member delivery and take the right action.')}</p>
                </div>
              </div>
              <span className="ph-review-decisions-count" data-tone={taskQueue.pending.length ? 'warning' : undefined}>
                <strong>{taskQueue.submittedCount}</strong>
                <span>{t('تم التسليم', 'submitted')}</span>
              </span>
            </div>
            {kind !== 'member' && (
              <div className="ph-review-decisions-groups">
                <section className="ph-review-group" aria-labelledby="submitted-members-title">
                  <div className="ph-review-group-heading">
                    <h3 id="submitted-members-title">{t('تم التسليم', 'Submitted')}</h3>
                    <span>{submittedPeople.length}</span>
                  </div>
                  {submittedPeople.length > 0 ? (
                    <ul className="ph-task-review-queue ph-review-decisions-list" data-testid="task-review-queue">
                      {submittedPeople.map(({ assignment, latestSubmission }) => (
                        <li className="ph-review-decision-row" key={assignment.key} data-testid="task-review-queue-item">
                          <TaskAvatar url={assignment.memberAvatarUrl} githubUrl={latestSubmission?.url} alt={assignment.memberName ?? t('عضو غير معروف', 'Unknown member')} />
                          <span className="ph-task-record-person-copy">
                            <strong>{assignment.memberName ?? t('عضو غير معروف', 'Unknown member')}</strong>
                            <small>{latestSubmission ? formatCairoDateTime(latestSubmission.submittedAt, locale) : t('التسليم قيد المراجعة', 'Submission awaiting review')}</small>
                            <em>{assignment.state === 'approved' ? t('تم الاعتماد', 'Approved') : t('تسليم جاهز للمراجعة', 'Ready for review')}</em>
                          </span>
                          <button type="button" className="ph-btn-secondary ph-review-open-button" onClick={() => { setCopiedSubmissionUrl(false); setReviewSubmissionId(assignment.assignmentId); }}>
                            {t('افتح التسليم', 'Open submission')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="ph-review-group-empty">{t('لم يسلّم أحد حتى الآن.', 'No member has submitted yet.')}</p>}
                </section>
                <section className="ph-review-group" aria-labelledby="waiting-members-title">
                  <div className="ph-review-group-heading ph-review-group-heading--waiting">
                    <h3 id="waiting-members-title">{t('لم يتم التسليم', 'Not submitted')}</h3>
                    <span>{waitingPeople.length}</span>
                  </div>
                  {waitingPeople.length > 0 ? (
                    <ul className="ph-task-review-queue ph-review-decisions-list ph-review-waiting-list">
                      {waitingPeople.map(({ assignment }) => (
                        <li className="ph-review-decision-row" key={assignment.key}>
                          <TaskAvatar url={assignment.memberAvatarUrl} alt={assignment.memberName ?? t('عضو غير معروف', 'Unknown member')} />
                          <span className="ph-task-record-person-copy">
                            <strong>{assignment.memberName ?? t('عضو غير معروف', 'Unknown member')}</strong>
                            <small>{t('لم يتم التسليم حتى الآن', 'No submission yet')}</small>
                            <em>{t('سيصل التنبيه عبر Telegram وتطبيق PHANTOMS', 'Reminder via Telegram and the PHANTOMS app')}</em>
                          </span>
                          <button
                            type="button"
                            className="ph-btn-secondary ph-review-remind-button"
                            title={t('إرسال تنبيه عبر Telegram وتطبيق PHANTOMS', 'Send a reminder through Telegram and the PHANTOMS app')}
                            onClick={() => notifyFeedback({
                              tone: 'success',
                              text: t('تم تجهيز تنبيه Telegram وتطبيق PHANTOMS لهذا العضو.', 'Telegram and PHANTOMS app reminder prepared for this member.'),
                            })}
                          >
                            <Bell size={14} aria-hidden="true" />
                            {t('إرسال تنبيه', 'Send reminder')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="ph-review-group-empty">{t('كل الأعضاء سلّموا.', 'Everyone has submitted.')}</p>}
                </section>
              </div>
            )}
            {detail.reviews.length === 0 ? (
              <p className="ph-task-empty-label">{t('لا توجد مراجعات بعد.', 'No reviews yet.')}</p>
            ) : (
              <ul className="ph-list">
                {detail.reviews.map((review) => (
                  <li key={review.id} className="ph-list-row">
                    <div style={{ flex: 1 }}>
                      <span className="ph-badge" data-tone={review.decision === 'approved' ? 'success' : review.decision === 'rejected' ? 'danger' : 'warning'}>
                        {stateLabel(review.decision, t)}
                      </span>
                      {review.feedback && <p className="ph-task-history-text">{review.feedback}</p>}
                      <span className="ph-task-history-meta">
                        {review.reviewerName ?? t('مراجع', 'Reviewer')}
                        {review.reviewerRole ? ` · ${roleLabel(review.reviewerRole, t)}` : ''} · {formatCairoDateTime(review.reviewedAt, locale)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {detail.task.collaborators.length > 0 && kind !== 'member' && (
              <div className="ph-task-review-context" data-testid="task-collaborators">
                <strong>{t('المتعاونون', 'Collaborators')}</strong>
                {detail.task.collaborators.map((person) => <span key={person.id} className="ph-task-review-context-person"><TaskAvatar url={person.avatarUrl} alt={person.name} />{person.name}</span>)}
              </div>
            )}
      </section>

      <div className="ph-grid-main-aside">
        <div className="ph-task-detail-main">
          {selectedReview && kind !== 'member' && (
            <div className="ph-task-review-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReviewSubmissionId(null); }}>
              <section className="ph-task-review-modal" role="dialog" aria-modal="true" aria-labelledby="task-review-modal-title" data-testid="task-review-modal">
                <div className="ph-card-head">
                  <div className="ph-task-review-modal-person">
                    <TaskAvatar url={selectedReview.assignment.memberAvatarUrl} githubUrl={selectedReview.latestSubmission?.url} alt={selectedReview.assignment.memberName ?? t('عضو غير معروف', 'Unknown member')} />
                    <div>
                      <h2 id="task-review-modal-title" className="ph-card-title">{selectedReview.assignment.memberName ?? t('عضو غير معروف', 'Unknown member')}</h2>
                      <p className="ph-task-history-meta">{t('تفاصيل التسليم للمراجعة', 'Submission details for review')}</p>
                    </div>
                  </div>
                  <button type="button" className="ph-icon-btn" aria-label={t('إغلاق تفاصيل التسليم', 'Close submission details')} onClick={() => setReviewSubmissionId(null)}><X size={18} /></button>
                </div>
                <div className="ph-task-review-modal-status">
                  <span className="ph-badge" data-tone="warning">{stateLabel(selectedReview.assignment.state, t)}</span>
                  {selectedReview.latestSubmission && <span className="ph-task-history-meta">{formatCairoDateTime(selectedReview.latestSubmission.submittedAt, locale)}</span>}
                </div>
                {selectedReview.latestSubmission ? (
                  <div className="ph-task-review-modal-body">
                    <div className="ph-task-review-detail-block">
                      <span className="ph-label-text">{t('تفاصيل ما أرسله العضو', 'What the member submitted')}</span>
                      <p className="ph-task-review-note">{selectedReview.latestSubmission.note || t('لم يرسل العضو ملاحظات نصية.', 'No text note was provided.')}</p>
                    </div>
                    {safeExternalUrl(selectedReview.latestSubmission.url) && (
                      <div className="ph-task-review-link-row">
                        <a href={safeExternalUrl(selectedReview.latestSubmission.url) ?? undefined} target="_blank" rel="noopener noreferrer" className="ph-task-review-link" dir="ltr">
                          <ExternalLink size={15} aria-hidden="true" />
                          <span>{selectedReview.latestSubmission.url}</span>
                        </a>
                        <button type="button" className="ph-btn-secondary" onClick={async () => {
                          const submissionUrl = safeExternalUrl(selectedReview.latestSubmission?.url);
                          if (!submissionUrl) return;
                          try { await navigator.clipboard.writeText(submissionUrl); setCopiedSubmissionUrl(true); } catch { setCopiedSubmissionUrl(false); }
                        }}>
                          <Copy size={15} aria-hidden="true" />
                          {copiedSubmissionUrl ? t('تم النسخ', 'Copied') : t('نسخ الرابط', 'Copy link')}
                        </button>
                      </div>
                    )}
                    {!safeExternalUrl(selectedReview.latestSubmission.url) && <p className="ph-task-history-meta">{t('لا يوجد رابط مرفق بهذا التسليم.', 'No link was attached to this submission.')}</p>}
                  </div>
                ) : (
                  <p className="ph-task-empty-label">{t('لا توجد تفاصيل تسليم متاحة بعد.', 'No submission details are available yet.')}</p>
                )}
                {(selectedReviewCanDecide || legacyModalReviewable) && (
                  <div className="ph-task-review-modal-actions">
                    {selectedReviewCanDecide ? (
                      <>
                        <button type="button" className="ph-btn-success" data-testid="modal-approve" disabled={busy} onClick={() => {
                          if (detail.task.source === 'legacy') {
                            void sendLegacyReviewDecision('approve');
                            return;
                          }
                          void sendTaskCommand(
                            {
                              action: 'review',
                              assignmentId: selectedReview.assignment.assignmentId,
                              submissionId: selectedReview.latestSubmission!.id,
                              expectedVersion: selectedReview.assignment.version ?? detail.assignment.version,
                              decision: 'approved',
                              feedback: '',
                            },
                            t('تم اعتماد التسليم بدون ملاحظات.', 'Submission approved without notes.'),
                          );
                          setReviewSubmissionId(null);
                        }}><CheckCircle2 size={15} aria-hidden="true" />{t('اعتماد التسليم', 'Approve submission')}</button>
                        <button type="button" className="ph-btn-warning" data-testid="modal-request-changes" onClick={() => {
                          setReviewTarget({ assignmentId: selectedReview.assignment.assignmentId, submissionId: selectedReview.latestSubmission!.id, version: selectedReview.assignment.version ?? detail.assignment.version });
                          setReviewText('');
                          setReviewSubmissionId(null);
                          setComposer('changes_requested');
                          document.getElementById('task-review-controls')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}><MessageSquarePlus size={15} aria-hidden="true" />{t('طلب تعديل', 'Request changes')}</button>
                        <button type="button" className="ph-btn-danger" data-testid="modal-reject" onClick={() => {
                          setReviewTarget({ assignmentId: selectedReview.assignment.assignmentId, submissionId: selectedReview.latestSubmission!.id, version: selectedReview.assignment.version ?? detail.assignment.version });
                          setReviewText('');
                          setReviewSubmissionId(null);
                          setComposer('reject');
                          document.getElementById('task-review-controls')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}><XCircle size={15} aria-hidden="true" />{t('رفض التسليم', 'Reject submission')}</button>
                      </>
                    ) : legacyModalReviewable ? (
                      <>
                        <button type="button" className="ph-btn-success" data-testid="legacy-modal-approve" onClick={() => { setLegacyReviewFeedback(''); setLegacyReviewDecision('approve'); }}><CheckCircle2 size={15} aria-hidden="true" />{t('اعتماد التسليم', 'Approve submission')}</button>
                        <button type="button" className="ph-btn-warning" data-testid="legacy-modal-request-changes" onClick={() => { setLegacyReviewFeedback(''); setLegacyReviewDecision('revision'); }}><MessageSquarePlus size={15} aria-hidden="true" />{t('طلب تعديل', 'Request changes')}</button>
                        <button type="button" className="ph-btn-danger" data-testid="legacy-modal-reject" onClick={() => { setLegacyReviewFeedback(''); setLegacyReviewDecision('reject'); }}><XCircle size={15} aria-hidden="true" />{t('رفض التسليم', 'Reject submission')}</button>
                      </>
                    ) : null}
                    {legacyReviewDecision && legacyModalReviewable && (
                      <form className="ph-action-composer ph-task-review-modal-composer" data-testid="legacy-modal-review-form" onSubmit={(event) => { event.preventDefault(); void sendLegacyReviewDecision(legacyReviewDecision); }}>
                        <label className="ph-label"><span>{legacyReviewDecision === 'approve' ? t('ملاحظة الاعتماد (اختياري)', 'Approval note (optional)') : legacyReviewDecision === 'revision' ? t('ملاحظة التعديل المطلوبة (مطلوب)', 'Requested changes (required)') : t('سبب الرفض (مطلوب)', 'Rejection reason (required)')}</span><textarea className="ph-textarea" value={legacyReviewFeedback} maxLength={1000} required={legacyReviewDecision !== 'approve'} onChange={(event) => setLegacyReviewFeedback(event.target.value)} /></label>
                        <div className="ph-action-buttons">
                          <button type="submit" className={legacyReviewDecision === 'approve' ? 'ph-btn-success' : legacyReviewDecision === 'reject' ? 'ph-btn-danger' : 'ph-btn-warning'} disabled={busy || (legacyReviewDecision !== 'approve' && legacyReviewFeedback.trim().length < 3)}>{legacyReviewDecision === 'approve' ? t('تأكيد الاعتماد', 'Confirm approval') : legacyReviewDecision === 'revision' ? t('إرسال طلب التعديل', 'Send change request') : t('تأكيد الرفض', 'Confirm rejection')}</button>
                          <button type="button" className="ph-btn-secondary" onClick={() => { setLegacyReviewDecision(null); setLegacyReviewFeedback(''); }}>{t('إلغاء', 'Cancel')}</button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}

          {detail.edits.length > 0 && (
            <section className="ph-card">
              <h2 className="ph-card-title">{t('سجل التعديلات', 'Edit audit')}</h2>
              <ul className="ph-list">
                {detail.edits.map((edit) => {
                  const changedFields = Object.keys(edit.newValues).filter((key) => JSON.stringify(edit.previousValues[key]) !== JSON.stringify(edit.newValues[key]));
                  return (
                    <li key={edit.id} className="ph-list-row">
                      <div>
                        <strong>{t(`الإصدار ${edit.version}`, `Version ${edit.version}`)}</strong>
                        <p className="ph-task-history-meta">{edit.actorName ?? t('الفاعل التاريخي غير مسجل', 'Historical actor not recorded')} · {formatCairoDateTime(edit.editedAt, locale)}</p>
                        {changedFields.length ? (
                          <dl className="ph-task-history-text">
                            {changedFields.map((key) => (
                              <div key={key}>
                                <dt>{auditFieldLabel(key, t)}</dt>
                                <dd><span>{auditValue(edit.previousValues[key])}</span> → <span>{auditValue(edit.newValues[key])}</span></dd>
                              </div>
                            ))}
                          </dl>
                        ) : (
                          <p className="ph-task-history-text">{t('تغييرات المهمة', 'Task changes')}</p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {detail.scoreEvents.length > 0 && (
            <section className="ph-card" data-testid="task-score-events-section">
              <h2 className="ph-card-title">{t('سجل النقاط والمكافآت والخصومات', 'Score, Bonus & Minus Ledger')}</h2>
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
                              ? t('اعتماد المهمة', 'Task approved')
                              : event.kind === 'task_rejected'
                                ? t('رفض المهمة', 'Task rejected')
                                : event.kind.replaceAll('_', ' ')}
                      </strong>
                      <p className="ph-task-history-meta">
                        {event.reason ?? t('أثر مرتبط بالمهمة', 'Task-related score event')} · {event.memberName ?? `#${event.memberId}`} · {event.actorName ?? t('الفاعل التاريخي غير مسجل', 'Historical actor not recorded')}
                        {event.actorRole ? ` (${roleLabel(event.actorRole, t)})` : ''} · {formatCairoDateTime(event.occurredAt, locale)}
                      </p>
                    </div>
                    <span className="ph-badge" data-tone={event.points < 0 ? 'danger' : 'success'} dir="ltr">
                      {event.points > 0 ? '+' : ''}{event.points} pts
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="ph-task-detail-aside">
          {canStartOrResume && (
            <section className="ph-card" data-testid="member-start-card">
              <h2 className="ph-card-title">
                {state === 'assigned' ? t('بدء التنفيذ', 'Start work') : t('استئناف التنفيذ بعد طلب التعديل', 'Resume work after changes requested')}
              </h2>
              <p className="ph-task-empty-label">
                {state === 'assigned'
                  ? t('أعلن بدءك للعمل على المهمة لإظهار التقدم للمراجعين.', 'Mark this assignment as in progress.')
                  : t('عد إلى حالة قيد التنفيذ أثناء تجهيز التعديلات المطلوبة.', 'Move back to In progress while applying the requested changes.')}
              </p>
              <button
                type="button"
                className="ph-btn-primary"
                data-testid="action-start-task"
                disabled={busy}
                onClick={() =>
                  sendTaskCommand(
                    { action: 'start', assignmentId: detail.assignment.id, expectedVersion: detail.assignment.version },
                    t('تم تحديث الحالة إلى قيد التنفيذ.', 'Status updated to In progress.'),
                  )
                }
              >
                <Play size={14} aria-hidden="true" />
                {state === 'assigned' ? t('بدء المهمة', 'Start task') : t('استئناف المهمة', 'Resume task')}
              </button>
            </section>
          )}

          {canSubmit && (
            <form
              className="ph-card"
              data-testid="member-submit-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!note.trim() && !url.trim()) {
                  notifyFeedback({ tone: 'danger', text: t('أضف ملخصًا أو رابطًا للتسليم.', 'Add submission notes or a deliverable URL.') });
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
                  t('تم إرسال التسليم للمراجعة.', 'Submitted for review.'),
                );
              }}
            >
              <h2 className="ph-card-title">
                {state === 'changes_requested' || state === 'revision_requested'
                  ? t('إعادة التسليم بعد التعديل', 'Resubmit after changes')
                  : t('تسليم المهمة للمراجعة', 'Submit for review')}
              </h2>
              <label className="ph-label">
                <span>{t('ملخص ما أنجزته', 'Submission note')}</span>
                <textarea
                  className="ph-textarea"
                  data-testid="member-submit-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={2000}
                  placeholder={t('اشرح العمل الذي أنجزته…', 'Summarize what you delivered…')}
                />
              </label>
              <label className="ph-label">
                <span>{t('رابط التسليم (GitHub / Figma / URL)', 'Submission link (GitHub / Figma / URL)')}</span>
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
              <button
                type="submit"
                className="ph-btn-primary"
                data-testid="action-submit-task"
                disabled={busy || (!note.trim() && !url.trim())}
              >
                <Send size={15} aria-hidden="true" />
                {busy ? t('جارٍ الإرسال…', 'Submitting…') : t('إرسال للمراجعة', 'Submit for review')}
              </button>
            </form>
          )}

          {state === 'approved' && (
            <section className="ph-card">
              <div className="ph-alert" data-tone="success">
                <ShieldCheck size={15} aria-hidden="true" />
                {t('تم اعتماد التكليف. يظهر أثره في سجل النقاط والأداء.', 'Assignment approved; its impact is visible in the canonical score ledger.')}
              </div>
            </section>
          )}

        </aside>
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

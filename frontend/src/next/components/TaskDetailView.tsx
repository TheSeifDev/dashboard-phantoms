'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { ArrowLeft, ArrowRight, Award, CheckCircle2, Clock3, ExternalLink, History, Pencil, Send, ShieldCheck } from 'lucide-react';
import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';
import { safeExternalUrl } from '../lib/safe-url';
import { clearTaskIdempotencyKey, taskIdempotencyKey } from '../tasks/idempotency';
import { taskEditScopeForTask } from '../tasks/task-edit-scope';
import type { CanonicalTaskDetail, TaskPerson, TaskPriority, TaskReferenceType, TaskState } from '../server/tasks-types';

type PickerTargets = {
  members: Array<{ id: number; name: string }>;
  teams: Array<{ id: string; name: string }>;
  reviewers: Array<{ id: string; name: string; role: string }>;
};

function readTargetRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
}

function stateLabel(state: TaskState, t: (ar: string, en: string) => string): string {
  const labels: Record<string, [string, string]> = {
    assigned: ['مُكلَّفة', 'Assigned'],
    started: ['قيد التنفيذ', 'In progress'],
    in_progress: ['قيد التنفيذ', 'In progress'],
    submitted: ['تحت المراجعة', 'Under review'],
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

function timelineEventLabel(type: string, t: (ar: string, en: string) => string): string {
  const labels: Record<string, [string, string]> = {
    created: ['تم إنشاء المهمة', 'Task created'],
    task_created: ['تم إنشاء المهمة', 'Task created'],
    updated: ['تم تحديث المهمة', 'Task updated'],
    task_updated: ['تم تحديث المهمة', 'Task updated'],
    assigned: ['تم إسناد المهمة', 'Task assigned'],
    task_assigned: ['تم إسناد المهمة', 'Task assigned'],
    started: ['بدأ العمل', 'Work started'],
    task_started: ['بدأ العمل', 'Work started'],
    submitted: ['تم التسليم للمراجعة', 'Work submitted for review'],
    task_submitted: ['تم التسليم للمراجعة', 'Work submitted for review'],
    reviewed: ['تمت مراجعة التسليم', 'Submission reviewed'],
    approved: ['تم اعتماد المهمة', 'Task approved'],
    task_approved: ['تم اعتماد المهمة', 'Task approved'],
    rejected: ['تم رفض التسليم', 'Submission rejected'],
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

function TaskPeopleDetail({ detail }: { detail: CanonicalTaskDetail }) {
  const { t } = useLocale();
  const groups: Array<{ label: string; people: TaskPerson[] }> = [
    { label: t('مكلّفون', 'Assigned to'), people: detail.task.assignedMembers },
    { label: t('متعاونون', 'Collaborators'), people: detail.task.collaborators },
    { label: t('مراجعون', 'Reviewers'), people: detail.task.reviewers },
  ].filter((group) => group.people.length > 0);
  return (
    <section className="ph-card" data-testid="task-detail-people">
      <h2 className="ph-card-title">{t('الأشخاص المرتبطون', 'People')}</h2>
      <div className="ph-task-people">
        {groups.map((group) => (
          <div key={group.label} className="ph-task-people-row">
            <strong className="ph-task-people-label">{group.label}</strong>
            <span className="ph-task-people-names" title={group.people.map((person) => person.name).join(', ')}>
              {group.people.slice(0, 6).map((person) => (
                <span key={person.id} className="ph-task-person" title={person.role ?? undefined}>
                  {person.avatarUrl ? <img src={person.avatarUrl} alt="" loading="lazy" /> : <span aria-hidden="true">{person.name.slice(0, 1).toUpperCase()}</span>}
                  {person.name}{person.role ? ` · ${person.role}` : ''}
                </span>
              ))}
              {group.people.length > 6 && <span className="ph-badge" aria-label={t(`${group.people.length - 6} أعضاء إضافيون غير معروضين`, `${group.people.length - 6} additional people not shown`)} title={group.people.slice(6).map((person) => person.name).join(', ')}>+{group.people.length - 6}</span>}
            </span>
          </div>
        ))}
        {detail.task.createdByName && (
          <div className="ph-task-people-row"><strong className="ph-task-people-label">{t('أنشأها', 'Created by')}</strong><span>{detail.task.createdByName}</span></div>
        )}
        {detail.task.teamName && (
          <div className="ph-task-people-row"><strong className="ph-task-people-label">{t('الفريق', 'Team')}</strong><span>{detail.task.teamName}</span></div>
        )}
      </div>
    </section>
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
  const [note, setNote] = useState('');
  const [url, setUrl] = useState('');
  const [decision, setDecision] = useState<'approved' | 'revision_requested' | 'rejected'>('approved');
  const [reviewText, setReviewText] = useState('');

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

  const canEdit = detail.task.actionable && kind !== 'member' && detail.permissions.isManager;
  const collaboratorOnlyView = kind === 'member' && detail.permissions.isCollaborator && !detail.permissions.isAssignee;
  const state = detail.assignment.state;
  const canStart = detail.task.actionable && kind === 'member' && detail.permissions.isAssignee && state === 'assigned';
  const canSubmit = detail.task.actionable && kind === 'member' && detail.permissions.isAssignee && ['assigned', 'in_progress', 'changes_requested'].includes(state);
  const canReview = detail.task.actionable && kind !== 'member' && (detail.permissions.isManager || detail.permissions.isReviewer) && state === 'under_review' && Boolean(detail.latestSubmissionId);
  const canReject = canReview;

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
        setFeedback({ tone: 'danger', text: locale === 'ar' ? 'تعذر تحميل أعضاء الفريق وخيارات المراجعة.' : 'Could not load team members and reviewer options.' });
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
    setFeedback(null);
    const requestBody = { workspace: { kind, ...(teamId ? { teamId } : {}) }, payload };
    const action = typeof payload.action === 'string' ? payload.action : 'unknown';
    const assignmentId = typeof payload.assignmentId === 'string' ? payload.assignmentId : 'none';
    const intent = `task-command:${detail.task.id}:${assignmentId}:${action}`;
    try {
      const response = await fetch('/api/work/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': taskIdempotencyKey(intent, requestBody) },
        body: JSON.stringify(requestBody),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        setFeedback({ tone: 'danger', text: response.status === 409
          ? t('تم تحديث المهمة من جلسة أخرى. حدّث الصفحة وأعد المحاولة.', 'This task changed elsewhere. Refresh and retry.')
          : body.error || t('تعذر تنفيذ الإجراء.', 'Action failed.') });
        return;
      }
      clearTaskIdempotencyKey(intent, requestBody);
      setFeedback({ tone: 'success', text: successText });
      setNote('');
      setUrl('');
      setReviewText('');
      router.refresh();
    } catch {
      setFeedback({ tone: 'danger', text: t('تعذر الاتصال بالخادم. لم يُؤكّد الإرسال؛ أعد المحاولة بأمان.', 'Network error. The action was not confirmed; retry safely.') });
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
      setFeedback({ tone: 'danger', text: t('تحقق من العنوان والوصف والأعضاء والنقاط والمكافأة والخصم والتصنيف والمرجع.', 'Check title, description, assignees, points, bonus/minus, category, and reference values.') });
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
    setFeedback(null);
    try {
      const response = await fetch('/api/work/task-edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': taskIdempotencyKey(intent, requestBody) },
        body: JSON.stringify(requestBody),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        setFeedback({ tone: 'danger', text: response.status === 409
          ? t('تعارض إصدار — حُدّثت المهمة للتو. حدّث الصفحة.', 'Version conflict — refresh and try again.')
          : body.error || t('تعذر حفظ تعديلات المهمة.', 'Could not save task changes.') });
        return;
      }
      clearTaskIdempotencyKey(intent, requestBody);
      setEditing(false);
      setFeedback({ tone: 'success', text: t('تم حفظ التعديلات وسجلها.', 'Changes saved and audited.') });
      router.refresh();
    } catch {
      setFeedback({ tone: 'danger', text: t('تعذر الاتصال بالخادم. لم يُؤكّد حفظ التعديلات؛ أعد المحاولة بأمان.', 'Network error. The edit was not confirmed; retry safely.') });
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

  const statusTone = state === 'approved' ? 'success' : state === 'rejected' ? 'danger' : state === 'under_review' ? 'warning' : 'primary';
  const safeReferenceUrl = detail.task.reference ? safeExternalUrl(detail.task.reference.value) : null;
  const currentAssignment = detail.task.assignments.find((assignment) => assignment.assignmentId === detail.assignment.id);

  return (
    <div className="ph-page" data-testid="task-detail" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <section className="ph-page-header">
        <div>
          <Link href={backHref} onClick={handleBackNavigation} className="ph-page-kicker" style={{ textDecoration: 'none', marginBottom: 8 }}>
            {locale === 'ar' ? <ArrowRight size={14} aria-hidden="true" /> : <ArrowLeft size={14} aria-hidden="true" />}<span>{t('العودة إلى قائمة المهام', 'Back to tasks')}</span>
          </Link>
          <h1 className="ph-page-title">{detail.task.title}</h1>
          {detail.task.description && <p className="ph-page-desc">{detail.task.description}</p>}
          <div className="ph-task-detail-badges">
            {collaboratorOnlyView
              ? <span className="ph-badge" data-tone="primary" data-testid="task-collaborator-view">{t('متعاون · عرض فقط', 'Collaborator · view only')}</span>
              : <span className="ph-badge" data-tone={statusTone}>{stateLabel(state, t)}</span>}
            <span className="ph-badge" data-tone="primary">+{detail.task.points} {t('نقطة أساسية', 'base pts')}</span>
            {detail.task.bonus > 0 && <span className="ph-badge" data-tone="success">+{detail.task.bonus} {t('مكافأة', 'bonus')}</span>}
            {detail.task.minus > 0 && <span className="ph-badge" data-tone="danger">−{detail.task.minus} {t('خصم', 'minus')}</span>}
            <span className="ph-badge" data-tone={detail.task.scoreImpact < 0 ? 'danger' : 'success'}><Award size={13} aria-hidden="true" />{detail.task.scoreImpact > 0 ? '+' : ''}{detail.task.scoreImpact} {t('أثر النقاط', 'score impact')}</span>
            {detail.task.deadline && <span className="ph-badge"><Clock3 size={13} aria-hidden="true" />{formatCairoDateTime(detail.task.deadline, locale)}</span>}
            {detail.task.taskUpdatedAt && <span className="ph-badge">{t('آخر تحديث', 'Updated')}: {formatCairoDateTime(detail.task.taskUpdatedAt, locale)}</span>}
            <span className="ph-badge">{detail.task.priority}</span>
            {detail.task.category && <span className="ph-badge">{detail.task.category}</span>}
          </div>
        </div>
        {canEdit && <button type="button" className="ph-btn-secondary" onClick={() => editing ? closeEditor() : setEditing(true)}>
          <Pencil size={14} aria-hidden="true" />{editing ? t('إغلاق التحرير', 'Close editor') : t('تعديل المهمة', 'Edit task')}
        </button>}
      </section>

      {feedback && <div className="ph-alert" data-tone={feedback.tone} role="status">{feedback.text}</div>}

      {!detail.task.actionable && detail.task.source === 'legacy' && <div className="ph-alert" data-tone="warning" data-testid="legacy-task-readonly">{t('هذه مهمة تاريخية للعرض فقط؛ سجل التسليم والمراجعة التفصيلي غير متاح قبل نموذج المهام الحالي.', 'This historical task is read-only; detailed submission and review history was not retained in the current task model.')}</div>}

      {editing && canEdit && (
        <form onSubmit={handleEditTask} className="ph-card" data-testid="task-edit-form">
          <div className="ph-card-head"><h2 className="ph-card-title">{t('تحرير المهمة', 'Edit task')}</h2>{unsaved && <span className="ph-badge" data-tone="warning">{t('تغييرات غير محفوظة', 'Unsaved changes')}</span>}</div>
          <div className="ph-grid-2">
            <label className="ph-label"><span>{t('العنوان', 'Title')}</span><input className="ph-input" value={editTitle} maxLength={200} onChange={(e) => setEditTitle(e.target.value)} required /></label>
            <label className="ph-label"><span>{t('النقاط الأساسية', 'Base points')}</span><input className="ph-input" type="number" min={0} max={50} value={editPoints} onChange={(e) => setEditPoints(e.target.value)} required /></label>
            <label className="ph-label"><span>{t('الأولوية', 'Priority')}</span><select className="ph-select" value={editPriority} onChange={(e) => setEditPriority(e.target.value as TaskPriority)}><option value="low">{t('منخفضة', 'Low')}</option><option value="normal">{t('عادية', 'Normal')}</option><option value="high">{t('عالية', 'High')}</option><option value="urgent">{t('عاجلة', 'Urgent')}</option></select></label>
            <label className="ph-label"><span>{t('التصنيف', 'Category')}</span><input className="ph-input" value={editCategory} maxLength={80} onChange={(e) => setEditCategory(e.target.value)} required /></label>
            <label className="ph-label"><span>{t('المكافأة', 'Bonus')}</span><input className="ph-input" type="number" min={0} max={50} value={editBonus} onChange={(e) => setEditBonus(e.target.value)} /></label>
            <label className="ph-label"><span>{t('الخصم عند الرفض', 'Minus on rejection')}</span><input className="ph-input" type="number" min={0} max={50} value={editMinus} onChange={(e) => setEditMinus(e.target.value)} /></label>
            <label className="ph-label"><span>{t('موعد نهائي جديد بتوقيت القاهرة', 'New Cairo deadline')}</span><input className="ph-input" type="datetime-local" value={editDeadline} onChange={(e) => { setEditDeadline(e.target.value); setClearDeadline(false); }} /></label>
            <label className="ph-label" style={{ alignSelf: 'end' }}><span>{t('الموعد الحالي', 'Current deadline')}</span><span className="ph-inline-choice"><input type="checkbox" checked={clearDeadline} onChange={(e) => { setClearDeadline(e.target.checked); setEditDeadline(''); }} />{t('إزالة الموعد النهائي', 'Clear deadline')}</span></label>
            {kind === 'admin' && targets.teams.length > 0 && <label className="ph-label"><span>{t('الفريق', 'Team')}</span><select className="ph-select" value={editTeamId} onChange={(e) => setEditTeamId(e.target.value)}><option value="">{t('عام / بدون فريق', 'General / no team')}</option>{targets.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>}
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
          <div className="ph-task-edit-footer"><span>{t(`الإصدار ${detail.task.editVersion} · يسجل الخادم التغييرات السابقة والجديدة.`, `Version ${detail.task.editVersion} · server history records before and after values.`)}</span><button type="submit" className="ph-btn-primary" disabled={busy || !unsaved}>{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ التغييرات', 'Save changes')}</button></div>
        </form>
      )}

      <TaskPeopleDetail detail={detail} />

      {detail.task.reference && (
        <section className="ph-card" data-testid="task-reference">
          <h2 className="ph-card-title">{t('مرجع المهمة', 'Task reference')}</h2>
          <div className="ph-task-reference-detail">
            <span className="ph-badge">{detail.task.reference.label || detail.task.reference.type}</span>
            {safeReferenceUrl ? <a href={safeReferenceUrl} target="_blank" rel="noopener noreferrer"><span dir="ltr">{detail.task.reference.value}</span><ExternalLink size={14} aria-hidden="true" /></a> : <p>{detail.task.reference.value}</p>}
          </div>
        </section>
      )}

      <div className="ph-grid-main-aside">
        <div className="ph-task-detail-main">
          <section className="ph-card">
            <div className="ph-card-head"><h2 className="ph-card-title">{t('سجل التسليمات', 'Submission history')}</h2><span className="ph-badge">{detail.submissions.length}</span></div>
            {detail.submissions.length === 0 ? <p className="ph-task-empty-label">{t('لم يتم إرسال أي تسليم بعد.', 'No submissions recorded yet.')}</p> : <ul className="ph-list">{detail.submissions.map((submission, index) => <li key={submission.id} className="ph-list-row"><div style={{ flex: 1 }}><strong>{t(`تسليم #${index + 1}`, `Submission #${index + 1}`)}</strong>{submission.note && <p className="ph-task-history-text">{submission.note}</p>}<span className="ph-task-history-meta">{formatCairoDateTime(submission.submittedAt, locale)}</span></div>{safeExternalUrl(submission.url) && <a href={safeExternalUrl(submission.url) ?? undefined} target="_blank" rel="noopener noreferrer" className="ph-btn-secondary"><ExternalLink size={14} aria-hidden="true" />{t('رابط التسليم', 'Open submission')}</a>}</li>)}</ul>}
          </section>

          <section className="ph-card">
            <div className="ph-card-head"><h2 className="ph-card-title">{t('قرارات المراجعة', 'Review history')}</h2><span className="ph-badge">{detail.reviews.length}</span></div>
            {detail.reviews.length === 0 ? <p className="ph-task-empty-label">{t('لا توجد مراجعات بعد.', 'No reviews yet.')}</p> : <ul className="ph-list">{detail.reviews.map((review) => <li key={review.id} className="ph-list-row"><div style={{ flex: 1 }}><span className="ph-badge" data-tone={review.decision === 'approved' ? 'success' : review.decision === 'rejected' ? 'danger' : 'warning'}>{stateLabel(review.decision, t)}</span>{review.feedback && <p className="ph-task-history-text">{review.feedback}</p>}<span className="ph-task-history-meta">{review.reviewerName ?? t('مراجع', 'Reviewer')} · {formatCairoDateTime(review.reviewedAt, locale)}</span></div></li>)}</ul>}
          </section>

          <section className="ph-card">
            <div className="ph-card-head"><h2 className="ph-card-title">{t('سجل المهمة الكامل', 'Task timeline')}</h2><History size={15} aria-hidden="true" /></div>
            {detail.events.length === 0 ? <p className="ph-task-empty-label">{t('لا توجد أحداث بعد.', 'No events recorded yet.')}</p> : <ol className="ph-task-timeline">{detail.events.map((event) => <li key={`${event.id}:${event.type}`}><span className="ph-task-timeline-dot" /><div><strong>{timelineEventLabel(event.type, t)}</strong>{event.detail && <p>{event.detail}</p>}<small>{event.actorName ?? t('الفاعل التاريخي غير مسجل', 'Historical actor not recorded')}{event.memberName ? ` · ${t(`العضو: ${event.memberName}`, `Affected member: ${event.memberName}`)}` : ''} · {formatCairoDateTime(event.at, locale)}</small></div></li>)}</ol>}
          </section>

          {detail.edits.length > 0 && <section className="ph-card"><h2 className="ph-card-title">{t('سجل التعديلات', 'Edit audit')}</h2><ul className="ph-list">{detail.edits.map((edit) => {
            const changedFields = Object.keys(edit.newValues).filter((key) => JSON.stringify(edit.previousValues[key]) !== JSON.stringify(edit.newValues[key]));
            return <li key={edit.id} className="ph-list-row"><div><strong>{t(`الإصدار ${edit.version}`, `Version ${edit.version}`)}</strong><p className="ph-task-history-meta">{edit.actorName ?? t('الفاعل التاريخي غير مسجل', 'Historical actor not recorded')} · {formatCairoDateTime(edit.editedAt, locale)}</p>{changedFields.length ? <dl className="ph-task-history-text">{changedFields.map((key) => <div key={key}><dt>{auditFieldLabel(key, t)}</dt><dd><span>{auditValue(edit.previousValues[key])}</span> → <span>{auditValue(edit.newValues[key])}</span></dd></div>)}</dl> : <p className="ph-task-history-text">{t('تغييرات المهمة', 'Task changes')}</p>}</div></li>;
          })}</ul></section>}

          {detail.scoreEvents.length > 0 && <section className="ph-card"><h2 className="ph-card-title">{t('أثر النقاط', 'Score impact history')}</h2><ul className="ph-list">{detail.scoreEvents.map((event) => <li key={event.id} className="ph-list-row"><div><strong>{event.kind.replaceAll('_', ' ')}</strong><p className="ph-task-history-meta">{event.reason ?? t('أثر مرتبط بالمهمة', 'Task-related score event')} · {event.memberName ?? `#${event.memberId}`} · {event.actorName ?? t('الفاعل التاريخي غير مسجل', 'Historical actor not recorded')} · {formatCairoDateTime(event.occurredAt, locale)}</p></div><span className="ph-badge" data-tone={event.points < 0 ? 'danger' : 'success'}>{event.points > 0 ? '+' : ''}{event.points} pts</span></li>)}</ul></section>}
        </div>

        <aside className="ph-task-detail-aside">
          {canStart && <section className="ph-card"><h2 className="ph-card-title">{t('بدء التنفيذ', 'Start work')}</h2><p className="ph-task-empty-label">{t('أعلن بدءك للعمل على المهمة لإظهار التقدم للمراجعين.', 'Mark this assignment as in progress.')}</p><button type="button" className="ph-btn-primary" disabled={busy} onClick={() => sendTaskCommand({ action: 'start', assignmentId: detail.assignment.id, expectedVersion: detail.assignment.version }, t('تم بدء العمل.', 'Work started.'))}>{t('بدء المهمة', 'Start task')}</button></section>}

          {canSubmit && <form className="ph-card" onSubmit={(event) => { event.preventDefault(); if (!note.trim() && !url.trim()) { setFeedback({ tone: 'danger', text: t('أضف ملخصًا أو رابطًا للتسليم.', 'Add submission notes or a deliverable URL.') }); return; } sendTaskCommand({ action: 'submit', assignmentId: detail.assignment.id, expectedVersion: detail.assignment.version, note: note.trim(), url: url.trim() || null }, t('تم إرسال التسليم للمراجعة.', 'Submitted for review.')); }}><h2 className="ph-card-title">{state === 'changes_requested' ? t('إعادة التسليم بعد التعديل', 'Resubmit after changes') : t('تسليم المهمة', 'Submit work')}</h2><label className="ph-label"><span>{t('ملخص ما أنجزته (اختياري عند إضافة رابط)', 'Submission notes (optional when providing a URL)')}</span><textarea className="ph-textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder={t('اشرح العمل الذي أنجزته…', 'Summarize what you delivered…')} /></label><label className="ph-label"><span>{t('رابط التسليم (اختياري عند إضافة ملخص)', 'Deliverable URL (optional when providing notes)')}</span><input className="ph-input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} maxLength={2048} placeholder="https://github.com/..." /></label><button type="submit" className="ph-btn-primary" disabled={busy || (!note.trim() && !url.trim())}><Send size={15} aria-hidden="true" />{busy ? t('جارٍ الإرسال…', 'Submitting…') : t('إرسال للمراجعة', 'Submit for review')}</button></form>}

          {canReview && <form className="ph-card" onSubmit={(event) => { event.preventDefault(); const action = decision === 'rejected' ? 'reject' : 'review'; sendTaskCommand({ action, assignmentId: detail.assignment.id, submissionId: detail.latestSubmissionId, expectedVersion: detail.assignment.version, ...(decision === 'rejected' ? {} : { decision }), feedback: reviewText.trim() }, decision === 'approved' ? t('تم الاعتماد وتسجيل أثر النقاط.', 'Approved and score impact recorded.') : decision === 'rejected' ? t('تم رفض التسليم وتسجيل الخصم.', 'Rejected with the configured score impact.') : t('أُرسل طلب التعديل للعضو.', 'Changes requested.')); }}><h2 className="ph-card-title">{t('مراجعة التسليم', 'Review submission')}</h2><label className="ph-label"><span>{t('القرار', 'Decision')}</span><select className="ph-select" value={decision} onChange={(e) => setDecision(e.target.value as typeof decision)}><option value="approved">{t('اعتماد', 'Approve')}</option><option value="revision_requested">{t('طلب تعديل', 'Request changes')}</option>{canReject && <option value="rejected">{t('رفض', 'Reject')}</option>}</select></label><label className="ph-label"><span>{t('ملاحظات المراجع', 'Reviewer feedback')}</span><textarea className="ph-textarea" value={reviewText} onChange={(e) => setReviewText(e.target.value)} maxLength={1000} required={decision !== 'approved'} /></label><button type="submit" className="ph-btn-primary" disabled={busy || (decision !== 'approved' && !reviewText.trim())}><CheckCircle2 size={15} aria-hidden="true" />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('تأكيد القرار', 'Confirm decision')}</button></form>}

          {state === 'approved' && <section className="ph-card"><div className="ph-alert" data-tone="success"><ShieldCheck size={15} aria-hidden="true" />{t('تم اعتماد التكليف. يظهر أثره في سجل النقاط والأداء.', 'Assignment approved; its impact is visible in the canonical score ledger.')}</div></section>}
          {currentAssignment && <section className="ph-card"><h2 className="ph-card-title">{t('حالة التكليف الحالي', 'Current assignment')}</h2><div className="ph-task-assignment-status"><span>{currentAssignment.memberName ?? `#${currentAssignment.memberId ?? ''}`}</span><span className="ph-badge" data-tone={currentAssignment.state === 'approved' ? 'success' : currentAssignment.state === 'rejected' ? 'danger' : 'primary'}>{stateLabel(currentAssignment.state, t)}</span></div><small className="ph-task-history-meta">{t(`إصدار التكليف ${detail.assignment.version}`, `Assignment version ${detail.assignment.version}`)}</small></section>}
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

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Award, CheckCircle2, Clock3, ExternalLink, History, Pencil, Send, ShieldCheck } from 'lucide-react';
import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';
import { safeExternalUrl } from '../lib/safe-url';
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
              {group.people.length > 6 && <span className="ph-badge">+{group.people.length - 6}</span>}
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

  const canEdit = kind !== 'member' && detail.permissions.isManager;
  const collaboratorOnlyView = kind === 'member' && detail.permissions.isCollaborator && !detail.permissions.isAssignee;
  const state = detail.assignment.state;
  const canStart = kind === 'member' && detail.permissions.isAssignee && state === 'assigned';
  const canSubmit = kind === 'member' && detail.permissions.isAssignee && ['assigned', 'in_progress', 'changes_requested'].includes(state);
  const canReview = kind !== 'member' && (detail.permissions.isManager || detail.permissions.isReviewer) && state === 'under_review' && Boolean(detail.latestSubmissionId);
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
        setFeedback({ tone: 'danger', text: t('تعذر تحميل أعضاء الفريق وخيارات المراجعة.', 'Could not load team members and reviewer options.') });
      });
    return () => controller.abort();
  }, [editing, canEdit, kind, teamId, editTeamId, t]);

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

  async function sendTaskCommand(payload: Record<string, unknown>, successText: string) {
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/work/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ workspace: { kind, ...(teamId ? { teamId } : {}) }, payload }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        setFeedback({ tone: 'danger', text: response.status === 409
          ? t('تم تحديث المهمة من جلسة أخرى. حدّث الصفحة وأعد المحاولة.', 'This task changed elsewhere. Refresh and retry.')
          : body.error || t('تعذر تنفيذ الإجراء.', 'Action failed.') });
        return;
      }
      setFeedback({ tone: 'success', text: successText });
      setNote('');
      setUrl('');
      setReviewText('');
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleEditTask(event: React.FormEvent) {
    event.preventDefault();
    if (!editTitle.trim() || !editMemberIds.length || Number(editPoints) < 0 || Number(editPoints) > 50 || Number(editBonus) < 0 || Number(editBonus) > 50 || Number(editMinus) < 0 || Number(editMinus) > 50) {
      setFeedback({ tone: 'danger', text: t('تحقق من العنوان والمعينين والنقاط والمكافأة والخصم.', 'Check title, assignees, points, bonus, and minus values.') });
      return;
    }
    const refValue = editReferenceValue.trim();
    const reference = !editReferenceType || !refValue ? null : {
      kind: editReferenceType,
      label: editReferenceLabel.trim() || null,
      ...(['url', 'github', 'figma'].includes(editReferenceType) || (['document', 'file'].includes(editReferenceType) && safeExternalUrl(refValue))
        ? { url: refValue }
        : { text: refValue }),
    };
    const deadline = clearDeadline ? null : editDeadline ? cairoInputToInstant(editDeadline) : detail.task.deadline;
    const taskScope = taskEditScopeForTask(detail.task.assignmentScope, editTeamId);
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/work/task-edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace: { kind, ...(teamId ? { teamId } : {}) },
          taskId: detail.task.id,
          version: detail.task.editVersion,
          title: editTitle.trim(),
          description: editDesc,
          points: Number(editPoints),
          priority: editPriority,
          category: editCategory.trim() || 'general',
          bonus: Number(editBonus),
          minus: Number(editMinus),
          deadline,
          ...taskScope,
          memberIds: editMemberIds,
          reference,
          collaboratorIds: editCollaboratorIds,
          reviewerIds: editReviewerIds,
        }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        setFeedback({ tone: 'danger', text: response.status === 409
          ? t('تعارض إصدار — حُدّثت المهمة للتو. حدّث الصفحة.', 'Version conflict — refresh and try again.')
          : body.error || t('تعذر حفظ تعديلات المهمة.', 'Could not save task changes.') });
        return;
      }
      setEditing(false);
      setFeedback({ tone: 'success', text: t('تم حفظ التعديلات وسجلها.', 'Changes saved and audited.') });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const statusTone = state === 'approved' ? 'success' : state === 'rejected' ? 'danger' : state === 'under_review' ? 'warning' : 'primary';
  const safeReferenceUrl = detail.task.reference ? safeExternalUrl(detail.task.reference.value) : null;
  const currentAssignment = detail.task.assignments.find((assignment) => assignment.assignmentId === detail.assignment.id);

  return (
    <div className="ph-page" data-testid="task-detail" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <section className="ph-page-header">
        <div>
          <Link href={backHref} className="ph-page-kicker" style={{ textDecoration: 'none', marginBottom: 8 }}>
            <ArrowLeft size={14} aria-hidden="true" /><span>{t('العودة إلى قائمة المهام', 'Back to tasks')}</span>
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
            <span className="ph-badge">{detail.task.priority}</span>
            {detail.task.category && <span className="ph-badge">{detail.task.category}</span>}
          </div>
        </div>
        {canEdit && <button type="button" className="ph-btn-secondary" onClick={() => setEditing((value) => !value)}>
          <Pencil size={14} aria-hidden="true" />{editing ? t('إغلاق التحرير', 'Close editor') : t('تعديل المهمة', 'Edit task')}
        </button>}
      </section>

      {feedback && <div className="ph-alert" data-tone={feedback.tone} role="status">{feedback.text}</div>}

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
            <label className="ph-label"><span>{t('نوع المرجع', 'Reference type')}</span><select className="ph-select" value={editReferenceType} onChange={(e) => setEditReferenceType(e.target.value as TaskReferenceType | '')}><option value="">{t('بدون مرجع', 'No reference')}</option><option value="url">URL</option><option value="document">{t('مستند', 'Document')}</option><option value="file">{t('ملف / صورة', 'File / image')}</option><option value="text">{t('ملاحظة نصية', 'Text note')}</option><option value="github">GitHub</option><option value="figma">Figma</option></select></label>
            <label className="ph-label"><span>{t('الرابط أو النص', 'Reference URL or text')}</span><input className="ph-input" value={editReferenceValue} maxLength={2048} disabled={!editReferenceType} onChange={(e) => setEditReferenceValue(e.target.value)} /></label>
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
            {detail.events.length === 0 ? <p className="ph-task-empty-label">{t('لا توجد أحداث بعد.', 'No events recorded yet.')}</p> : <ol className="ph-task-timeline">{detail.events.map((event) => <li key={`${event.id}:${event.type}`}><span className="ph-task-timeline-dot" /><div><strong>{event.type.replaceAll('_', ' ')}</strong>{event.detail && <p>{event.detail}</p>}<small>{event.actorName ?? event.memberName ?? t('النظام', 'System')} · {formatCairoDateTime(event.at, locale)}</small></div></li>)}</ol>}
          </section>

          {detail.edits.length > 0 && <section className="ph-card"><h2 className="ph-card-title">{t('سجل التعديلات', 'Edit audit')}</h2><ul className="ph-list">{detail.edits.map((edit) => <li key={edit.id} className="ph-list-row"><div><strong>{t(`الإصدار ${edit.version}`, `Version ${edit.version}`)}</strong><p className="ph-task-history-meta">{edit.actorName ?? edit.actorId} · {formatCairoDateTime(edit.editedAt, locale)}</p><p className="ph-task-history-text">{Object.keys(edit.newValues).filter((key) => JSON.stringify(edit.previousValues[key]) !== JSON.stringify(edit.newValues[key])).join(', ') || t('تغييرات المهمة', 'Task changes')}</p></div></li>)}</ul></section>}

          {detail.scoreEvents.length > 0 && <section className="ph-card"><h2 className="ph-card-title">{t('أثر النقاط', 'Score impact history')}</h2><ul className="ph-list">{detail.scoreEvents.map((event) => <li key={event.id} className="ph-list-row"><div><strong>{event.kind.replaceAll('_', ' ')}</strong><p className="ph-task-history-meta">{event.reason ?? t('أثر مرتبط بالمهمة', 'Task-related score event')} · {formatCairoDateTime(event.occurredAt, locale)}</p></div><span className="ph-badge" data-tone={event.points < 0 ? 'danger' : 'success'}>{event.points > 0 ? '+' : ''}{event.points} pts</span></li>)}</ul></section>}
        </div>

        <aside className="ph-task-detail-aside">
          {canStart && <section className="ph-card"><h2 className="ph-card-title">{t('بدء التنفيذ', 'Start work')}</h2><p className="ph-task-empty-label">{t('أعلن بدءك للعمل على المهمة لإظهار التقدم للمراجعين.', 'Mark this assignment as in progress.')}</p><button type="button" className="ph-btn-primary" disabled={busy} onClick={() => sendTaskCommand({ action: 'start', assignmentId: detail.assignment.id, expectedVersion: detail.assignment.version }, t('تم بدء العمل.', 'Work started.'))}>{t('بدء المهمة', 'Start task')}</button></section>}

          {canSubmit && <form className="ph-card" onSubmit={(event) => { event.preventDefault(); sendTaskCommand({ action: 'submit', assignmentId: detail.assignment.id, expectedVersion: detail.assignment.version, note: note.trim(), url: url.trim() || null }, t('تم إرسال التسليم للمراجعة.', 'Submitted for review.')); }}><h2 className="ph-card-title">{state === 'changes_requested' ? t('إعادة التسليم بعد التعديل', 'Resubmit after changes') : t('تسليم المهمة', 'Submit work')}</h2><label className="ph-label"><span>{t('ملخص ما أنجزته', 'Submission notes')}</span><textarea className="ph-textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} required placeholder={t('اشرح العمل الذي أنجزته…', 'Summarize what you delivered…')} /></label><label className="ph-label"><span>{t('رابط التسليم (اختياري)', 'Deliverable URL (optional)')}</span><input className="ph-input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} maxLength={2048} placeholder="https://github.com/..." /></label><button type="submit" className="ph-btn-primary" disabled={busy || (!note.trim() && !url.trim())}><Send size={15} aria-hidden="true" />{busy ? t('جارٍ الإرسال…', 'Submitting…') : t('إرسال للمراجعة', 'Submit for review')}</button></form>}

          {canReview && <form className="ph-card" onSubmit={(event) => { event.preventDefault(); const action = decision === 'rejected' ? 'reject' : 'review'; sendTaskCommand({ action, assignmentId: detail.assignment.id, submissionId: detail.latestSubmissionId, expectedVersion: detail.assignment.version, ...(decision === 'rejected' ? {} : { decision }), feedback: reviewText.trim() }, decision === 'approved' ? t('تم الاعتماد وتسجيل أثر النقاط.', 'Approved and score impact recorded.') : decision === 'rejected' ? t('تم رفض التسليم وتسجيل الخصم.', 'Rejected with the configured score impact.') : t('أُرسل طلب التعديل للعضو.', 'Changes requested.')); }}><h2 className="ph-card-title">{t('مراجعة التسليم', 'Review submission')}</h2><label className="ph-label"><span>{t('القرار', 'Decision')}</span><select className="ph-select" value={decision} onChange={(e) => setDecision(e.target.value as typeof decision)}><option value="approved">{t('اعتماد', 'Approve')}</option><option value="revision_requested">{t('طلب تعديل', 'Request changes')}</option>{canReject && <option value="rejected">{t('رفض', 'Reject')}</option>}</select></label><label className="ph-label"><span>{t('ملاحظات المراجع', 'Reviewer feedback')}</span><textarea className="ph-textarea" value={reviewText} onChange={(e) => setReviewText(e.target.value)} maxLength={1000} required={decision !== 'approved'} /></label><button type="submit" className="ph-btn-primary" disabled={busy || (decision !== 'approved' && !reviewText.trim())}><CheckCircle2 size={15} aria-hidden="true" />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('تأكيد القرار', 'Confirm decision')}</button></form>}

          {state === 'approved' && <section className="ph-card"><div className="ph-alert" data-tone="success"><ShieldCheck size={15} aria-hidden="true" />{t('تم اعتماد التكليف. يظهر أثره في سجل النقاط والأداء.', 'Assignment approved; its impact is visible in the canonical score ledger.')}</div></section>}
          {currentAssignment && <section className="ph-card"><h2 className="ph-card-title">{t('حالة التكليف الحالي', 'Current assignment')}</h2><div className="ph-task-assignment-status"><span>{currentAssignment.memberName ?? `#${currentAssignment.memberId ?? ''}`}</span><span className="ph-badge" data-tone={currentAssignment.state === 'approved' ? 'success' : currentAssignment.state === 'rejected' ? 'danger' : 'primary'}>{stateLabel(currentAssignment.state, t)}</span></div><small className="ph-task-history-meta">{t(`إصدار التكليف ${detail.assignment.version}`, `Assignment version ${detail.assignment.version}`)}</small></section>}
        </aside>
      </div>
    </div>
  );
}

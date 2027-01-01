'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Pencil, RotateCcw, Send, XCircle } from 'lucide-react';
import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { useLocale } from '../../i18n/useLocale';
import { safeExternalUrl } from '../lib/safe-url';
import { cairoEndOfDay } from '../tasks/canonical';
import { clearTaskIdempotencyKey, taskIdempotencyKey } from '../tasks/idempotency';
import type { CanonicalTaskDetail } from '../server/tasks-types';
import { toast } from '../../store/toast';

type Snapshot = {
  title: string;
  description: string | null;
  deadline: string | null;
  bonusPoints: number;
  assignedTo: string[] | 'ALL';
  editToken: string;
};
type MemberTarget = { id: number; name: string };

function parseSnapshot(raw: unknown): Snapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.title !== 'string' || typeof value.editToken !== 'string' || !/^[0-9a-f]{32}$/.test(value.editToken) ||
    typeof value.bonusPoints !== 'number' || !Number.isInteger(value.bonusPoints) ||
    (value.description !== null && typeof value.description !== 'string') ||
    (value.deadline !== null && typeof value.deadline !== 'string') ||
    (value.assignedTo !== 'ALL' && (!Array.isArray(value.assignedTo) ||
      !value.assignedTo.every((id) => (typeof id === 'string' || typeof id === 'number') && /^[1-9]\d*$/.test(String(id)))))) return null;
  return { ...value, assignedTo: value.assignedTo === 'ALL' ? 'ALL' : (value.assignedTo as Array<string | number>).map(String) } as Snapshot;
}

export function LegacyTaskActions({ detail, kind, teamId }: {
  detail: CanonicalTaskDetail;
  kind: 'member' | 'admin' | 'team';
  teamId?: string;
}) {
  const { t } = useLocale();
  const router = useRouter();
  const match = /^legacy:([1-9]\d*):([1-9]\d*)$/.exec(detail.assignment.id);
  const taskId = match?.[1] ?? null;
  const memberId = detail.assignment.memberId;
  const manager = kind !== 'member' && detail.permissions.isManager;
  const reviewable = manager && memberId !== null &&
    (detail.assignment.state === 'under_review' || (detail.task.teamId === null && detail.assignment.state === 'submitted'));
  const canSubmit = kind === 'member' && detail.permissions.isAssignee &&
    ['assigned', 'in_progress', 'changes_requested', 'revision_requested'].includes(detail.assignment.state);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [members, setMembers] = useState<MemberTarget[]>([]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [points, setPoints] = useState('0');
  const [deadline, setDeadline] = useState('');
  const [clearDeadline, setClearDeadline] = useState(false);
  const [allMembers, setAllMembers] = useState(false);
  const [selectedMembers, setSelectedMembers] = useState<number[]>([]);
  const [note, setNote] = useState('');
  const [url, setUrl] = useState('');
  const [decision, setDecision] = useState<'approve' | 'revision' | 'reject' | null>(null);
  const [feedback, setFeedback] = useState('');
  const notifyError = (message: string) => {
    toast.error(message);
  };
  const notifySuccess = (message: string) => {
    toast.success(message);
  };

  async function openEditor() {
    if (!taskId) return;
    setBusy(true);
    const query = new URLSearchParams({ taskId, kind });
    if (teamId) query.set('teamId', teamId);
    const targetsQuery = new URLSearchParams({ kind });
    // Admin/Owner editing is globally scoped. Passing the task's team here
    // incorrectly turns the target lookup into a team-scoped authorization
    // check and can reject a valid Owner session. Team workspace passes its
    // already-authorized team id explicitly.
    if (kind === 'team' && teamId) targetsQuery.set('team', teamId);
    try {
      const [snapshotResponse, targetsResponse] = await Promise.all([
        fetch(`/api/work/legacy-task?${query}`, { cache: 'no-store' }),
        fetch(`/api/work/task-targets?${targetsQuery}`, { cache: 'no-store' }),
      ]);
      if (!snapshotResponse.ok || !targetsResponse.ok) throw new Error('unavailable');
      const loaded = parseSnapshot(await snapshotResponse.json());
      const targets = await targetsResponse.json() as { members?: Array<{ id?: unknown; name?: unknown }> };
      if (!loaded || !Array.isArray(targets.members)) throw new Error('malformed');
      setSnapshot(loaded);
      setMembers(targets.members.flatMap((row) => Number.isSafeInteger(row.id) && Number(row.id) > 0 && typeof row.name === 'string'
        ? [{ id: Number(row.id), name: row.name }] : []));
      setTitle(loaded.title);
      setDescription(loaded.description ?? '');
      setPoints(String(loaded.bonusPoints));
      setDeadline('');
      setClearDeadline(false);
      setAllMembers(loaded.assignedTo === 'ALL');
      setSelectedMembers(loaded.assignedTo === 'ALL' ? [] : loaded.assignedTo.map(Number));
      setEditing(true);
    } catch {
      notifyError(t('تعذر فتح التحرير. تحقق من توفر ترقية قاعدة المهام وصلاحيتك.', 'Could not open editor. Check the legacy task database upgrade and your access.'));
    } finally {
      setBusy(false);
    }
  }

  async function send(action: 'edit' | 'submit' | 'approve' | 'revision' | 'reject', payload: Record<string, unknown>) {
    if (!taskId) return;
    setBusy(true);
    const requestBody = { workspace: { kind, ...(teamId ? { teamId } : {}) }, payload: { action, taskId, ...payload } };
    const intent = `legacy-task:${detail.assignment.id}:${action}:${snapshot?.editToken ?? detail.assignment.state}`;
    try {
      const response = await fetch('/api/work/legacy-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': taskIdempotencyKey(intent, requestBody) },
        body: JSON.stringify(requestBody),
      });
      if (!response.ok) {
        notifyError(response.status === 409
          ? t('تغيرت المهمة أو حالة التسليم. حدّث الصفحة وأعد المحاولة.', 'Task or submission changed. Refresh and retry.')
          : t('تعذر تنفيذ الإجراء. تحقق من الصلاحيات وترقية قاعدة المهام.', 'Action failed. Check access and the legacy task database upgrade.'));
        return;
      }
      clearTaskIdempotencyKey(intent, requestBody);
      notifySuccess(action === 'edit' ? t('تم حفظ المهمة.', 'Task saved.')
        : action === 'submit' ? t('تم التسليم للمراجعة.', 'Submitted for review.')
          : action === 'approve' ? t('تم اعتماد التسليم.', 'Submission approved.')
            : action === 'reject' ? t('تم رفض التسليم.', 'Submission rejected.')
              : t('تم طلب التعديل.', 'Changes requested.'));
      setEditing(false);
      setDecision(null);
      setNote('');
      setUrl('');
      setFeedback('');
      router.refresh();
    } catch {
      notifyError(t('تعذر الاتصال بالخادم. أعد المحاولة بنفس الطلب بأمان.', 'Connection failed. Retry the same request safely.'));
    } finally {
      setBusy(false);
    }
  }

  function saveEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!snapshot || !title.trim() || title.length > 200 || description.length > 10000 ||
      !Number.isInteger(Number(points)) || Number(points) < 0 || Number(points) > 50 ||
      (!allMembers && selectedMembers.length === 0)) {
      notifyError(t('تحقق من العنوان والنقاط والأعضاء.', 'Check title, points, and assignees.'));
      return;
    }
    const unchangedDeadline = snapshot.deadline && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.deadline)
      ? cairoEndOfDay(snapshot.deadline)
      : snapshot.deadline && Number.isFinite(Date.parse(snapshot.deadline))
        ? new Date(snapshot.deadline).toISOString()
        : null;
    void send('edit', {
      editToken: snapshot.editToken,
      title: title.trim(), description, bonusPoints: Number(points),
      deadline: clearDeadline ? null : deadline ? cairoInputToInstant(deadline) : unchangedDeadline,
      assignedTo: allMembers ? 'ALL' : selectedMembers,
    });
  }

  if (!taskId) return null;
  return <div className="ph-task-legacy-actions" data-testid="legacy-task-actions">
    {manager && <section className="ph-card">
      <div className="ph-card-head">
        <div><h2 className="ph-card-title">{t('إدارة المهمة', 'Manage task')}</h2><p className="ph-task-history-meta">{t('السجل السابق محفوظ؛ التعديلات والصلاحيات تمر عبر الخادم.', 'Legacy history is preserved; edits and permissions are checked on the server.')}</p></div>
        <button type="button" className="ph-btn-secondary" data-testid="action-edit-legacy-task" disabled={busy} onClick={() => editing ? setEditing(false) : void openEditor()}><Pencil size={14} />{editing ? t('إغلاق التحرير', 'Close editor') : t('تعديل المهمة', 'Edit task')}</button>
      </div>
      {editing && snapshot && <form className="ph-task-legacy-form" data-testid="legacy-task-edit-form" onSubmit={saveEdit}>
        <label className="ph-label"><span>{t('العنوان', 'Title')}</span><input className="ph-input" value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} required /></label>
        <label className="ph-label"><span>{t('الوصف', 'Description')}</span><textarea className="ph-textarea" value={description} maxLength={10000} onChange={(event) => setDescription(event.target.value)} /></label>
        <label className="ph-label"><span>{t('نقاط المهمة', 'Task points')}</span><input className="ph-input" type="number" min={0} max={50} value={points} onChange={(event) => setPoints(event.target.value)} required /></label>
        <p className="ph-task-history-meta">{t('الموعد الحالي', 'Current deadline')}: {snapshot.deadline ?? '—'}</p>
        <label className="ph-label"><span>{t('موعد جديد بتوقيت القاهرة', 'New Cairo deadline')}</span><input className="ph-input" type="datetime-local" value={deadline} onChange={(event) => { setDeadline(event.target.value); setClearDeadline(false); }} /></label>
        <label className="ph-inline-choice"><input type="checkbox" checked={clearDeadline} onChange={(event) => { setClearDeadline(event.target.checked); setDeadline(''); }} />{t('إزالة الموعد', 'Clear deadline')}</label>
        <label className="ph-inline-choice"><input type="checkbox" checked={allMembers} onChange={(event) => setAllMembers(event.target.checked)} />{t('كل أعضاء النطاق', 'All members in scope')}</label>
        {!allMembers && <fieldset className="ph-task-picker-fieldset"><legend>{t('الأعضاء', 'Members')}</legend>{members.map((member) => <label key={member.id}><input type="checkbox" checked={selectedMembers.includes(member.id)} onChange={(event) => setSelectedMembers((current) => event.target.checked ? [...current, member.id] : current.filter((id) => id !== member.id))} />{member.name}</label>)}</fieldset>}
        <button type="submit" className="ph-btn-primary" disabled={busy}>{t('حفظ التعديلات', 'Save changes')}</button>
      </form>}
    </section>}
    {reviewable && <section id="task-review-controls" className="ph-card ph-action-bar" data-testid="legacy-review-controls">
      <h2 className="ph-card-title">{t('مراجعة تسليم العضو', 'Review member submission')}</h2>
      <p className="ph-task-history-meta">{detail.task.assignments.find((item) => item.assignmentId === detail.assignment.id)?.memberName}</p>
      <div className="ph-action-buttons">
        <button type="button" className="ph-btn-success" disabled={busy} onClick={() => setDecision('approve')}><CheckCircle2 size={15} />{t('اعتماد', 'Approve')}</button>
        <button type="button" className="ph-btn-warning" disabled={busy} onClick={() => setDecision('revision')}><RotateCcw size={15} />{t('طلب تعديل', 'Request changes')}</button>
        <button type="button" className="ph-btn-danger" disabled={busy} onClick={() => setDecision('reject')}><XCircle size={15} />{t('رفض', 'Reject')}</button>
      </div>
      {decision && <form className="ph-action-composer" data-testid="legacy-review-form" onSubmit={(event) => {
        event.preventDefault();
        if (decision === 'revision' && feedback.trim().length < 3) return;
        void send(decision, { memberId, feedback: feedback.trim() });
      }}>
        <label className="ph-label"><span>{decision === 'approve' ? t('ملاحظة اختيارية', 'Optional note') : decision === 'revision' ? t('التعديل المطلوب', 'Requested changes') : t('سبب الرفض', 'Rejection reason')}</span><textarea className="ph-textarea" value={feedback} maxLength={1000} onChange={(event) => setFeedback(event.target.value)} /></label>
        <button type="submit" className="ph-btn-primary" disabled={busy || (decision !== 'approve' && feedback.trim().length < 3)}>{decision === 'approve' ? t('تأكيد الاعتماد', 'Confirm approval') : decision === 'revision' ? t('إرسال طلب التعديل', 'Send change request') : t('تأكيد الرفض', 'Confirm rejection')}</button>
      </form>}
    </section>}
    {canSubmit && <form className="ph-card ph-task-legacy-form" data-testid="legacy-submit-form" onSubmit={(event) => {
      event.preventDefault();
      if (!note.trim() && !url.trim()) return;
      if (url.trim() && !safeExternalUrl(url)) { notifyError(t('رابط التسليم غير صالح.', 'Invalid submission URL.')); return; }
      void send('submit', { note: note.trim(), url: url.trim() });
    }}>
      <h2 className="ph-card-title">{t('تسليم المهمة للمراجعة', 'Submit for review')}</h2>
      <label className="ph-label"><span>{t('ملخص التسليم', 'Submission note')}</span><textarea className="ph-textarea" value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} /></label>
      <label className="ph-label"><span>{t('رابط التسليم', 'Submission URL')}</span><input className="ph-input" type="url" value={url} maxLength={2048} onChange={(event) => setUrl(event.target.value)} /></label>
      <button type="submit" className="ph-btn-primary" disabled={busy || (!note.trim() && !url.trim())}><Send size={15} />{t('إرسال للمراجعة', 'Submit for review')}</button>
    </form>}
  </div>;
}

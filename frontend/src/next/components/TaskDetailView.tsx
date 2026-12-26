'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock3, ExternalLink, Send } from 'lucide-react';
import type { TaskDetailRecord } from '../../../../packages/api/src/task-commands.ts';
import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';
import { safeExternalUrl } from '../lib/safe-url';

export function TaskDetailView({
  kind,
  teamId,
  backHref,
  detail,
}: {
  kind: 'member' | 'admin' | 'team';
  teamId?: string;
  backHref: string;
  detail: TaskDetailRecord & { editVersion: number };
}) {
  const router = useRouter();
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  // Member submission form
  const [note, setNote] = useState('');
  const [url, setUrl] = useState('');

  // Reviewer decision form
  const [decision, setDecision] = useState<'approve' | 'request_revision'>('approve');
  const [reviewText, setReviewText] = useState('');

  // Task edit form (admin/team)
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(detail.task.title);
  const [editDesc, setEditDesc] = useState(detail.task.description);
  const [editPoints, setEditPoints] = useState(String(detail.task.points));
  const [editDeadline, setEditDeadline] = useState('');

  async function sendTaskCommand(payload: Record<string, unknown>, successMsg: string) {
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/work/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          workspace: { kind, ...(teamId ? { teamId } : {}) },
          payload,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setFeedback({
          tone: 'danger',
          text:
            response.status === 409
              ? t(
                  'تم تحديث هذه المهمة من جلسة أخرى. حدّث الصفحة وأعد المحاولة.',
                  'This task changed in another session. Refresh and retry.',
                )
              : body.error || t('تعذر تنفيذ الإجراء.', 'Action failed.'),
        });
        return;
      }
      setFeedback({ tone: 'success', text: successMsg });
      setNote('');
      setUrl('');
      setReviewText('');
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleEditTask(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const deadlineIso = editDeadline
        ? cairoInputToInstant(editDeadline)
        : detail.task.deadline
          ? String(detail.task.deadline)
          : null;
      const response = await fetch('/api/work/task-edit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          workspace: { kind, ...(teamId ? { teamId } : {}) },
          taskId: detail.task.id,
          version: detail.editVersion,
          title: editTitle.trim(),
          description: editDesc.trim(),
          points: Number(editPoints) || 0,
          deadline: deadlineIso,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setFeedback({
          tone: 'danger',
          text:
            response.status === 409
              ? t('تعارض إصدار — تم تعديل المهمة للتو. حدّث الصفحة.', 'Version conflict — refresh and try again.')
              : body.error || t('تعذر حفظ تعديلات المهمة.', 'Could not update task.'),
        });
        return;
      }
      setEditing(false);
      setFeedback({ tone: 'success', text: t('تم تحديث بيانات المهمة بنجاح.', 'Task updated.') });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const state = detail.assignment.state;
  const canStart = kind === 'member' && state === 'assigned';
  const canSubmit =
    kind === 'member' && ['assigned', 'in_progress', 'revision_requested'].includes(state);
  const canReview =
    kind !== 'member' && state === 'submitted' && Boolean(detail.latestSubmissionId);

  return (
    <div className="ph-page">
      <section className="ph-page-header">
        <div>
          <Link
            href={backHref}
            className="ph-page-kicker"
            style={{ textDecoration: 'none', marginBottom: 8 }}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>{t('العودة إلى قائمة المهام', 'Back to tasks')}</span>
          </Link>
          <h1 className="ph-page-title">{detail.task.title}</h1>
          {detail.task.description && <p className="ph-page-desc">{detail.task.description}</p>}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <span className="ph-badge" data-tone={state === 'approved' ? 'success' : state === 'revision_requested' ? 'danger' : 'warning'}>
            {state.replaceAll('_', ' ')}
          </span>
          <span className="ph-badge" data-tone="primary">
            +{detail.task.points} {t('نقطة', 'pts')}
          </span>
          {detail.task.deadline && (
            <span className="ph-badge">
              <Clock3 size={13} aria-hidden="true" />
              {formatCairoDateTime(String(detail.task.deadline))}
            </span>
          )}
          {kind !== 'member' && (
            <button
              type="button"
              className="ph-btn-secondary"
              onClick={() => setEditing((v) => !v)}
            >
              {editing ? t('إلغاء التعديل', 'Cancel edit') : t('تعديل المهمة', 'Edit task')}
            </button>
          )}
        </div>
      </section>

      {feedback && (
        <div className="ph-alert" data-tone={feedback.tone}>
          {feedback.text}
        </div>
      )}

      {editing && kind !== 'member' && (
        <form onSubmit={handleEditTask} className="ph-card">
          <h2 className="ph-card-title">{t('تعديل تفاصيل المهمة', 'Edit Task Details')}</h2>
          <div className="ph-grid-2">
            <label className="ph-label">
              <span>{t('العنوان', 'Title')}</span>
              <input
                type="text"
                className="ph-input"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                required
              />
            </label>
            <label className="ph-label">
              <span>{t('النقاط', 'Points')}</span>
              <input
                type="number"
                className="ph-input"
                value={editPoints}
                onChange={(e) => setEditPoints(e.target.value)}
              />
            </label>
            <label className="ph-label">
              <span>{t('موعد نهائي جديد (بتوقيت القاهرة — اختياري)', 'New Cairo deadline (optional)')}</span>
              <input
                type="datetime-local"
                className="ph-input"
                value={editDeadline}
                onChange={(e) => setEditDeadline(e.target.value)}
              />
            </label>
          </div>
          <label className="ph-label">
            <span>{t('الوصف', 'Description')}</span>
            <textarea
              className="ph-textarea"
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
            />
          </label>
          <div>
            <button type="submit" className="ph-btn-primary" disabled={busy}>
              {busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ التعديلات', 'Save changes')}
            </button>
          </div>
        </form>
      )}

      <div className="ph-grid-main-aside">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="ph-card">
            <div className="ph-card-head">
              <h2 className="ph-card-title">{t('سجل التسليمات', 'Submission History')}</h2>
              <span className="ph-badge">{detail.submissions.length}</span>
            </div>
            {detail.submissions.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                {t('لم يتم إرسال أي تسليم بعد.', 'No submissions recorded yet.')}
              </p>
            ) : (
              <ul className="ph-list">
                {detail.submissions.map((sub, idx) => (
                  <li key={sub.id} className="ph-list-row">
                    <div style={{ flex: 1 }}>
                      <strong>
                        {t(`تسليم #${idx + 1}`, `Submission #${idx + 1}`)}
                      </strong>
                      {sub.note && (
                        <p style={{ margin: '6px 0 0', fontSize: 13.5, whiteSpace: 'pre-line' }}>
                          {sub.note}
                        </p>
                      )}
                      <span style={{ display: 'block', marginTop: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                        {formatCairoDateTime(String(sub.submittedAt))}
                      </span>
                    </div>
                    {safeExternalUrl(sub.url) && (
                      <a
                        href={safeExternalUrl(sub.url) ?? undefined}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ph-btn-secondary"
                        style={{ padding: '7px 12px', fontSize: 13 }}
                      >
                        <ExternalLink size={14} aria-hidden="true" />
                        <span>{t('رابط التسليم', 'Open link')}</span>
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="ph-card">
            <div className="ph-card-head">
              <h2 className="ph-card-title">{t('ملاحظات وقرارات المراجعة', 'Reviewer Feedback & Decisions')}</h2>
              <span className="ph-badge">{detail.reviews.length}</span>
            </div>
            {detail.reviews.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                {t('لا توجد مراجعات بعد.', 'No reviews yet.')}
              </p>
            ) : (
              <ul className="ph-list">
                {detail.reviews.map((rev) => (
                  <li key={rev.id} className="ph-list-row">
                    <div style={{ flex: 1 }}>
                      <span
                        className="ph-badge"
                        data-tone={rev.decision === 'approved' ? 'success' : 'danger'}
                      >
                        {rev.decision === 'approved'
                          ? t('معتمد', 'Approved')
                          : t('مطلوب تعديل', 'Revision requested')}
                      </span>
                      {rev.feedback && (
                        <p style={{ margin: '8px 0 0', fontSize: 13.5, whiteSpace: 'pre-line' }}>
                          {rev.feedback}
                        </p>
                      )}
                      <span style={{ display: 'block', marginTop: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                        {formatCairoDateTime(String(rev.reviewedAt))}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {canStart && (
            <section className="ph-card">
              <h2 className="ph-card-title">{t('بدء التنفيذ', 'Start Work')}</h2>
              <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-muted)' }}>
                {t('أعلن بدءك للعمل على المهمة لإظهار تقدمك للفريق.', 'Mark this task as in progress so reviewers see active work.')}
              </p>
              <button
                type="button"
                className="ph-btn-primary"
                disabled={busy}
                onClick={() =>
                  sendTaskCommand(
                    {
                      action: 'start',
                      assignmentId: detail.assignment.id,
                      version: detail.assignment.version,
                    },
                    t('تم بدء العمل على المهمة.', 'Task marked as in progress.'),
                  )
                }
              >
                {t('بدء المهمة الآن', 'Start task')}
              </button>
            </section>
          )}

          {canSubmit && (
            <form
              className="ph-card"
              onSubmit={(e) => {
                e.preventDefault();
                sendTaskCommand(
                  {
                    action: 'submit',
                    assignmentId: detail.assignment.id,
                    version: detail.assignment.version,
                    note: note.trim(),
                    url: url.trim() || null,
                  },
                  t('تم إرسال التسليم للمراجعة بنجاح.', 'Submission sent for review.'),
                );
              }}
            >
              <h2 className="ph-card-title">
                {state === 'revision_requested'
                  ? t('إعادة تسليم بعد التعديل', 'Resubmit After Revision')
                  : t('تسليم المهمة', 'Submit Work')}
              </h2>
              <label className="ph-label">
                <span>{t('ملخص ما أنجزته', 'Submission notes')}</span>
                <textarea
                  className="ph-textarea"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  required
                  placeholder={t('اشرح الحل أو التعديلات المنجزة…', 'Summarize what you delivered…')}
                />
              </label>
              <label className="ph-label">
                <span>{t('رابط العمل / GitHub PR / Drive (اختياري)', 'Deliverable URL (optional)')}</span>
                <input
                  type="url"
                  className="ph-input"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://github.com/..."
                />
              </label>
              <button type="submit" className="ph-btn-primary" disabled={busy}>
                <Send size={15} aria-hidden="true" />
                <span>{busy ? t('جارٍ الإرسال…', 'Submitting…') : t('إرسال التسليم', 'Submit for review')}</span>
              </button>
            </form>
          )}

          {canReview && (
            <form
              className="ph-card"
              onSubmit={(e) => {
                e.preventDefault();
                sendTaskCommand(
                  {
                    action: 'review',
                    assignmentId: detail.assignment.id,
                    submissionId: detail.latestSubmissionId,
                    version: detail.assignment.version,
                    decision,
                    feedback: reviewText.trim(),
                  },
                  decision === 'approve'
                    ? t('تم اعتماد التسليم وإضافة نقاط الأداء تلقائياً.', 'Approved and credited to member performance.')
                    : t('تم إرسال طلب التعديل للعضو.', 'Revision request sent to member.'),
                );
              }}
            >
              <h2 className="ph-card-title">{t('مراجعة التسليم', 'Review Submission')}</h2>
              <label className="ph-label">
                <span>{t('قرار المراجعة', 'Decision')}</span>
                <select
                  className="ph-select"
                  value={decision}
                  onChange={(e) => setDecision(e.target.value as 'approve' | 'request_revision')}
                >
                  <option value="approve">{t('اعتماد ومنح نقاط الأداء', 'Approve & award performance credit')}</option>
                  <option value="request_revision">{t('طلب تعديل وإعادة تسليم', 'Request revision')}</option>
                </select>
              </label>
              <label className="ph-label">
                <span>{t('ملاحظات المراجع', 'Reviewer feedback')}</span>
                <textarea
                  className="ph-textarea"
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  required={decision === 'request_revision'}
                  placeholder={t('اكتب تغذية راجعة واضحة للعضو…', 'Write constructive feedback…')}
                />
              </label>
              <button type="submit" className="ph-btn-primary" disabled={busy}>
                <CheckCircle2 size={15} aria-hidden="true" />
                <span>{busy ? t('جارٍ الحفظ…', 'Saving…') : t('تأكيد قرار المراجعة', 'Submit review')}</span>
              </button>
            </form>
          )}

          {state === 'approved' && (
            <section className="ph-card">
              <div className="ph-alert" data-tone="success">
                {t(
                  'تم اعتماد هذا التكليف وإضافة نقاطه لسجل الأداء والترتيب.',
                  'This assignment is approved and credited to performance & ranking.',
                )}
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

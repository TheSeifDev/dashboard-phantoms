import { useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCheck, ExternalLink, Gift, RotateCcw } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { toast } from '../../../store/toast';
import { supabase } from '../../../lib/supabase/client';
import { toAppError } from '../../../lib/supabase/errors';
import { safeHref } from '../../../lib/validators';
import { formatDateTime, formatDeadline, parseDeadline } from '../../../lib/dateUtils';
import { formatSigned } from '../../../lib/arabic';
import { useLocale } from '../../../i18n/useLocale';
import type { TeamConsoleAssignee, TeamConsoleTask } from '../../../types/db';
import { useReviewTeamTask } from './api';
import { StateChip } from './shared';

export type TeamReviewTarget = {
  task: TeamConsoleTask;
  assignee: TeamConsoleAssignee;
  focusReason?: boolean;
};

export function TeamTaskReviewModal({
  teamId,
  target,
  onClose,
}: {
  teamId: string;
  target: TeamReviewTarget | null;
  onClose: () => void;
}) {
  const { t, locale, number, date } = useLocale();
  const reviewTask = useReviewTeamTask(teamId);
  const [reason, setReason] = useState('');
  const [fallbackEntry, setFallbackEntry] = useState<{
    submission_url?: string | null;
    note?: string | null;
    updated_at?: string | null;
  } | null>(null);

  const itemKey = target ? `${target.task.id}:${target.assignee.member_id}` : '';
  useEffect(() => {
    setReason('');
    setFallbackEntry(null);
    if (target?.focusReason) {
      setTimeout(() => document.getElementById('team-task-review-reason')?.focus(), 50);
    }
    if (!target) return;
    // Fallback when owner_team_console hasn't been migrated yet to include submission_url/note.
    if (target.assignee.submission_url === undefined && target.assignee.note === undefined) {
      let active = true;
      void supabase.rpc('team_list_tasks', { p_team_id: teamId }).then(({ data }) => {
        if (!active || !Array.isArray(data)) return;
        const found = (data as Array<{ id?: number; tracking?: Record<string, { submission_url?: string; note?: string; updated_at?: string }> }>)
          .find((row) => Number(row.id) === target.task.id);
        const entry = found?.tracking?.[String(target.assignee.member_id)];
        if (entry) setFallbackEntry(entry);
      });
      return () => { active = false; };
    }
  }, [itemKey, target?.focusReason, teamId, target]);

  const task = target?.task;
  const assignee = target?.assignee;
  const submissionUrl = assignee?.submission_url ?? fallbackEntry?.submission_url ?? '';
  const submissionNote = assignee?.note ?? fallbackEntry?.note ?? '';
  const submissionUpdatedAt = assignee?.updated_at ?? fallbackEntry?.updated_at ?? null;
  const href = submissionUrl ? safeHref(submissionUrl) : null;
  const hasSubmission = Boolean(href || submissionNote);
  const isApproved = assignee?.status === 'approved';
  const bonus = task?.bonus_points ?? 0;
  const deadline = task?.has_deadline ? task.deadline_date : null;
  const deadlineAt = parseDeadline(deadline);
  const submittedAt = submissionUpdatedAt ? new Date(submissionUpdatedAt) : null;
  const submittedLate = Boolean(deadlineAt && submittedAt && submittedAt.getTime() > deadlineAt.getTime());

  const runAction = async (action: 'approve' | 'revision' | 'revoke') => {
    if (!task || !assignee) return;
    const cleanReason = reason.trim();
    if ((action === 'revision' || action === 'revoke') && cleanReason.length < 3) {
      toast.warning(
        action === 'revision'
          ? t('اكتب سبب التعديل للعضو (3 حروف على الأقل).', 'Enter a revision reason for the member (at least 3 characters).')
          : t('اكتب سبب إلغاء الاعتماد (3 حروف على الأقل).', 'Enter a reason for revoking approval (at least 3 characters).'),
      );
      document.getElementById('team-task-review-reason')?.focus();
      return;
    }

    try {
      await reviewTask.mutateAsync({
        taskId: task.id,
        memberId: assignee.member_id,
        action,
        reason: cleanReason || null,
      });
      toast.success(
        action === 'approve'
          ? t(`اتعتمد تسليم ${assignee.full_name}.`, `Approved ${assignee.full_name}’s submission.`)
          : action === 'revision'
            ? t(`اتبعت طلب التعديل لـ ${assignee.full_name}.`, `Revision request sent to ${assignee.full_name}.`)
            : t(`اتلغى اعتماد ${assignee.full_name}.`, `Approval revoked for ${assignee.full_name}.`),
      );
      onClose();
    } catch (error) {
      toast.error(toAppError(error, t('معرفناش نراجع التسليم.', 'Could not review the submission.')).message);
    }
  };

  return (
    <Modal
      isOpen={Boolean(target)}
      onClose={() => { if (!reviewTask.isPending) onClose(); }}
      title={isApproved ? t('إلغاء اعتماد المهمة', 'Revoke task approval') : t('مراجعة تسليم المهمة', 'Review task submission')}
      subtitle={task?.title}
      icon={<ClipboardCheck size={20} />}
      maxWidth="lg"
      footer={target && (
        <div className="grid gap-2 sm:flex sm:items-center sm:justify-between">
          <Button variant="secondary" onClick={onClose} disabled={reviewTask.isPending} className="hidden sm:inline-flex">
            {t('إغلاق', 'Close')}
          </Button>
          <div className={`grid gap-2 sm:flex ${isApproved ? 'grid-cols-1' : 'grid-cols-2'}`}>
            {isApproved ? (
              <Button
                variant="danger"
                onClick={() => void runAction('revoke')}
                isLoading={reviewTask.isPending}
                icon={<RotateCcw size={16} />}
              >
                {t('إلغاء الاعتماد', 'Revoke approval')}
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  onClick={() => void runAction('revision')}
                  isLoading={reviewTask.isPending}
                  icon={<RotateCcw size={16} />}
                >
                  {t('طلب تعديل', 'Request revision')}
                </Button>
                <Button
                  onClick={() => void runAction('approve')}
                  isLoading={reviewTask.isPending}
                  icon={<CheckCircle2 size={17} />}
                >
                  {bonus > 0
                    ? t(`اعتمد وادّي ${formatSigned(bonus)}`, `Approve (+${number(bonus)})`)
                    : t('اعتمد التسليم', 'Approve submission')}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    >
      {target && assignee && (
        <div className="grid gap-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg)] p-3">
            <span className="font-bold">
              {t('العضو:', 'Member:')} <span className="text-[var(--link)]">{assignee.full_name}</span>
            </span>
            <StateChip tone={assignee.status === 'approved' ? 'primary' : assignee.status === 'under_review' ? 'accent' : assignee.status === 'revision' ? 'warning' : 'muted'}>
              {assignee.status === 'approved' ? t('معتمد', 'Approved')
                : assignee.status === 'under_review' ? t('تحت المراجعة', 'In review')
                  : assignee.status === 'revision' ? t('تعديل', 'Revision')
                    : t('مستني', 'Pending')}
            </StateChip>
          </div>

          {submissionUpdatedAt && (
            <p className="text-xs text-[var(--text-muted)]">
              {t('آخر تحديث:', 'Last updated:')}{' '}
              {locale === 'ar'
                ? formatDateTime(submissionUpdatedAt)
                : date(submissionUpdatedAt, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </p>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--border)] p-3">
              <p className="text-xs font-bold text-[var(--text-muted)]">{t('الموعد النهائي', 'Deadline')}</p>
              <p className="mt-0.5 font-bold">
                {deadline
                  ? (locale === 'ar' ? formatDeadline(deadline, { weekday: true }) : date(deadline, { weekday: 'long', day: 'numeric', month: 'long' }))
                  : t('بدون موعد', 'No deadline')}
              </p>
              {deadline && submittedAt && assignee.status === 'under_review' && (
                <p className={`mt-0.5 text-xs font-bold ${submittedLate ? 'text-[var(--danger-text)]' : 'text-[var(--success-text)]'}`}>
                  {submittedLate ? t('اتسلّمت بعد الموعد', 'Submitted late') : t('اتسلّمت في الموعد', 'Submitted on time')}
                </p>
              )}
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/30">
              <p className="flex items-center gap-1 text-xs font-bold text-amber-800 dark:text-amber-200">
                <Gift size={13} aria-hidden="true" />
                {t('بونص المهمة', 'Task bonus')}
              </p>
              <p className="mt-0.5 font-black tabular-nums text-amber-900 dark:text-amber-100">
                {bonus > 0
                  ? t(`${formatSigned(bonus)} بونص عند الاعتماد`, `+${number(bonus)} bonus on approval`)
                  : t('بدون بونص', 'No bonus')}
              </p>
            </div>
          </div>

          {href && (
            <a
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className="flex min-h-11 items-center gap-2 break-all rounded-xl border border-[var(--border)] px-3 py-2 font-bold text-[var(--link)] hover:bg-[var(--primary-soft)]"
            >
              <ExternalLink size={16} className="shrink-0" aria-hidden="true" />
              <span dir="ltr" className="min-w-0 break-all text-start">{href}</span>
            </a>
          )}

          {submissionNote && (
            <div className="rounded-xl border border-[var(--border)] p-3">
              <p className="mb-1 text-xs font-bold text-[var(--text-muted)]">
                {assignee.status === 'revision'
                  ? t('آخر ملاحظة تعديل', 'Latest revision note')
                  : t('ملاحظة / تفاصيل تسليم العضو', 'Member submission note')}
              </p>
              <p className="whitespace-pre-line leading-7">{submissionNote}</p>
            </div>
          )}

          {!hasSubmission && (
            <p className="rounded-xl border border-dashed border-[var(--border)] p-3 text-center text-xs text-[var(--text-muted)]">
              {t('العضو لسه مرفعش رابط أو ملاحظة تسليم.', 'The member has not attached a submission link or note yet.')}
            </p>
          )}

          <label className="grid gap-1.5 text-xs font-bold text-[var(--text-muted)]">
            <span>
              {isApproved
                ? t('سبب إلغاء الاعتماد (مطلوب)', 'Reason for revoking approval (required)')
                : t('ملاحظة للعضو / سبب التعديل (مطلوب عند طلب التعديل)', 'Feedback / revision reason (required for revision)')}
            </span>
            <textarea
              id="team-task-review-reason"
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t('اكتب للعضو إيه اللي محتاج يتعدل أو سبب القرار...', 'Explain what needs revision or the reason for this decision...')}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm font-normal text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
            />
          </label>
        </div>
      )}
    </Modal>
  );
}

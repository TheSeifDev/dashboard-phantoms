'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Plus, Search } from 'lucide-react';
import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';

export type TaskListItem = {
  assignmentId: string;
  taskId: string;
  title: string;
  state: string;
  deadline: string | null;
  points: number;
  memberId?: number;
  memberName?: string;
};

const STATE_META: Record<
  string,
  { ar: string; en: string; tone: 'primary' | 'success' | 'warning' | 'danger' }
> = {
  assigned: { ar: 'مُكلَّفة', en: 'Assigned', tone: 'primary' },
  started: { ar: 'قيد التنفيذ', en: 'Started', tone: 'primary' },
  in_progress: { ar: 'قيد التنفيذ', en: 'In progress', tone: 'primary' },
  submitted: { ar: 'تحت المراجعة', en: 'Submitted', tone: 'warning' },
  reviewed: { ar: 'تمت المراجعة', en: 'Reviewed', tone: 'warning' },
  revision_requested: { ar: 'مطلوب تعديل', en: 'Revision requested', tone: 'danger' },
  approved: { ar: 'معتمدة', en: 'Approved', tone: 'success' },
};

export function TasksWorkspaceView({
  kind,
  teamId,
  basePath,
  items,
  canCreate,
}: {
  kind: 'member' | 'admin' | 'team';
  teamId?: string;
  basePath: string;
  items: TaskListItem[];
  canCreate: boolean;
}) {
  const router = useRouter();
  const { locale, t } = useLocale();
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState<string>('all');
  const [showCreate, setShowCreate] = useState(false);

  const [targets, setTargets] = useState<{
    members: Array<{ member_id: number; full_name: string }>;
    teams?: Array<{ team_id: string; name: string }>;
  }>({ members: [] });
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [points, setPoints] = useState('10');
  const [deadline, setDeadline] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<number[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<string>(teamId ?? '');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!showCreate || !canCreate) return;
    const qs = new URLSearchParams({ kind });
    if (teamId) qs.set('team', teamId);
    fetch(`/api/work/task-targets?${qs}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data === 'object') {
          setTargets({
            members: Array.isArray(data.members) ? data.members : [],
            teams: Array.isArray(data.teams) ? data.teams : [],
          });
        }
      })
      .catch(() => undefined);
  }, [showCreate, canCreate, kind, teamId]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: items.length };
    for (const item of items) {
      map[item.state] = (map[item.state] ?? 0) + 1;
    }
    return map;
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (stateFilter !== 'all' && item.state !== stateFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.memberName ?? '').toLowerCase().includes(q) ||
        item.state.toLowerCase().includes(q)
      );
    });
  }, [items, query, stateFilter]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!title.trim() || selectedMembers.length === 0) {
      setError(
        t('أدخل عنوان المهمة واختر عضواً واحداً على الأقل.', 'Enter a task title and select at least one member.'),
      );
      return;
    }
    setCreating(true);
    try {
      let deadlineIso: string | null = null;
      if (deadline) {
        deadlineIso = cairoInputToInstant(deadline);
      }
      const res = await fetch('/api/work/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          workspace: { kind, ...(teamId ? { teamId } : {}) },
          payload: {
            action: 'create',
            title: title.trim(),
            description: description.trim(),
            points: Number(points) || 0,
            deadline: deadlineIso,
            memberIds: selectedMembers,
            ...(kind === 'admin' && selectedTeamId ? { teamId: selectedTeamId } : {}),
          },
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error || t('تعذر إنشاء المهمة.', 'Could not create task.'));
        return;
      }
      setTitle('');
      setDescription('');
      setDeadline('');
      setSelectedMembers([]);
      setShowCreate(false);
      router.refresh();
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="ph-page">
      <section className="ph-page-header">
        <div>
          <span className="ph-page-kicker">{t('دورة حياة المهام الموحدة', 'Unified Task Lifecycle')}</span>
          <h1 className="ph-page-title">
            {kind === 'member'
              ? t('مهامي والتسليمات', 'My Tasks & Submissions')
              : t('إدارة المهام والمراجعات', 'Tasks & Review Queue')}
          </h1>
          <p className="ph-page-desc">
            {t(
              'تكليف ← بدء ← تسليم ← مراجعة ← اعتماد مع توقيت القاهرة ورصيد الأداء التلقائي.',
              'Assigned → Started → Submitted → Reviewed → Approved with Cairo deadlines and atomic performance credit.',
            )}
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <div style={{ position: 'relative', minWidth: 220 }}>
            <Search
              size={15}
              aria-hidden="true"
              style={{
                position: 'absolute',
                insetInlineStart: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              type="search"
              className="ph-input"
              style={{ paddingInlineStart: 36 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('بحث عن مهمة أو عضو…', 'Search task or member…')}
            />
          </div>
          {canCreate && (
            <button
              type="button"
              className="ph-btn-primary"
              onClick={() => setShowCreate((v) => !v)}
            >
              <Plus size={16} aria-hidden="true" />
              <span>{showCreate ? t('إغلاق النموذج', 'Close form') : t('مهمة جديدة', 'New task')}</span>
            </button>
          )}
        </div>
      </section>

      <section className="ph-kpi-grid">
        <div className="ph-kpi-card" data-tone="primary">
          <span className="ph-kpi-label">{t('إجمالي التكليفات', 'Total Assignments')}</span>
          <strong className="ph-kpi-value">{counts.all ?? 0}</strong>
        </div>
        <div className="ph-kpi-card" data-tone="warning">
          <span className="ph-kpi-label">{t('بانتظار المراجعة', 'Pending Review')}</span>
          <strong className="ph-kpi-value">{counts.submitted ?? 0}</strong>
        </div>
        <div className="ph-kpi-card" data-tone="danger">
          <span className="ph-kpi-label">{t('مطلوب تعديل', 'Needs Revision')}</span>
          <strong className="ph-kpi-value">{counts.revision_requested ?? 0}</strong>
        </div>
        <div className="ph-kpi-card" data-tone="success">
          <span className="ph-kpi-label">{t('معتمدة', 'Approved')}</span>
          <strong className="ph-kpi-value">{counts.approved ?? 0}</strong>
        </div>
      </section>

      {showCreate && canCreate && (
        <form onSubmit={handleCreate} className="ph-card">
          <h2 className="ph-card-title">{t('إنشاء وتكليف مهمة جديدة', 'Create & Assign Task')}</h2>
          {error && (
            <div className="ph-alert" data-tone="danger">
              {error}
            </div>
          )}
          <div className="ph-grid-2">
            <label className="ph-label">
              <span>{t('عنوان المهمة', 'Task title')}</span>
              <input
                type="text"
                className="ph-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </label>
            <label className="ph-label">
              <span>{t('النقاط عند الاعتماد', 'Approval points')}</span>
              <input
                type="number"
                className="ph-input"
                value={points}
                onChange={(e) => setPoints(e.target.value)}
                min={0}
                max={1000}
              />
            </label>
            <label className="ph-label">
              <span>{t('الموعد النهائي (بتوقيت القاهرة)', 'Deadline (Cairo time)')}</span>
              <input
                type="datetime-local"
                className="ph-input"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
              />
            </label>
            {kind === 'admin' && targets.teams && targets.teams.length > 0 && (
              <label className="ph-label">
                <span>{t('الفريق (اختياري)', 'Team (optional)')}</span>
                <select
                  className="ph-select"
                  value={selectedTeamId}
                  onChange={(e) => setSelectedTeamId(e.target.value)}
                >
                  <option value="">{t('عام / بدون فريق محدد', 'General / no specific team')}</option>
                  {targets.teams.map((tm) => (
                    <option key={tm.team_id} value={tm.team_id}>
                      {tm.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <label className="ph-label">
            <span>{t('وصف وتعليمات المهمة', 'Description & instructions')}</span>
            <textarea
              className="ph-textarea"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>

          <fieldset
            style={{
              border: '1px solid var(--glass-border)',
              borderRadius: 14,
              padding: 12,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <legend style={{ fontSize: 13, fontWeight: 700, padding: '0 6px' }}>
              {t('الأعضاء المكلفون', 'Assignees')} ({selectedMembers.length})
            </legend>
            {targets.members.length === 0 ? (
              <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                {t('جارٍ تحميل الأعضاء…', 'Loading members…')}
              </span>
            ) : (
              targets.members.map((m) => {
                const checked = selectedMembers.includes(m.member_id);
                return (
                  <label
                    key={m.member_id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '5px 10px',
                      borderRadius: 10,
                      fontSize: 13,
                      background: checked ? 'var(--primary-soft)' : 'var(--glass-bg-soft)',
                      border: '1px solid var(--glass-hairline)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedMembers((prev) =>
                          e.target.checked
                            ? [...prev, m.member_id]
                            : prev.filter((id) => id !== m.member_id),
                        )
                      }
                    />
                    <span>{m.full_name}</span>
                  </label>
                );
              })
            )}
          </fieldset>

          <div>
            <button type="submit" className="ph-btn-primary" disabled={creating}>
              {creating ? t('جارٍ الإنشاء…', 'Creating…') : t('إنشاء التكليف', 'Create assignment')}
            </button>
          </div>
        </form>
      )}

      <div className="ph-tabs" role="tablist" aria-label={t('تصفية حسب الحالة', 'Filter by status')}>
        {['all', 'assigned', 'in_progress', 'submitted', 'revision_requested', 'approved'].map(
          (st) => {
            const label =
              st === 'all'
                ? t('الكل', 'All')
                : locale === 'ar'
                  ? STATE_META[st]?.ar ?? st
                  : STATE_META[st]?.en ?? st;
            return (
              <button
                key={st}
                type="button"
                className="ph-tab"
                data-active={stateFilter === st ? 'true' : 'false'}
                onClick={() => setStateFilter(st)}
              >
                <span>{label}</span>
                <span>({counts[st] ?? 0})</span>
              </button>
            );
          },
        )}
      </div>

      <section className="ph-card">
        {filtered.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            {t('لا توجد تكليفات مطابقة للتصفية الحالية.', 'No tasks match the current filter.')}
          </p>
        ) : (
          <ul className="ph-list">
            {filtered.map((item) => {
              const meta = STATE_META[item.state] ?? {
                ar: item.state,
                en: item.state,
                tone: 'primary' as const,
              };
              return (
                <li key={item.assignmentId} className="ph-list-row">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <Link
                      href={`${basePath}/tasks/${item.assignmentId}`}
                      style={{
                        fontWeight: 800,
                        fontSize: 15,
                        color: 'var(--text)',
                        textDecoration: 'none',
                        display: 'inline-block',
                      }}
                    >
                      {item.title}
                    </Link>
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 12,
                        marginTop: 5,
                        fontSize: 12.5,
                        color: 'var(--text-muted)',
                      }}
                    >
                      {item.memberName && <span>{item.memberName}</span>}
                      {item.deadline && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <CalendarClock size={13} aria-hidden="true" />
                          {formatCairoDateTime(new Date(item.deadline).toISOString())}
                        </span>
                      )}
                      {item.points > 0 && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <CheckCircle2 size={13} aria-hidden="true" />
                          +{item.points} {t('نقطة', 'pts')}
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className="ph-badge" data-tone={meta.tone}>
                      {locale === 'ar' ? meta.ar : meta.en}
                    </span>
                    <Link
                      href={`${basePath}/tasks/${item.assignmentId}`}
                      className="ph-btn-secondary"
                      style={{ padding: '7px 12px', fontSize: 13 }}
                    >
                      {t('فتح التفاصيل', 'Open')}
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

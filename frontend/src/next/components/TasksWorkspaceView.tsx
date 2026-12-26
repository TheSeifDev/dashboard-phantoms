'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Folder,
  FolderOpen,
  Kanban,
  List,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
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
  { ar: string; en: string; tone: 'primary' | 'success' | 'warning' | 'danger'; progress: number }
> = {
  assigned: { ar: 'مُكلَّفة', en: 'Assigned', tone: 'primary', progress: 15 },
  started: { ar: 'قيد التنفيذ', en: 'Started', tone: 'primary', progress: 45 },
  in_progress: { ar: 'قيد التنفيذ', en: 'In progress', tone: 'primary', progress: 50 },
  submitted: { ar: 'تحت المراجعة', en: 'Submitted', tone: 'warning', progress: 80 },
  reviewed: { ar: 'تمت المراجعة', en: 'Reviewed', tone: 'warning', progress: 90 },
  revision_requested: { ar: 'مطلوب تعديل', en: 'Revision requested', tone: 'danger', progress: 60 },
  approved: { ar: 'معتمدة', en: 'Approved', tone: 'success', progress: 100 },
};

const BOARD_COLUMNS: Array<{
  key: string;
  labelAr: string;
  labelEn: string;
  tone: 'primary' | 'warning' | 'danger' | 'success';
  states: string[];
}> = [
  { key: 'todo', labelAr: 'مُكلَّفة', labelEn: 'Assigned', tone: 'primary', states: ['assigned'] },
  {
    key: 'progress',
    labelAr: 'قيد التنفيذ',
    labelEn: 'In Progress',
    tone: 'primary',
    states: ['started', 'in_progress', 'revision_requested'],
  },
  {
    key: 'review',
    labelAr: 'تحت المراجعة',
    labelEn: 'Under Review',
    tone: 'warning',
    states: ['submitted', 'reviewed'],
  },
  { key: 'done', labelAr: 'معتمدة', labelEn: 'Approved', tone: 'success', states: ['approved'] },
];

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
  const [viewMode, setViewMode] = useState<'board' | 'folders' | 'list'>('board');
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);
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

  const folders = useMemo(() => {
    const map = new Map<
      string,
      {
        taskId: string;
        title: string;
        points: number;
        deadline: string | null;
        assignments: TaskListItem[];
        approvedCount: number;
      }
    >();
    for (const item of filtered) {
      let folder = map.get(item.taskId);
      if (!folder) {
        folder = {
          taskId: item.taskId,
          title: item.title,
          points: item.points,
          deadline: item.deadline,
          assignments: [],
          approvedCount: 0,
        };
        map.set(item.taskId, folder);
      }
      folder.assignments.push(item);
      if (item.state === 'approved') folder.approvedCount += 1;
    }
    return Array.from(map.values());
  }, [filtered]);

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

  async function handleBulkAction(action: 'approve' | 'request_revision') {
    if (!canCreate || selectedIds.length === 0) return;
    setBulkBusy(true);
    setBulkMsg(null);
    let okCount = 0;
    try {
      for (const assignmentId of selectedIds) {
        const res = await fetch('/api/work/tasks', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({
            workspace: { kind, ...(teamId ? { teamId } : {}) },
            payload: {
              action,
              assignmentId,
              feedback:
                action === 'approve'
                  ? 'Approved via workspace batch review.'
                  : 'Revision requested via workspace batch review.',
            },
          }),
        });
        if (res.ok) okCount += 1;
      }
      setBulkMsg(
        t(
          `تم تحديث ${okCount} من ${selectedIds.length} تكليفات.`,
          `Updated ${okCount} of ${selectedIds.length} selected assignments.`,
        ),
      );
      setSelectedIds([]);
      router.refresh();
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <div className="ph-page" data-testid="tasks-workspace">
      <section className="ph-page-header">
        <div>
          <span className="ph-page-kicker">
            <Sparkles size={14} aria-hidden="true" />
            {t('مساحة عمل المهام والتكليفات', 'Modern Task Workspace')}
          </span>
          <h1 className="ph-page-title">
            {kind === 'member'
              ? t('مهامي والتسليمات', 'My Tasks & Submissions')
              : t('إدارة المهام والمراجعات', 'Tasks & Review Queue')}
          </h1>
          <p className="ph-page-desc">
            {t(
              'تكليف ← بدء ← تسليم ← مراجعة ← اعتماد مع مجلدات المشاريع ولوحة كانبان وسجل كامل بتوقيت القاهرة.',
              'Assigned → Started → Submitted → Reviewed → Approved with project folders, Kanban board, and full Cairo history.',
            )}
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <div className="ph-tabs" role="tablist" aria-label={t('طريقة عرض المهام', 'Task view mode')}>
            <button
              type="button"
              className="ph-tab"
              data-active={viewMode === 'board' ? 'true' : 'false'}
              onClick={() => setViewMode('board')}
            >
              <Kanban size={15} aria-hidden="true" />
              <span>{t('لوحة', 'Board')}</span>
            </button>
            <button
              type="button"
              className="ph-tab"
              data-active={viewMode === 'folders' ? 'true' : 'false'}
              onClick={() => setViewMode('folders')}
            >
              <Folder size={15} aria-hidden="true" />
              <span>{t('مجلدات', 'Folders')}</span>
            </button>
            <button
              type="button"
              className="ph-tab"
              data-active={viewMode === 'list' ? 'true' : 'false'}
              onClick={() => setViewMode('list')}
            >
              <List size={15} aria-hidden="true" />
              <span>{t('قائمة', 'List')}</span>
            </button>
          </div>

          {canCreate && (
            <button
              type="button"
              className="ph-btn-primary"
              onClick={() => setShowCreate((v) => !v)}
            >
              <Plus size={16} aria-hidden="true" />
              <span>{showCreate ? t('إغلاق النموذج', 'Close form') : t('مهمة جديدة', 'Add Task')}</span>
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

      <section className="ph-card" style={{ gap: 12 }}>
        <div className="ph-dir-toolbar">
          <label className="ph-dir-search-box" aria-label={t('بحث عن مهمة أو عضو', 'Search tasks')}>
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('ابحث بعنوان المهمة أو اسم العضو…', 'Search by task title or assignee…')}
            />
          </label>
          <div className="ph-tabs">
            {[
              ['all', t('الكل', 'All')],
              ['assigned', t('مُكلَّفة', 'Assigned')],
              ['started', t('قيد التنفيذ', 'Started')],
              ['submitted', t('تحت المراجعة', 'Submitted')],
              ['revision_requested', t('مطلوب تعديل', 'Revision')],
              ['approved', t('معتمدة', 'Approved')],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="ph-tab"
                data-active={stateFilter === key ? 'true' : 'false'}
                onClick={() => setStateFilter(key)}
                style={{ minHeight: 34, padding: '5px 11px', fontSize: 12.5 }}
              >
                {label} ({counts[key] ?? 0})
              </button>
            ))}
          </div>
        </div>

        {canCreate && selectedIds.length > 0 && (
          <div className="ph-list-row" style={{ borderColor: 'var(--primary)' }}>
            <strong style={{ fontSize: 13 }}>
              {t(`تم تحديد ${selectedIds.length} مهام`, `${selectedIds.length} selected`)}
            </strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="ph-btn-primary"
                style={{ padding: '7px 12px', fontSize: 12.5 }}
                disabled={bulkBusy}
                onClick={() => handleBulkAction('approve')}
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                {t('اعتماد المحدد', 'Bulk Approve')}
              </button>
              <button
                type="button"
                className="ph-btn-secondary"
                style={{ padding: '7px 12px', fontSize: 12.5 }}
                disabled={bulkBusy}
                onClick={() => handleBulkAction('request_revision')}
              >
                {t('طلب تعديل', 'Request Revision')}
              </button>
              <button
                type="button"
                className="ph-btn-secondary"
                style={{ padding: '7px 12px', fontSize: 12.5 }}
                onClick={() => setSelectedIds([])}
              >
                {t('إلغاء التحديد', 'Clear')}
              </button>
            </div>
          </div>
        )}
        {bulkMsg && <div className="ph-alert" data-tone="success">{bulkMsg}</div>}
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

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="ph-btn-secondary" onClick={() => setShowCreate(false)}>
              {t('إلغاء', 'Cancel')}
            </button>
            <button type="submit" className="ph-btn-primary" disabled={creating}>
              {creating ? t('جارٍ الإنشاء…', 'Creating…') : t('إنشاء المهمة', 'Create Task')}
            </button>
          </div>
        </form>
      )}

      {viewMode === 'board' && (
        <section className="ph-kanban-grid">
          {BOARD_COLUMNS.map((col) => {
            const colItems = filtered.filter((item) => col.states.includes(item.state));
            return (
              <div key={col.key} className="ph-kanban-col">
                <div className="ph-kanban-col-head">
                  <strong>{locale === 'ar' ? col.labelAr : col.labelEn}</strong>
                  <span className="ph-badge" data-tone={col.tone}>{colItems.length}</span>
                </div>
                <div className="ph-kanban-cards">
                  {colItems.length === 0 ? (
                    <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)', padding: '10px 4px' }}>
                      {t('لا توجد مهام هنا', 'No tasks in this column')}
                    </p>
                  ) : (
                    colItems.map((item) => {
                      const meta = STATE_META[item.state] ?? STATE_META.assigned;
                      return (
                        <Link
                          key={item.assignmentId}
                          href={`${basePath}/tasks/${item.assignmentId}`}
                          className="ph-kanban-card"
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                            <span className="ph-badge" data-tone={meta.tone}>
                              {locale === 'ar' ? meta.ar : meta.en}
                            </span>
                            <span className="ph-badge">+{item.points} pts</span>
                          </div>
                          <h3 className="ph-kanban-card-title">{item.title}</h3>
                          <div className="ph-progress-track" aria-hidden="true">
                            <div className="ph-progress-fill" style={{ width: `${meta.progress}%` }} />
                          </div>
                          <div className="ph-kanban-card-foot">
                            <span>{item.memberName ?? t('مكلّف', 'Assigned')}</span>
                            {item.deadline && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                <CalendarClock size={12} aria-hidden="true" />
                                {formatCairoDateTime(item.deadline, locale)}
                              </span>
                            )}
                          </div>
                        </Link>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {viewMode === 'folders' && (
        <section className="ph-dir-grid">
          {folders.length === 0 ? (
            <div className="ph-card">
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                {t('لا توجد مجلدات مهام حالياً.', 'No task folders match your filter.')}
              </p>
            </div>
          ) : (
            folders.map((folder) => {
              const pct =
                folder.assignments.length > 0
                  ? Math.round((folder.approvedCount / folder.assignments.length) * 100)
                  : 0;
              const isOpen = openFolderId === folder.taskId;
              return (
                <article key={folder.taskId} className="ph-folder-card">
                  <button
                    type="button"
                    className="ph-folder-head"
                    onClick={() => setOpenFolderId(isOpen ? null : folder.taskId)}
                    aria-expanded={isOpen}
                  >
                    <div className="ph-folder-icon">
                      {isOpen ? <FolderOpen size={22} /> : <Folder size={22} />}
                    </div>
                    <div style={{ flex: 1, minWidth: 0, textAlign: 'start' }}>
                      <h3 className="ph-member-name">{folder.title}</h3>
                      <p className="ph-member-sub">
                        {folder.approvedCount}/{folder.assignments.length} {t('معتمد', 'approved')} • +{folder.points} pts
                      </p>
                    </div>
                    <span className="ph-badge" data-tone={pct === 100 ? 'success' : 'primary'}>
                      {pct}%
                    </span>
                  </button>

                  <div className="ph-progress-track" aria-hidden="true">
                    <div className="ph-progress-fill" style={{ width: `${pct}%` }} />
                  </div>

                  {isOpen && (
                    <ul className="ph-list" style={{ marginTop: 4 }}>
                      {folder.assignments.map((a) => {
                        const meta = STATE_META[a.state] ?? STATE_META.assigned;
                        return (
                          <li key={a.assignmentId} className="ph-list-row" style={{ padding: '9px 11px' }}>
                            <Link
                              href={`${basePath}/tasks/${a.assignmentId}`}
                              style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)', textDecoration: 'none' }}
                            >
                              {a.memberName ?? `#${a.assignmentId.slice(0, 6)}`}
                            </Link>
                            <span className="ph-badge" data-tone={meta.tone}>
                              {locale === 'ar' ? meta.ar : meta.en}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}

      {viewMode === 'list' && (
        <section className="ph-card">
          {filtered.length === 0 ? (
            <p style={{ margin: 0, color: 'var(--text-muted)', textAlign: 'center', padding: 20 }}>
              {t('لا توجد مهام مطابقة.', 'No matching tasks found.')}
            </p>
          ) : (
            <ul className="ph-list">
              {filtered.map((item) => {
                const meta = STATE_META[item.state] ?? STATE_META.assigned;
                const checked = selectedIds.includes(item.assignmentId);
                return (
                  <li key={item.assignmentId} className="ph-list-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      {canCreate && (
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={item.title}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked
                                ? [...prev, item.assignmentId]
                                : prev.filter((id) => id !== item.assignmentId),
                            )
                          }
                        />
                      )}
                      <Link
                        href={`${basePath}/tasks/${item.assignmentId}`}
                        style={{ textDecoration: 'none', color: 'var(--text)', minWidth: 0 }}
                      >
                        <strong style={{ display: 'block', fontSize: 14.5 }}>{item.title}</strong>
                        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {item.memberName ? `${item.memberName} • ` : ''}
                          {item.deadline
                            ? formatCairoDateTime(item.deadline, locale)
                            : t('بدون موعد نهائي', 'No deadline')}
                        </span>
                      </Link>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="ph-badge">+{item.points} pts</span>
                      <span className="ph-badge" data-tone={meta.tone}>
                        {locale === 'ar' ? meta.ar : meta.en}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

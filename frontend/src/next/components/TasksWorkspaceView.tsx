'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  Folder,
  FolderOpen,
  Kanban,
  List,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';

/** Canonical task types live in the server service; this is a type-only import (erased at build). */
export type {
  CanonicalTaskAssignment,
  CanonicalTaskCounts,
  TaskFilter,
  TaskScope,
} from '../server/tasks-types';

import type { CanonicalTaskAssignment, CanonicalTaskCounts, TaskFilter, TaskScope } from '../server/tasks-types';

export type TaskListItem = CanonicalTaskAssignment;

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

const FILTER_MATCHERS: Record<TaskFilter, (item: CanonicalTaskAssignment) => boolean> = {
  all: () => true,
  overdue: (item) => item.overdue,
  review: (item) => item.state === 'submitted' || item.state === 'reviewed',
  approved: (item) => item.state === 'approved',
  progress: (item) => ['started', 'in_progress', 'revision_requested'].includes(item.state),
  assigned: (item) => item.state === 'assigned',
};

const OVERDUE_BY_COLUMN: Record<string, (item: CanonicalTaskAssignment) => boolean> = {
  todo: (i) => i.overdue && i.state === 'assigned',
  progress: (i) => i.overdue && ['started', 'in_progress', 'revision_requested'].includes(i.state),
  review: (i) => i.overdue && (i.state === 'submitted' || i.state === 'reviewed'),
  done: () => false,
};

export function TasksWorkspaceView({
  kind,
  teamId,
  basePath,
  items,
  counts,
  scope,
  initialFilter,
  loadError,
  canCreate,
}: {
  kind: 'member' | 'admin' | 'team';
  teamId?: string;
  basePath: string;
  items: TaskListItem[];
  counts: CanonicalTaskCounts;
  scope: TaskScope;
  initialFilter: TaskFilter;
  loadError: string | null;
  canCreate: boolean;
}) {
  const router = useRouter();
  const { locale, t } = useLocale();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<TaskFilter>(initialFilter);
  const [viewMode, setViewMode] = useState<'cards' | 'board' | 'folders' | 'list'>('cards');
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

  // Keep the URL (?filter=…) in sync so a filtered Tasks view is shareable
  // and the Dashboard widgets can deep-link into it.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (filter === 'all') url.searchParams.delete('filter');
    else url.searchParams.set('filter', filter);
    const next = `${url.pathname}${url.search}`;
    if (next !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(window.history.state, '', next);
    }
  }, [filter]);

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

  const filterCounts: Record<TaskFilter, number> = useMemo(
    () => ({
      all: items.length,
      overdue: items.filter(FILTER_MATCHERS.overdue).length,
      review: items.filter(FILTER_MATCHERS.review).length,
      approved: items.filter(FILTER_MATCHERS.approved).length,
      progress: items.filter(FILTER_MATCHERS.progress).length,
      assigned: items.filter(FILTER_MATCHERS.assigned).length,
    }),
    [items],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = FILTER_MATCHERS[filter];
    return items.filter((item) => {
      if (!match(item)) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.memberName ?? '').toLowerCase().includes(q) ||
        item.state.toLowerCase().includes(q)
      );
    });
  }, [items, query, filter]);

  const hasActiveFilters = filter !== 'all' || query.trim() !== '';
  const clearFilters = () => {
    setFilter('all');
    setQuery('');
  };

  const folders = useMemo(() => {
    const map = new Map<
      string,
      {
        taskId: string;
        title: string;
        points: number;
        deadline: string | null;
        source: string;
        teamName: string | null;
        assignments: TaskListItem[];
        approvedCount: number;
      }
    >();
    for (const item of filtered) {
      const key = `${item.source}:${item.taskId}`;
      let folder = map.get(key);
      if (!folder) {
        folder = {
          taskId: key,
          title: item.title,
          points: item.points,
          deadline: item.deadline,
          source: item.source,
          teamName: item.teamName,
          assignments: [],
          approvedCount: 0,
        };
        map.set(key, folder);
      }
      folder.assignments.push(item);
      if (item.state === 'approved') folder.approvedCount += 1;
    }
    return Array.from(map.values());
  }, [filtered]);

  const taskHref = (item: CanonicalTaskAssignment) => `${basePath}/tasks/${encodeURIComponent(item.assignmentId)}`;
  const selectable = (item: CanonicalTaskAssignment) => canCreate && item.actionable;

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

  const scopeLabel =
    kind === 'member'
      ? t('نطاقي: مهامي المكلّف بها', 'Scope: My assignments')
      : kind === 'team'
        ? t(`نطاق الفريق: ${scope.teamName ?? scope.label}`, `Team scope: ${scope.teamName ?? scope.label}`)
        : t(`نطاق ${scope.label}: كل الفرق والأعضاء`, `${scope.label}: all teams & members`);

  const emptyWorkspace = counts.total === 0;

  if (loadError) {
    return (
      <div className="ph-page" data-testid="tasks-workspace" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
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
          </div>
        </section>
        <div className="ph-badge" data-tone="primary" data-testid="tasks-scope-indicator">
          <Building2 size={13} aria-hidden="true" /> {scopeLabel}
        </div>
        <div className="ph-alert" data-tone="danger" role="alert" data-testid="tasks-load-error">
          <AlertTriangle size={16} aria-hidden="true" />
          <div style={{ flex: 1 }}>
            <strong>{t('تعذر تحميل المهام', 'Tasks could not be loaded')}</strong>
            <p style={{ margin: '4px 0 8px', fontSize: 13 }}>
              {t(
                'حدث خطأ أثناء جلب بيانات المهام. هذه ليست حالة «لا توجد مهام» — أعد المحاولة.',
                'Something went wrong while loading task data. This is not a “no tasks” result — please retry.',
              )}
            </p>
            <button
              type="button"
              className="ph-btn-primary"
              data-testid="tasks-retry"
              onClick={() => {
                setBulkMsg(null);
                router.refresh();
              }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              {t('إعادة المحاولة', 'Retry')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ph-page" data-testid="tasks-workspace" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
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
            <button type="button" className="ph-tab" data-active={viewMode === 'cards' ? 'true' : 'false'} onClick={() => setViewMode('cards')} aria-pressed={viewMode === 'cards'}>
              <FolderOpen size={15} aria-hidden="true" /><span>{t('المهام', 'Tasks')}</span>
            </button>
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

      <div
        className="ph-badge"
        data-tone="primary"
        data-testid="tasks-scope-indicator"
        style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}
      >
        {kind === 'member' ? <UserRound size={13} aria-hidden="true" /> : <Building2 size={13} aria-hidden="true" />}
        {scopeLabel}
      </div>

      <section className="ph-kpi-grid">
        <button
          type="button"
          className="ph-kpi-card"
          data-tone="primary"
          data-testid="tasks-kpi-total"
          onClick={() => setFilter('all')}
          style={{ textAlign: 'start', cursor: 'pointer' }}
        >
          <span className="ph-kpi-label">{t('إجمالي التكليفات', 'Total Assignments')}</span>
          <strong className="ph-kpi-value">{counts.total}</strong>
        </button>
        <button
          type="button"
          className="ph-kpi-card"
          data-tone={counts.overdue > 0 ? 'danger' : 'primary'}
          data-testid="tasks-kpi-overdue"
          onClick={() => setFilter('overdue')}
          style={{ textAlign: 'start', cursor: 'pointer' }}
        >
          <span className="ph-kpi-label">{t('متأخرة', 'Overdue')}</span>
          <strong className="ph-kpi-value">{counts.overdue}</strong>
        </button>
        <button
          type="button"
          className="ph-kpi-card"
          data-tone="warning"
          data-testid="tasks-kpi-review"
          onClick={() => setFilter('review')}
          style={{ textAlign: 'start', cursor: 'pointer' }}
        >
          <span className="ph-kpi-label">{t('بانتظار المراجعة', 'Pending Review')}</span>
          <strong className="ph-kpi-value">{counts.underReview}</strong>
        </button>
        <button
          type="button"
          className="ph-kpi-card"
          data-tone="danger"
          data-testid="tasks-kpi-revision"
          onClick={() => setFilter('progress')}
          style={{ textAlign: 'start', cursor: 'pointer' }}
        >
          <span className="ph-kpi-label">{t('مطلوب تعديل', 'Needs Revision')}</span>
          <strong className="ph-kpi-value">{counts.revisionRequested}</strong>
        </button>
        <button
          type="button"
          className="ph-kpi-card"
          data-tone="success"
          data-testid="tasks-kpi-approved"
          onClick={() => setFilter('approved')}
          style={{ textAlign: 'start', cursor: 'pointer' }}
        >
          <span className="ph-kpi-label">{t('معتمدة', 'Approved')}</span>
          <strong className="ph-kpi-value">{counts.approved}</strong>
        </button>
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
          <div className="ph-tabs" role="tablist" aria-label={t('تصفية المهام', 'Filter tasks')}>
            {(
              [
                ['all', t('الكل', 'All')],
                ['overdue', t('متأخرة', 'Overdue')],
                ['assigned', t('مُكلَّفة', 'Assigned')],
                ['progress', t('قيد التنفيذ', 'In progress')],
                ['review', t('تحت المراجعة', 'Under review')],
                ['approved', t('معتمدة', 'Approved')],
              ] as Array<[TaskFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                className="ph-tab"
                data-filter={key}
                data-tone={key === 'overdue' && filterCounts.overdue > 0 ? 'danger' : undefined}
                data-active={filter === key ? 'true' : 'false'}
                onClick={() => setFilter(key)}
                style={{ minHeight: 34, padding: '5px 11px', fontSize: 12.5 }}
              >
                {key === 'overdue' && <AlertTriangle size={13} aria-hidden="true" />}
                <span>{label}</span>
                <span className="ph-tab-count" dir="ltr">{filterCounts[key]}</span>
              </button>
            ))}
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              className="ph-btn-secondary"
              data-testid="tasks-clear-filters"
              onClick={clearFilters}
              style={{ padding: '7px 12px', fontSize: 12.5 }}
            >
              <X size={14} aria-hidden="true" />
              {t('مسح عوامل التصفية', 'Clear filters')}
            </button>
          )}
        </div>
        {filter === 'overdue' && (
          <div className="ph-alert" data-tone="warning" data-testid="tasks-overdue-summary">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              {t(
                `${filtered.length} تكليف متأخر عن الموعد النهائي (بتوقيت القاهرة) ولم يتم اعتماده بعد.`,
                `${filtered.length} assignment(s) past their Cairo deadline and not yet approved.`,
              )}
            </span>
          </div>
        )}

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

      {emptyWorkspace && (
        <div className="ph-card" data-testid="tasks-empty-workspace">
          <p style={{ margin: 0, fontWeight: 700 }}>{t('لا توجد مهام في هذا النطاق بعد.', 'No tasks in this workspace yet.')}</p>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
            {scopeLabel}
            {' — '}
            {canCreate
              ? t('أنشئ أول مهمة من زر «مهمة جديدة».', 'Create the first task with “Add Task”.')
              : t('ستظهر المهام هنا عندما يكلّفك أحد بها.', 'Tasks will appear here once you are assigned one.')}
          </p>
        </div>
      )}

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

      {!emptyWorkspace && filtered.length === 0 && (
        <div className="ph-card" data-testid="tasks-empty-filter">
          <p style={{ margin: 0, fontWeight: 700 }}>{t('لا توجد مهام مطابقة للتصفية الحالية.', 'No tasks match the current filters.')}</p>
          <p style={{ margin: '4px 0 8px', fontSize: 13, color: 'var(--text-muted)' }}>
            {t(`إجمالي المهام في هذا النطاق: ${counts.total}.`, `${counts.total} task assignment(s) exist in this workspace.`)}
          </p>
          {hasActiveFilters && (
            <button type="button" className="ph-btn-secondary" onClick={clearFilters} style={{ alignSelf: 'flex-start' }}>
              <X size={14} aria-hidden="true" />
              {t('مسح عوامل التصفية', 'Clear filters')}
            </button>
          )}
        </div>
      )}

      {viewMode === 'cards' && filtered.length > 0 && (
        <section className="ph-task-overview-grid" aria-label={t('بطاقات المهام', 'Task cards')}>
          {folders.map((folder) => {
            const pct = folder.assignments.length ? Math.round(folder.approvedCount / folder.assignments.length * 100) : 0;
            const pending = folder.assignments.filter((item) => item.state === 'submitted' || item.state === 'reviewed').length;
            const firstActionable = folder.assignments.find((item) => item.actionable);
            return <article key={folder.taskId} className="ph-task-overview-card" data-testid="task-card">
              <div className="ph-task-overview-top"><span className="ph-badge" data-tone={folder.source === 'legacy' ? 'info' : 'primary'}>{folder.teamName ?? t('مهمة عامة', 'General task')}</span><span className="ph-badge" data-tone={pct === 100 ? 'success' : pending ? 'warning' : 'primary'}>{pending ? t(`${pending} للمراجعة`, `${pending} to review`) : `${pct}%`}</span></div>
              <h2>{folder.title}</h2>
              <p className="ph-task-overview-meta">{folder.deadline ? <><CalendarClock size={15} aria-hidden="true" /> {formatCairoDateTime(folder.deadline, locale)}</> : t('بدون موعد نهائي', 'No deadline')} · +{folder.points} pts</p>
              <div className="ph-progress-track" aria-label={t(`${pct}% معتمد`, `${pct}% approved`)}><div className="ph-progress-fill" style={{width:`${pct}%`}} /></div>
              <div className="ph-task-overview-people" aria-label={t('المكلفون بالمهمة', 'Assigned people')}>
                {folder.assignments.slice(0, 6).map((item) => <span key={item.key} className="ph-task-person" title={`${item.memberName ?? t('عضو', 'Member')} — ${locale === 'ar' ? (STATE_META[item.state]?.ar ?? item.state) : (STATE_META[item.state]?.en ?? item.state)}`}>{(item.memberName ?? '?').trim().slice(0,1).toLocaleUpperCase(locale)}</span>)}
                <span>{folder.assignments.length} {t('مكلف', 'assigned')} · {folder.approvedCount} {t('معتمد', 'approved')}</span>
              </div>
              <div className="ph-task-overview-actions">
                {firstActionable ? <Link href={taskHref(firstActionable)} className="ph-btn-primary">{t('فتح المهمة والتسليمات', 'Open task & submissions')}</Link> : <span className="ph-badge" data-tone="info">{t('مهمة قديمة للعرض', 'Legacy read-only')}</span>}
                <button type="button" className="ph-btn-secondary" onClick={() => setOpenFolderId(openFolderId === folder.taskId ? null : folder.taskId)} aria-expanded={openFolderId === folder.taskId}>{t('حالة الأعضاء', 'People status')}</button>
              </div>
              {openFolderId === folder.taskId && <ul className="ph-task-overview-status">{folder.assignments.map((item) => <li key={item.key}><span className="ph-task-person">{(item.memberName ?? '?').trim().slice(0,1).toLocaleUpperCase(locale)}</span><span>{item.memberName ?? t('عضو', 'Member')}</span><span className="ph-badge" data-tone={STATE_META[item.state]?.tone ?? 'primary'}>{locale === 'ar' ? (STATE_META[item.state]?.ar ?? item.state) : (STATE_META[item.state]?.en ?? item.state)}</span>{item.actionable && <Link href={taskHref(item)}>{t('فتح', 'Open')}</Link>}</li>)}</ul>}
            </article>;
          })}
        </section>
      )}

      {viewMode === 'board' && filtered.length > 0 && (
        <section className="ph-kanban-grid">
          {BOARD_COLUMNS.map((col) => {
            const colItems = filtered.filter((item) => col.states.includes(item.state));
            const overdueCount = colItems.filter(OVERDUE_BY_COLUMN[col.key] ?? (() => false)).length;
            return (
              <div key={col.key} className="ph-kanban-col">
                <div className="ph-kanban-col-head">
                  <strong>{locale === 'ar' ? col.labelAr : col.labelEn}</strong>
                  {overdueCount > 0 && (
                    <span className="ph-badge" data-tone="danger" data-testid={`kanban-overdue-${col.key}`}>
                      <AlertTriangle size={11} aria-hidden="true" /> {overdueCount} {t('متأخرة', 'overdue')}
                    </span>
                  )}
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
                      const body = (
                        <>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                              <span className="ph-badge" data-tone={meta.tone}>
                                {locale === 'ar' ? meta.ar : meta.en}
                              </span>
                              {item.overdue && (
                                <span className="ph-badge" data-tone="danger" data-testid="task-overdue-badge">
                                  <AlertTriangle size={11} aria-hidden="true" /> {t('متأخرة', 'Overdue')}
                                </span>
                              )}
                              {item.source === 'legacy' && (
                                <span className="ph-badge" data-tone="info" data-testid="task-legacy-badge">
                                  {t('أرشيف', 'Legacy')}
                                </span>
                              )}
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
                        </>
                      );
                      return item.actionable ? (
                        <Link
                          key={item.key}
                          href={taskHref(item)}
                          className="ph-kanban-card"
                          data-testid="task-card"
                        >
                          {body}
                        </Link>
                      ) : (
                        <article
                          key={item.key}
                          className="ph-kanban-card"
                          data-testid="task-card"
                          data-readonly="true"
                          aria-label={`${item.title} (legacy, read-only)`}
                        >
                          {body}
                        </article>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {viewMode === 'folders' && filtered.length > 0 && (
        <section className="ph-dir-grid">
          {folders.map((folder) => {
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
                      const name = a.memberName ?? `#${a.assignmentId.slice(0, 6)}`;
                      return (
                        <li key={a.key} className="ph-list-row" style={{ padding: '9px 11px' }}>
                          {a.actionable ? (
                            <Link
                              href={taskHref(a)}
                              style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)', textDecoration: 'none' }}
                            >
                              {name}
                            </Link>
                          ) : (
                            <span style={{ fontWeight: 700, fontSize: 13 }}>{name}</span>
                          )}
                          <span style={{ display: 'inline-flex', gap: 6 }}>
                            {a.overdue && (
                              <span className="ph-badge" data-tone="danger" data-testid="task-overdue-badge">
                                <AlertTriangle size={11} aria-hidden="true" /> {t('متأخرة', 'Overdue')}
                              </span>
                            )}
                            <span className="ph-badge" data-tone={meta.tone}>
                              {locale === 'ar' ? meta.ar : meta.en}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </article>
            );
          })}
        </section>
      )}

      {viewMode === 'list' && filtered.length > 0 && (
        <section className="ph-card">
          <ul className="ph-list">
            {filtered.map((item) => {
              const meta = STATE_META[item.state] ?? STATE_META.assigned;
              const checked = selectedIds.includes(item.assignmentId);
              const detail = (
                <>
                  <strong style={{ display: 'block', fontSize: 14.5 }}>{item.title}</strong>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {item.memberName ? `${item.memberName} • ` : ''}
                    {item.deadline ? formatCairoDateTime(item.deadline, locale) : t('بدون موعد نهائي', 'No deadline')}
                  </span>
                </>
              );
              return (
                <li key={item.key} className="ph-list-row" data-testid="task-row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    {selectable(item) && (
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
                    {item.actionable ? (
                      <Link href={taskHref(item)} style={{ textDecoration: 'none', color: 'var(--text)', minWidth: 0 }}>
                        {detail}
                      </Link>
                    ) : (
                      <div style={{ minWidth: 0 }}>{detail}</div>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {item.overdue && (
                      <span className="ph-badge" data-tone="danger" data-testid="task-overdue-badge">
                        <AlertTriangle size={11} aria-hidden="true" /> {t('متأخرة', 'Overdue')}
                      </span>
                    )}
                    <span className="ph-badge">+{item.points} pts</span>
                    <span className="ph-badge" data-tone={meta.tone}>
                      {locale === 'ar' ? meta.ar : meta.en}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

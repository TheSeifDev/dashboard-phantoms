'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Folder,
  FolderOpen,
  Kanban,
  List,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  FilePenLine,
  type LucideIcon,
  UserRound,
  X,
} from 'lucide-react';
import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';
import { groupItems } from '../tasks/canonical';
import { clearTaskIdempotencyKey, taskIdempotencyKey } from '../tasks/idempotency';
import { safeExternalUrl } from '../lib/safe-url';
import type { CanonicalTaskGroup, TaskAssignmentScope, TaskPerson, TaskPriority, TaskReferenceType } from '../server/tasks-types';

/** Canonical task types live in the server service; this is a type-only import (erased at build). */
export type {
  CanonicalTaskAssignment,
  CanonicalTaskCounts,
  TaskFilter,
  TaskScope,
} from '../server/tasks-types';

import type { CanonicalTaskAssignment, CanonicalTaskCounts, TaskFilter, TaskScope } from '../server/tasks-types';

export type TaskListItem = CanonicalTaskAssignment;
type TeamFilter = 'all' | 'software' | 'hardware' | 'ai';

const STATE_META: Record<
  string,
  { ar: string; en: string; tone: 'primary' | 'success' | 'warning' | 'danger'; progress: number }
> = {
  assigned: { ar: 'مُكلَّفة', en: 'Assigned', tone: 'primary', progress: 15 },
  started: { ar: 'قيد التنفيذ', en: 'Started', tone: 'primary', progress: 45 },
  in_progress: { ar: 'قيد التنفيذ', en: 'In progress', tone: 'primary', progress: 50 },
  submitted: { ar: 'مُسلَّمة للمراجعة', en: 'Submitted', tone: 'warning', progress: 75 },
  under_review: { ar: 'تحت المراجعة', en: 'Under review', tone: 'warning', progress: 85 },
  reviewed: { ar: 'تمت المراجعة', en: 'Reviewed', tone: 'warning', progress: 90 },
  revision_requested: { ar: 'مطلوب تعديل', en: 'Revision requested', tone: 'danger', progress: 60 },
  changes_requested: { ar: 'مطلوب تعديل', en: 'Changes requested', tone: 'danger', progress: 60 },
  approved: { ar: 'معتمدة', en: 'Approved', tone: 'success', progress: 100 },
  rejected: { ar: 'مرفوضة', en: 'Rejected', tone: 'danger', progress: 0 },
  cancelled: { ar: 'ملغاة', en: 'Cancelled', tone: 'danger', progress: 0 },
  unknown: { ar: 'حالة غير معروفة', en: 'Unknown state', tone: 'warning', progress: 0 },
};

const BOARD_COLUMNS: Array<{
  key: string;
  labelAr: string;
  labelEn: string;
  tone: 'primary' | 'warning' | 'danger' | 'success';
  states: string[];
  alwaysVisible?: boolean;
}> = [
  { key: 'todo', labelAr: 'المهام المفتوحة', labelEn: 'Open tasks', tone: 'primary', states: ['assigned', 'started', 'in_progress'], alwaysVisible: true },
  {
    key: 'revision',
    labelAr: 'مطلوب تعديل',
    labelEn: 'Needs revision',
    tone: 'danger',
    states: ['revision_requested', 'changes_requested'],
  },
  {
    key: 'review',
    labelAr: 'تحت المراجعة',
    labelEn: 'Under Review',
    tone: 'warning',
    states: ['submitted', 'under_review', 'reviewed'],
    alwaysVisible: true,
  },
  { key: 'done', labelAr: 'معتمدة', labelEn: 'Approved', tone: 'success', states: ['approved'], alwaysVisible: true },
  { key: 'rejected', labelAr: 'مرفوضة', labelEn: 'Rejected', tone: 'danger', states: ['rejected'] },
  { key: 'cancelled', labelAr: 'ملغاة', labelEn: 'Cancelled', tone: 'danger', states: ['cancelled'] },
  { key: 'unknown', labelAr: 'حالة غير معروفة', labelEn: 'Unknown', tone: 'warning', states: ['unknown'] },
];

const STATE_FILTER_MATCHERS: Record<Exclude<TaskFilter, 'all' | 'overdue' | 'urgent'>, (state: string) => boolean> = {
  review: (state) => ['submitted', 'under_review', 'reviewed'].includes(state),
  approved: (state) => state === 'approved',
  progress: (state) => ['started', 'in_progress'].includes(state),
  revision: (state) => ['revision_requested', 'changes_requested'].includes(state),
  assigned: (state) => state === 'assigned',
  rejected: (state) => state === 'rejected',
  cancelled: (state) => state === 'cancelled',
  unknown: (state) => state === 'unknown',
};

const FILTER_MATCHERS: Record<TaskFilter, (item: CanonicalTaskAssignment) => boolean> = {
  all: () => true,
  overdue: (item) => item.overdue,
  urgent: (item) => item.priority === 'urgent' && !['approved', 'rejected', 'cancelled'].includes(item.state),
  review: (item) => STATE_FILTER_MATCHERS.review(item.state),
  approved: (item) => STATE_FILTER_MATCHERS.approved(item.state),
  progress: (item) => STATE_FILTER_MATCHERS.progress(item.state),
  revision: (item) => STATE_FILTER_MATCHERS.revision(item.state),
  assigned: (item) => STATE_FILTER_MATCHERS.assigned(item.state),
  rejected: (item) => STATE_FILTER_MATCHERS.rejected(item.state),
  cancelled: (item) => STATE_FILTER_MATCHERS.cancelled(item.state),
  unknown: (item) => STATE_FILTER_MATCHERS.unknown(item.state),
};

function matchesGroupFilter(group: CanonicalTaskGroup, filter: TaskFilter) {
  if (filter === 'all') return true;
  if (filter === 'overdue') return group.overdue;
  if (filter === 'urgent') return group.priority === 'urgent' && !['approved', 'rejected', 'cancelled'].includes(group.state);
  return STATE_FILTER_MATCHERS[filter](group.state);
}

function matchesGroupFields(group: CanonicalTaskGroup, query: string) {
  if (!query) return true;
  return [
    group.title,
    group.taskId,
    group.description,
    group.state,
    group.teamId,
    group.teamName,
    group.category,
    group.priority,
    group.assignmentScope,
    group.createdByName,
    group.reference?.label,
    group.reference?.value,
  ].some((value) => value?.toLowerCase().includes(query));
}

function matchesTeamFilter(group: CanonicalTaskGroup, teamFilter: TeamFilter) {
  if (teamFilter === 'all') return true;
  const haystack = `${group.teamName ?? ''} ${group.category ?? ''}`.toLowerCase();
  if (teamFilter === 'software') return /software|سوفت/.test(haystack);
  if (teamFilter === 'hardware') return /hardware|هارد/.test(haystack);
  return /\bai\b|artificial intelligence|ذكاء اصطناعي/.test(haystack);
}

function matchesGroupSearch(group: CanonicalTaskGroup, query: string) {
  if (!query) return true;
  return (
    matchesGroupFields(group, query) ||
    group.assignedMembers.some((person) => person.name.toLowerCase().includes(query)) ||
    group.collaborators.some((person) => person.name.toLowerCase().includes(query)) ||
    group.reviewers.some((person) => person.name.toLowerCase().includes(query))
  );
}

function matchesAssignmentPerson(assignment: CanonicalTaskAssignment, query: string) {
  const assignedMemberMatches =
    (assignment.memberName ?? '').toLowerCase().includes(query) ||
    (assignment.memberId !== null && String(assignment.memberId).includes(query));
  const relatedPersonMatches = [...assignment.collaborators, ...assignment.reviewers].some((person) =>
    person.name.toLowerCase().includes(query) ||
    person.id.toLowerCase().includes(query) ||
    (person.memberId !== null && String(person.memberId).includes(query)),
  );
  return assignedMemberMatches || relatedPersonMatches;
}

/** Filter groups by aggregate state in group views, or retain only matching assignment rows in List. */
export function filterTaskGroups(
  groups: CanonicalTaskGroup[],
  filter: TaskFilter,
  search: string,
  listView = false,
  teamFilter: TeamFilter = 'all',
): CanonicalTaskGroup[] {
  const query = search.trim().toLowerCase();
  return groups.flatMap((group) => {
    if (!matchesTeamFilter(group, teamFilter)) return [];
    if (!listView) {
      if (!matchesGroupSearch(group, query)) return [];
      return matchesGroupFilter(group, filter) ? [group] : [];
    }

    const stateFilteredAssignments = group.assignments.filter(FILTER_MATCHERS[filter]);
    if (stateFilteredAssignments.length === 0) return [];
    const assignments = !query || matchesGroupFields(group, query)
      ? stateFilteredAssignments
      : stateFilteredAssignments.filter((assignment) => matchesAssignmentPerson(assignment, query));
    return assignments.length > 0 ? [{ ...group, assignments }] : [];
  });
}

/** Tab counts follow the visible unit: task groups in Board/Folders and assignments in List. */
export function countTaskFilters(groups: CanonicalTaskGroup[], listView = false, teamFilter: TeamFilter = 'all'): Record<TaskFilter, number> {
  const count = (filter: TaskFilter) => listView
    ? groups.filter((group) => matchesTeamFilter(group, teamFilter)).reduce((total, group) => total + group.assignments.filter(FILTER_MATCHERS[filter]).length, 0)
    : groups.filter((group) => matchesTeamFilter(group, teamFilter) && matchesGroupFilter(group, filter)).length;

  return {
    all: count('all'),
    overdue: count('overdue'),
    urgent: count('urgent'),
    review: count('review'),
    approved: count('approved'),
    progress: count('progress'),
    revision: count('revision'),
    assigned: count('assigned'),
    rejected: count('rejected'),
    cancelled: count('cancelled'),
    unknown: count('unknown'),
  };
}

function personLabel(person: TaskPerson, fallback: string) {
  return person.name?.trim() || fallback;
}

function AvatarStack({
  people,
  maxVisible = 3,
  label,
}: {
  people: TaskPerson[];
  maxVisible?: number;
  label: string;
}) {
  if (people.length === 0) return null;
  const visible = people.slice(0, maxVisible);
  const overflow = people.length - visible.length;
  return (
    <div
      className="ph-avatar-stack"
      aria-label={label}
      title={people.map((person) => person.name).join(', ')}
      data-testid="task-avatar-stack"
    >
      {visible.map((person) => (
        <span key={person.id} className="ph-avatar-circle" title={person.name}>
          {person.avatarUrl ? (
            <img src={person.avatarUrl} alt={person.name} loading="lazy" />
          ) : (
            <UserRound size={15} aria-hidden="true" />
          )}
        </span>
      ))}
      {overflow > 0 && (
        <span className="ph-avatar-more" dir="ltr" title={people.slice(maxVisible).map((p) => p.name).join(', ')}>
          +{overflow}
        </span>
      )}
    </div>
  );
}

function TaskPeople({ group }: { group: CanonicalTaskGroup }) {
  const { t } = useLocale();
  const rows: Array<{ label: string; people: TaskPerson[] }> = [
    { label: t('مكلّف به', 'Assigned to'), people: group.assignedMembers },
    { label: t('متعاونون', 'Collaborators'), people: group.collaborators },
    { label: t('مراجعون', 'Reviewers'), people: group.reviewers },
  ].filter((row) => row.people.length > 0);
  if (!rows.length && !group.createdByName) return null;
  return (
    <div className="ph-task-people" aria-label={t('الأشخاص المرتبطون بالمهمة', 'Task people')}>
      {rows.map((row) => (
        <div key={row.label} className="ph-task-people-row">
          <span className="ph-task-people-label">{row.label}</span>
          <span className="ph-task-people-names" title={row.people.map((p) => p.name).join(', ')}>
            {row.people.slice(0, 3).map((person) => (
              <span className="ph-task-person" key={person.id}>
                {person.avatarUrl ? <img src={person.avatarUrl} alt="" loading="lazy" /> : <UserRound size={15} aria-hidden="true" />}
                {personLabel(person, t('عضو', 'Member'))}
              </span>
            ))}
            {row.people.length > 3 && <span className="ph-badge">+{row.people.length - 3}</span>}
          </span>
        </div>
      ))}
      {group.createdByName && (
        <div className="ph-task-people-row"><span className="ph-task-people-label">{t('أنشأها', 'Created by')}</span><span>{group.createdByName}</span></div>
      )}
    </div>
  );
}

function TaskKpiCard({
  label,
  value,
  tone,
  icon: Icon,
  testId,
  onClick,
  detail,
}: {
  label: string;
  value: number;
  tone: 'blue' | 'violet' | 'amber' | 'red';
  icon: LucideIcon;
  testId: string;
  onClick: () => void;
  detail: string;
}) {
  const { t } = useLocale();
  return (
    <button type="button" className="ph-task-kpi-card" data-tone={tone} data-testid={testId} onClick={onClick}>
      <span className="ph-task-kpi-head">
        <span className="ph-task-kpi-icon" aria-hidden="true"><Icon size={17} /></span>
        <span className="ph-task-kpi-label">{label}</span>
      </span>
      <span className="ph-task-kpi-value-row">
        <strong className="ph-task-kpi-value">{value}</strong>
        <span className="ph-task-kpi-delta"><span aria-hidden="true">↗</span>{t('ثابت', 'Steady')}</span>
      </span>
      <span className="ph-task-kpi-line" aria-hidden="true"><span /></span>
      <span className="ph-task-kpi-detail">{detail}</span>
    </button>
  );
}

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
  const [teamFilter, setTeamFilter] = useState<TeamFilter>('all');
  const [teamFilterOpen, setTeamFilterOpen] = useState(false);
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const [targets, setTargets] = useState<{
    members: Array<{ id: number; name: string }>;
    teams: Array<{ id: string; name: string }>;
    reviewers: Array<{ id: string; name: string; role: string }>;
  }>({ members: [], teams: [], reviewers: [] });
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [points, setPoints] = useState('10');
  const [deadline, setDeadline] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<number[]>([]);
  const [priority, setPriority] = useState<TaskPriority>('normal');
  const [category, setCategory] = useState('general');
  const [assignmentScope, setAssignmentScope] = useState<TaskAssignmentScope>('members');
  const [bonus, setBonus] = useState('0');
  const [minus, setMinus] = useState('0');
  const [selectedCollaborators, setSelectedCollaborators] = useState<number[]>([]);
  const [selectedReviewers, setSelectedReviewers] = useState<string[]>([]);
  const [referenceType, setReferenceType] = useState<TaskReferenceType | ''>('');
  const [referenceValue, setReferenceValue] = useState('');
  const [referenceLabel, setReferenceLabel] = useState('');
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
    const targetTeamId = kind === 'team' ? teamId : selectedTeamId;
    if (targetTeamId) qs.set('team', targetTeamId);
    const controller = new AbortController();
    setTargets({ members: [], teams: [], reviewers: [] });
    setError(null);
    fetch(`/api/work/task-targets?${qs}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error('Could not load task targets');
        return res.json();
      })
      .then((data) => {
        if (data && typeof data === 'object') {
          const readRows = (value: unknown) => Array.isArray(value)
            ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
            : [];
          const members = readRows(data.members).flatMap((row) => {
              const id = Number(row.id ?? row.member_id);
              const name = row.name ?? row.full_name;
              return Number.isSafeInteger(id) && typeof name === 'string' ? [{ id, name }] : [];
            });
          setTargets({
            members,
            teams: readRows(data.teams).flatMap((row) => {
              const id = row.id ?? row.team_id;
              return typeof id === 'string' && typeof row.name === 'string' ? [{ id, name: row.name }] : [];
            }),
            reviewers: readRows(data.reviewers).flatMap((row) =>
              typeof row.id === 'string' && typeof row.name === 'string'
                ? [{ id: row.id, name: row.name, role: typeof row.role === 'string' ? row.role : 'reviewer' }]
              : [],
            ),
          });
          setSelectedMembers((previous) => previous.filter((id) => members.some((member) => member.id === id)));
          setSelectedCollaborators((previous) => previous.filter((id) => members.some((member) => member.id === id)));
        }
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        setError(locale === 'ar' ? 'تعذر تحميل الأعضاء والمراجعين لهذا النطاق.' : 'Could not load members and reviewers for this scope.');
      });
    return () => controller.abort();
  }, [showCreate, canCreate, kind, teamId, selectedTeamId, locale]);

  const allGroups = useMemo(() => groupItems(items), [items]);
  const filterCounts = useMemo(
    () => countTaskFilters(allGroups, viewMode === 'list', teamFilter),
    [allGroups, viewMode, teamFilter],
  );
  const filteredGroups = useMemo(
    () => filterTaskGroups(allGroups, filter, query, false, teamFilter),
    [allGroups, query, filter, teamFilter],
  );
  const filteredListGroups = useMemo(
    () => filterTaskGroups(allGroups, filter, query, true, teamFilter),
    [allGroups, query, filter, teamFilter],
  );
  const filteredAssignments = useMemo(
    () => filteredListGroups.flatMap((group) => group.assignments),
    [filteredListGroups],
  );
  const hasViewResults = viewMode === 'list' ? filteredListGroups.length > 0 : filteredGroups.length > 0;

  const hasActiveFilters = filter !== 'all' || query.trim() !== '' || teamFilter !== 'all';
  const clearFilters = () => {
    setFilter('all');
    setQuery('');
    setTeamFilter('all');
    setTeamFilterOpen(false);
  };

  const folders = filteredGroups;

  const taskHref = (item: CanonicalTaskAssignment) => `${basePath}/tasks/${encodeURIComponent(item.assignmentId)}`;
  const groupHref = (group: CanonicalTaskGroup) => {
    const assignment = group.assignments.find((item) => item.actionable) ?? group.assignments[0];
    return assignment ? taskHref(assignment) : `${basePath}/tasks`;
  };
  const selectable = (item: CanonicalTaskAssignment) =>
    canCreate &&
    item.actionable &&
    (item.state === 'submitted' || item.state === 'under_review') &&
    Boolean(item.latestSubmissionId) &&
    item.version !== null;

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const titleValue = title.trim();
    const descriptionValue = description.trim();
    const categoryValue = category.trim() || 'general';
    const pointsValue = Number(points);
    const bonusValue = Number(bonus);
    const minusValue = Number(minus);
    const refValue = referenceValue.trim();
    const refUrl = safeExternalUrl(refValue);
    if (!titleValue || titleValue.length > 200 || descriptionValue.length > 10000 ||
      !Number.isInteger(pointsValue) || pointsValue < 0 || pointsValue > 50 ||
      !Number.isInteger(bonusValue) || bonusValue < 0 || bonusValue > 50 ||
      !Number.isInteger(minusValue) || minusValue < 0 || minusValue > 50 ||
      !categoryValue || categoryValue.length > 80 || referenceLabel.trim().length > 120 ||
      refValue.length > (['document', 'file', 'text'].includes(referenceType) ? 1000 : 2048) ||
      (referenceType && refValue && ['url', 'github', 'figma'].includes(referenceType) && !refUrl) ||
      (referenceType === 'file' && refValue && !refUrl) ||
      selectedMembers.length === 0 || (assignmentScope === 'team' && !selectedTeamId)) {
      setError(
        t('تحقق من العنوان (حتى 200 حرفًا)، والوصف، والنقاط (0–50)، والمكافأة/الخصم (0–50)، والمرجع، والأعضاء والفريق.', 'Check the title (up to 200 characters), description, points (0–50), bonus/minus (0–50), reference, assignees, and team.'),
      );
      return;
    }
    setCreating(true);
    try {
      let deadlineIso: string | null = null;
      if (deadline) {
        deadlineIso = cairoInputToInstant(deadline);
      }
      const reference = !referenceType || !refValue ? null : {
        kind: referenceType,
        label: referenceLabel.trim() || null,
        ...(['url', 'github', 'figma'].includes(referenceType) ||
          (['document', 'file'].includes(referenceType) && refUrl)
          ? { url: refUrl ?? refValue }
          : { text: refValue }),
      };
      const requestBody = {
        workspace: { kind, ...(teamId ? { teamId } : {}) },
        payload: {
          action: 'create',
          title: titleValue,
          description: descriptionValue,
          points: pointsValue,
          deadline: deadlineIso,
          memberIds: selectedMembers,
          priority,
          category: categoryValue,
          scope: assignmentScope,
          bonus: bonusValue,
          minus: minusValue,
          collaboratorIds: selectedCollaborators,
          reviewerIds: selectedReviewers,
          reference,
          ...(assignmentScope !== 'global' && selectedTeamId ? { teamId: selectedTeamId } : {}),
        },
      };
      const intent = `task-create:${kind}:${teamId ?? 'workspace'}`;
      const res = await fetch('/api/work/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': taskIdempotencyKey(intent, requestBody),
        },
        body: JSON.stringify(requestBody),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error || t('تعذر إنشاء المهمة.', 'Could not create task.'));
        return;
      }
      clearTaskIdempotencyKey(intent, requestBody);
      setTitle('');
      setDescription('');
      setDeadline('');
      setSelectedMembers([]);
      setSelectedCollaborators([]);
      setSelectedReviewers([]);
      setReferenceType('');
      setReferenceValue('');
      setReferenceLabel('');
      setShowCreate(false);
      router.refresh();
    } catch {
      setError(t('تعذر الاتصال بالخادم. لم يُؤكّد إنشاء المهمة؛ أعد المحاولة دون تغيير النموذج.', 'Network error. Task creation was not confirmed; retry without changing the form.'));
    } finally {
      setCreating(false);
    }
  }

  async function handleBulkAction(decision: 'approved' | 'revision_requested') {
    if (!canCreate || selectedIds.length === 0) return;
    setBulkBusy(true);
    setBulkMsg(null);
    let okCount = 0;
    let failedCount = 0;
    const completed = new Set<string>();
    const selectedAssignments = items.filter((item) =>
      selectedIds.includes(item.assignmentId) &&
      item.actionable &&
      (item.state === 'submitted' || item.state === 'under_review') &&
      Boolean(item.latestSubmissionId) && item.version !== null,
    );
    try {
      for (const assignment of selectedAssignments) {
        const requestBody = {
          workspace: { kind, ...(teamId ? { teamId } : {}) },
          payload: {
            action: 'review',
            decision,
            assignmentId: assignment.assignmentId,
            submissionId: assignment.latestSubmissionId,
            expectedVersion: assignment.version,
            feedback: decision === 'approved'
              ? 'Approved via workspace batch review.'
              : 'Revision requested via workspace batch review.',
          },
        };
        const intent = `task-review:${assignment.assignmentId}:${decision}`;
        try {
          const res = await fetch('/api/work/tasks', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': taskIdempotencyKey(intent, requestBody),
            },
            body: JSON.stringify(requestBody),
          });
          if (res.ok) {
            okCount += 1;
            completed.add(assignment.assignmentId);
            clearTaskIdempotencyKey(intent, requestBody);
          } else failedCount += 1;
        } catch {
          // Retain this request's key and selection so an uncertain outcome can be retried safely.
          failedCount += 1;
        }
      }
      setBulkMsg(
        {
          tone: failedCount === 0 ? 'success' : 'warning',
          text: t(
            `تم تحديث ${okCount} من ${selectedAssignments.length} تكليفات قابلة للمراجعة؛ بقي ${failedCount} لإعادة المحاولة.`,
            `Updated ${okCount} of ${selectedAssignments.length} reviewable assignments; ${failedCount} remain selected for retry.`,
          ),
        },
      );
      setSelectedIds((current) => current.filter((id) => !completed.has(id)));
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
        <TaskKpiCard label={viewMode === 'list' ? t('إجمالي التكليفات', 'Total Assignments') : t('إجمالي المهام', 'Total Tasks')} value={filterCounts.all} tone="violet" icon={ClipboardList} testId="tasks-kpi-total" onClick={() => setFilter('all')} detail={t('كل التكليفات في النطاق الحالي', 'All assignments in the current scope')} />
        <TaskKpiCard label={t('متأخرة', 'Overdue')} value={filterCounts.overdue} tone="red" icon={CalendarClock} testId="tasks-kpi-overdue" onClick={() => setFilter('overdue')} detail={t('تحتاج متابعة قبل الاعتماد', 'Need follow-up before approval')} />
        <TaskKpiCard label={t('بانتظار المراجعة', 'Pending Review')} value={filterCounts.review} tone="amber" icon={Clock3} testId="tasks-kpi-review" onClick={() => setFilter('review')} detail={t('تسليمات تنتظر قرارًا', 'Submissions awaiting a decision')} />
        <TaskKpiCard label={t('مطلوب تعديل', 'Needs Revision')} value={filterCounts.revision} tone="red" icon={FilePenLine} testId="tasks-kpi-revision" onClick={() => setFilter('revision')} detail={t('تحتاج تحديثًا من العضو', 'Need an update from the member')} />
        <TaskKpiCard label={t('معتمدة', 'Approved')} value={filterCounts.approved} tone="blue" icon={CheckCircle2} testId="tasks-kpi-approved" onClick={() => setFilter('approved')} detail={t('تم اعتمادها بنجاح', 'Approved successfully')} />
      </section>

      <section className="ph-card" style={{ gap: 12 }}>
        <div className="ph-dir-toolbar">
          <div className="ph-task-search-tools">
            <label className="ph-dir-search-box" aria-label={t('بحث عن مهمة أو عضو', 'Search tasks')}>
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('ابحث بعنوان المهمة أو اسم العضو…', 'Search by task title or assignee…')}
              />
            </label>
            <div className="ph-task-filter-wrap">
              <button
                type="button"
                className="ph-btn-secondary ph-task-filter-trigger"
                aria-label={t('فلترة الفرق', 'Filter teams')}
                aria-expanded={teamFilterOpen}
                onClick={() => setTeamFilterOpen((open) => !open)}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                <span>{t('الفرق', 'Teams')}</span>
              </button>
              {teamFilterOpen && (
                <div className="ph-task-filter-menu" role="menu" aria-label={t('فلترة الفرق', 'Team filters')}>
                  {([
                    ['all', t('كل الفرق', 'All teams')],
                    ['software', 'Software'],
                    ['hardware', 'Hardware'],
                    ['ai', 'AI'],
                  ] as Array<[TeamFilter, string]>).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="menuitemradio"
                      aria-checked={teamFilter === key}
                      className="ph-task-filter-option"
                      data-active={teamFilter === key ? 'true' : 'false'}
                      onClick={() => { setTeamFilter(key); setTeamFilterOpen(false); }}
                    >
                      <span>{label}</span>
                      <span className="ph-tab-count" dir="ltr">{countTaskFilters(allGroups, viewMode === 'list', key).all}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="ph-tabs" role="tablist" aria-label={t('تصفية المهام', 'Filter tasks')}>
            {(
              [
                ['all', t('الكل', 'All')],
                ['overdue', t('متأخرة', 'Overdue')],
                ['assigned', t('مُكلَّفة', 'Assigned')],
                ['revision', t('مطلوب تعديل', 'Needs Revision')],
                ['review', t('تحت المراجعة', 'Under review')],
                ['approved', t('معتمدة', 'Approved')],
                ['rejected', t('مرفوضة', 'Rejected')],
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
                `${filteredAssignments.length} تكليف متأخر عن الموعد النهائي (بتوقيت القاهرة) ولم يتم اعتماده بعد.`,
                `${filteredAssignments.length} assignment(s) past their Cairo deadline and not yet approved.`,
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
                onClick={() => handleBulkAction('approved')}
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                {t('اعتماد المحدد', 'Bulk Approve')}
              </button>
              <button
                type="button"
                className="ph-btn-secondary"
                style={{ padding: '7px 12px', fontSize: 12.5 }}
                disabled={bulkBusy}
                onClick={() => handleBulkAction('revision_requested')}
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
        {bulkMsg && <div className="ph-alert" data-tone={bulkMsg.tone} role="status">{bulkMsg.text}</div>}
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
                maxLength={200}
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
                max={50}
                step={1}
              />
            </label>
            <label className="ph-label">
              <span>{t('الأولوية', 'Priority')}</span>
              <select className="ph-select" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
                <option value="low">{t('منخفضة', 'Low')}</option>
                <option value="normal">{t('عادية', 'Normal')}</option>
                <option value="high">{t('عالية', 'High')}</option>
                <option value="urgent">{t('عاجلة', 'Urgent')}</option>
              </select>
            </label>
            <label className="ph-label">
              <span>{t('التصنيف', 'Category')}</span>
              <input className="ph-input" value={category} maxLength={80} onChange={(e) => setCategory(e.target.value)} required />
            </label>
            <label className="ph-label">
              <span>{t('المكافأة', 'Bonus')}</span>
              <input type="number" className="ph-input" min={0} max={50} value={bonus} onChange={(e) => setBonus(e.target.value)} />
            </label>
            <label className="ph-label">
              <span>{t('الخصم عند الرفض', 'Minus on rejection')}</span>
              <input type="number" className="ph-input" min={0} max={50} value={minus} onChange={(e) => setMinus(e.target.value)} />
            </label>
            <label className="ph-label">
              <span>{t('نطاق المهمة', 'Assignment scope')}</span>
              <select className="ph-select" value={assignmentScope} onChange={(e) => setAssignmentScope(e.target.value as TaskAssignmentScope)}>
                <option value="members">{t('أعضاء محددون', 'Specific members')}</option>
                <option value="team">{t('الفريق', 'Team')}</option>
                {kind === 'admin' && <option value="global">{t('عام / عالمي', 'Global')}</option>}
              </select>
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
            {kind === 'admin' && targets.teams.length > 0 && (
              <label className="ph-label">
                <span>{t('الفريق (اختياري)', 'Team (optional)')}</span>
                <select
                  className="ph-select"
                  value={selectedTeamId}
                  onChange={(e) => setSelectedTeamId(e.target.value)}
                >
                  <option value="">{t('عام / بدون فريق محدد', 'General / no specific team')}</option>
                  {targets.teams.map((tm) => (
                    <option key={tm.id} value={tm.id}>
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
              maxLength={10000}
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
                const checked = selectedMembers.includes(m.id);
                return (
                  <label
                    key={m.id}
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
                            ? [...prev, m.id]
                            : prev.filter((id) => id !== m.id),
                        )
                      }
                    />
                    <span>{m.name}</span>
                  </label>
                );
              })
            )}
          </fieldset>

          <div className="ph-grid-2">
            <label className="ph-label">
              <span>{t('نوع المرجع (اختياري)', 'Reference type (optional)')}</span>
              <select className="ph-select" value={referenceType} onChange={(e) => setReferenceType(e.target.value as TaskReferenceType | '')}>
                <option value="">{t('بدون مرجع', 'No reference')}</option>
                <option value="url">URL</option>
                <option value="document">{t('مستند', 'Document')}</option>
                <option value="file">{t('رابط ملف / صورة خارجي (لا يوجد رفع)', 'External file/image link (no upload)')}</option>
                <option value="text">{t('ملاحظة نصية', 'Text note')}</option>
                <option value="github">GitHub</option>
                <option value="figma">Figma</option>
              </select>
            </label>
            <label className="ph-label">
              <span>{referenceType === 'text' ? t('الملاحظة المرجعية', 'Reference note') : t('الرابط أو النص المرجعي', 'Reference URL or text')}</span>
              <input className="ph-input" value={referenceValue} onChange={(e) => setReferenceValue(e.target.value)} maxLength={['document', 'file', 'text'].includes(referenceType) ? 1000 : 2048} disabled={!referenceType} />
            </label>
            <label className="ph-label">
              <span>{t('اسم المرجع (اختياري)', 'Reference label (optional)')}</span>
              <input className="ph-input" value={referenceLabel} onChange={(e) => setReferenceLabel(e.target.value)} maxLength={120} disabled={!referenceType} />
            </label>
          </div>

          <fieldset className="ph-task-picker-fieldset">
            <legend>{t('المتعاونون', 'Collaborators')} ({selectedCollaborators.length})</legend>
            {targets.members.map((member) => {
              const checked = selectedCollaborators.includes(member.id);
              return <label key={member.id}><input type="checkbox" checked={checked} onChange={(e) => setSelectedCollaborators((prev) => e.target.checked ? [...prev, member.id] : prev.filter((id) => id !== member.id))} />{member.name}</label>;
            })}
          </fieldset>

          <fieldset className="ph-task-picker-fieldset">
            <legend>{t('المراجعون المصرح بهم', 'Authorized reviewers')} ({selectedReviewers.length})</legend>
            {targets.reviewers.length === 0 ? <span>{t('لا يوجد مراجعون متاحون في هذا النطاق.', 'No eligible reviewers in this scope.')}</span> : targets.reviewers.map((reviewer) => {
              const checked = selectedReviewers.includes(reviewer.id);
              return <label key={reviewer.id}><input type="checkbox" checked={checked} onChange={(e) => setSelectedReviewers((prev) => e.target.checked ? [...prev, reviewer.id] : prev.filter((id) => id !== reviewer.id))} />{reviewer.name} <small>{reviewer.role}</small></label>;
            })}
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

      {!emptyWorkspace && !hasViewResults && (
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

      {viewMode === 'cards' && filteredGroups.length > 0 && (
        <section className="ph-task-overview-grid" aria-label={t('المهام', 'Tasks')}>
          {filteredGroups.map((group) => {
            const pending = group.assignments.filter((item) => ['submitted', 'under_review', 'reviewed'].includes(item.state)).length;
            const content = <>
              <div className="ph-task-overview-top">
                <span className="ph-badge" data-tone={group.source === 'legacy' ? 'info' : 'primary'}>{group.teamName ?? t('مهمة عامة', 'General task')}</span>
                {group.source === 'legacy' && <span className="ph-badge" data-tone="info" data-testid="task-legacy-badge">{t('سجل سابق', 'Legacy')}</span>}
                {group.overdue && <span className="ph-badge" data-tone="danger" data-testid="task-overdue-badge"><AlertTriangle size={13} aria-hidden="true" />{t('متأخرة', 'Overdue')}</span>}
              </div>
              <h2>{group.title}</h2>
              {group.description && <p className="ph-task-description">{group.description}</p>}
              <p className="ph-task-overview-meta"><CalendarClock size={15} aria-hidden="true" />{group.deadline ? formatCairoDateTime(group.deadline, locale) : t('بدون موعد نهائي', 'No deadline')} · +{group.points} pts</p>
              <div className="ph-card-progress"><div className="ph-card-progress-head"><span>{t('التقدم', 'Progress')}</span><strong dir="ltr">{group.progress}%</strong></div><div className="ph-progress-track" aria-hidden="true"><div className="ph-progress-fill" style={{ width: `${group.progress}%` }} /></div></div>
              <div className="ph-task-overview-people">
                <AvatarStack people={group.assignedMembers} maxVisible={3} label={t('الأعضاء المكلفون', 'Assigned members')} />
                <span>{group.assignedMembers.length} {t('مكلّف', 'assigned')} · {pending} {t('بانتظار المراجعة', 'to review')}</span>
                {group.collaborators.length > 0 && <span className="ph-badge" title={group.collaborators.map((person) => person.name).join(', ')}>{t(`${group.collaborators.length} متعاون`, `${group.collaborators.length} collab`)}</span>}
                {group.reviewers.length > 0 && <span className="ph-badge" title={group.reviewers.map((person) => person.name).join(', ')}>{t(`${group.reviewers.length} مراجع`, `${group.reviewers.length} rev`)}</span>}
              </div>
              {(group.actionable || kind !== 'member') && <div className="ph-task-overview-actions"><span className="ph-btn-primary">{group.actionable ? t('عرض المهمة والتسليمات', 'Open task & submissions') : t('عرض السجل', 'Open record')}</span></div>}
            </>;
            const cardProps = { className: 'ph-task-overview-card', 'data-testid': 'task-card', 'data-source': group.source, 'data-readonly': group.actionable ? undefined : 'true' };
            return group.actionable || kind !== 'member'
              ? <Link key={group.id} href={groupHref(group)} {...cardProps}>{content}</Link>
              : <article key={group.id} {...cardProps}>{content}</article>;
          })}
        </section>
      )}

      {viewMode === 'board' && filteredGroups.length > 0 && (
        <section className="ph-kanban-grid">
          {BOARD_COLUMNS.filter((col) => {
            const hasCards = filteredGroups.some((group) => col.states.includes(group.state));
            return Boolean(col.alwaysVisible) || hasCards || filter === col.key;
          }).map((col) => {
            const colGroups = filteredGroups.filter((group) => col.states.includes(group.state));
            const overdueCount = colGroups.filter((group) => group.overdue && col.key !== 'done' && col.key !== 'rejected').length;
            return (
              <div key={col.key} className="ph-kanban-col" data-col={col.key}>
                <div className="ph-kanban-col-head">
                  <span className="ph-kanban-col-title">
                    <span className="ph-kanban-dot" data-tone={col.tone} aria-hidden="true" />
                    <strong>{locale === 'ar' ? col.labelAr : col.labelEn}</strong>
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {overdueCount > 0 && (
                      <span className="ph-badge" data-tone="danger" data-testid={`kanban-overdue-${col.key}`}>
                        <AlertTriangle size={11} aria-hidden="true" /> {overdueCount}
                      </span>
                    )}
                    <span className="ph-kanban-count" dir="ltr">{colGroups.length}</span>
                  </span>
                </div>
                <div className="ph-kanban-cards">
                  {colGroups.length === 0 ? (
                    <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)', padding: '10px 4px' }}>
                      {t('لا توجد مهام هنا', 'No tasks in this column')}
                    </p>
                  ) : (
                    colGroups.map((group) => {
                      const meta = STATE_META[group.state] ?? STATE_META.assigned;
                      const body = (
                        <>
                          <div className="ph-kanban-card-top">
                            <span className="ph-kanban-card-pills">
                              {group.category && <span className="ph-badge">{group.category}</span>}
                              {group.priority !== 'normal' && (
                                <span className="ph-badge" data-tone={group.priority === 'urgent' ? 'danger' : 'warning'}>
                                  {group.priority}
                                </span>
                              )}
                              {group.overdue && <span className="ph-badge" data-tone="danger" data-testid="task-overdue-badge"><AlertTriangle size={11} aria-hidden="true" /> {t('متأخرة', 'Overdue')}</span>}
                              {group.source === 'legacy' && <span className="ph-badge" data-tone="info" data-testid="task-legacy-badge">{t('سجل سابق', 'Legacy')}</span>}
                              {group.state === 'changes_requested' && <span className="ph-badge" data-tone="danger">{locale === 'ar' ? meta.ar : meta.en}</span>}
                              {group.state === 'submitted' && <span className="ph-badge" data-tone="warning">{locale === 'ar' ? meta.ar : meta.en}</span>}
                            </span>
                            <span className="ph-badge" data-tone="primary" dir="ltr">+{group.points} pts</span>
                          </div>
                          <h3 className="ph-kanban-card-title">{group.title}</h3>
                          {group.description && <p className="ph-task-description">{group.description}</p>}
                          <div className="ph-card-progress">
                            <div className="ph-card-progress-head">
                              <span>{t('التقدم', 'Progress')}</span>
                              <strong dir="ltr">{group.progress}%</strong>
                            </div>
                            <div className="ph-progress-track" aria-hidden="true">
                              <div className="ph-progress-fill" style={{ width: `${group.progress}%` }} />
                            </div>
                          </div>
                          <div className="ph-card-people-bar">
                            <AvatarStack
                              people={group.assignedMembers}
                              maxVisible={3}
                              label={t('الأعضاء المكلفون', 'Assigned members')}
                            />
                            <span className="ph-card-role-summary">
                              {group.assignedMembers.length > 0 && (
                                <span>
                                  {group.assignedMembers.slice(0, 2).map((p) => p.name.split(' ')[0]).join(', ')}
                                  {group.assignedMembers.length > 2 ? ` +${group.assignedMembers.length - 2}` : ''}
                                </span>
                              )}
                              {group.collaborators.length > 0 && (
                                <span className="ph-badge" title={group.collaborators.map((p) => p.name).join(', ')}>
                                  {t(`${group.collaborators.length} متعاون`, `${group.collaborators.length} collab`)}
                                </span>
                              )}
                              {group.reviewers.length > 0 && (
                                <span className="ph-badge" title={group.reviewers.map((p) => p.name).join(', ')}>
                                  {t(`${group.reviewers.length} مراجع`, `${group.reviewers.length} rev`)}
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="ph-kanban-card-foot">
                            <span>
                              {group.teamName ?? t('عام', 'Global')}
                              {group.createdByName ? ` · ${t('بواسطة', 'by')} ${group.createdByName.split(' ')[0]}` : ''}
                            </span>
                            {group.deadline && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><CalendarClock size={12} aria-hidden="true" />{formatCairoDateTime(group.deadline, locale)}</span>}
                          </div>
                        </>
                      );
                      return (
                        <Link
                          key={`${group.source}:${group.taskId}`}
                          href={groupHref(group)}
                          className="ph-kanban-card"
                          data-testid="task-card"
                          data-source={group.source}
                          data-readonly={group.actionable ? undefined : 'true'}
                        >
                          {body}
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

      {viewMode === 'folders' && filteredGroups.length > 0 && (
        <section className="ph-dir-grid">
          {folders.map((folder) => {
            const pct = folder.progress;
            const folderId = `${folder.source}:${folder.taskId}`;
            const approvedCount = folder.assignments.filter((assignment) => assignment.state === 'approved').length;
            const isOpen = openFolderId === folderId;
            return (
              <article key={folderId} className="ph-folder-card">
                <button
                  type="button"
                  className="ph-folder-head"
                  onClick={() => setOpenFolderId(isOpen ? null : folderId)}
                  aria-expanded={isOpen}
                >
                  <div className="ph-folder-icon">
                    {isOpen ? <FolderOpen size={22} /> : <Folder size={22} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0, textAlign: 'start' }}>
                    <h3 className="ph-member-name">{folder.title}</h3>
                    <p className="ph-member-sub">
                      {approvedCount}/{folder.assignments.length} {t('معتمد', 'approved')} • +{folder.points} pts
                    </p>
                  </div>
                  <span className="ph-badge" data-tone={pct === 100 ? 'success' : 'primary'}>
                    {pct}%
                  </span>
                </button>

                <div className="ph-progress-track" aria-hidden="true">
                  <div className="ph-progress-fill" style={{ width: `${pct}%` }} />
                </div>
                <TaskPeople group={folder} />

                {isOpen && (
                  <ul className="ph-list" style={{ marginTop: 4 }}>
                    {folder.assignments.map((a) => {
                      const meta = STATE_META[a.state] ?? STATE_META.assigned;
                      const name = a.memberName ?? `#${a.assignmentId.slice(0, 6)}`;
                      return (
                        <li key={a.key} className="ph-list-row" style={{ padding: '9px 11px' }}>
                          <Link
                            href={taskHref(a)}
                            style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)', textDecoration: 'none' }}
                          >
                            {name}
                          </Link>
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

      {viewMode === 'list' && filteredListGroups.length > 0 && (
        <section className="ph-card">
          <ul className="ph-list">
            {filteredListGroups.map((group) => {
              const meta = STATE_META[group.state] ?? STATE_META.assigned;
              const taskLink = groupHref(group);
              return (
                <li key={`${group.source}:${group.taskId}`} className="ph-list-row ph-task-list-group" data-testid="task-row">
                  <div className="ph-task-list-main">
                    <div className="ph-task-list-titleline">
                      <Link href={taskLink} className="ph-task-list-title">{group.title}</Link>
                      {group.source === 'legacy' && <span className="ph-badge" data-tone="info">{t('سجل سابق', 'Legacy')}</span>}
                      {group.overdue && <span className="ph-badge" data-tone="danger"><AlertTriangle size={11} aria-hidden="true" />{t('متأخرة', 'Overdue')}</span>}
                      <span className="ph-badge" data-tone={meta.tone}>{locale === 'ar' ? meta.ar : meta.en}</span>
                      <span className="ph-badge">+{group.points} pts</span>
                    </div>
                    <span className="ph-task-list-meta">
                      {group.teamName ?? t('عام / عالمي', 'Global')} · {group.deadline ? formatCairoDateTime(group.deadline, locale) : t('بدون موعد نهائي', 'No deadline')}
                      {group.category ? ` · ${group.category}` : ''}
                    </span>
                    <TaskPeople group={group} />
                    <ul className="ph-task-assignment-rows" aria-label={t('حالة كل تكليف', 'Assignment statuses')}>
                      {group.assignments.map((assignment) => {
                        const assignmentMeta = STATE_META[assignment.state] ?? STATE_META.assigned;
                        const checked = selectedIds.includes(assignment.assignmentId);
                        const name = assignment.memberName ?? t('مكلّف', 'Assigned');
                        return (
                          <li key={assignment.key}>
                            {selectable(assignment) && <input type="checkbox" checked={checked} aria-label={`${group.title}: ${name}`} onChange={(e) => setSelectedIds((prev) => e.target.checked ? [...prev, assignment.assignmentId] : prev.filter((id) => id !== assignment.assignmentId))} />}
                            <Link href={taskHref(assignment)}>{name}</Link>
                            <span className="ph-badge" data-tone={assignmentMeta.tone}>{locale === 'ar' ? assignmentMeta.ar : assignmentMeta.en}</span>
                            {assignment.scoreImpact !== 0 && <span className="ph-badge" data-tone={assignment.scoreImpact > 0 ? 'success' : 'danger'}>{assignment.scoreImpact > 0 ? '+' : ''}{assignment.scoreImpact} pts</span>}
                          </li>
                        );
                      })}
                    </ul>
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

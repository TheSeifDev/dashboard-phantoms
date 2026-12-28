'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Folder,
  FolderOpen,
  Kanban,
  LayoutGrid,
  Link2,
  List,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { cairoInputToInstant } from '../../../../packages/domain/src/cairo-input.ts';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';
import { groupItems } from '../tasks/canonical';
import { clearTaskIdempotencyKey, taskIdempotencyKey } from '../tasks/idempotency';
import { safeExternalUrl } from '../lib/safe-url';
import type {
  CanonicalTaskAssignment,
  CanonicalTaskCounts,
  CanonicalTaskGroup,
  TaskAssignmentScope,
  TaskFilter,
  TaskPerson,
  TaskPriority,
  TaskReferenceType,
  TaskScope,
} from '../server/tasks-types';

export type {
  CanonicalTaskAssignment,
  CanonicalTaskCounts,
  TaskFilter,
  TaskScope,
} from '../server/tasks-types';

export type TaskListItem = CanonicalTaskAssignment;

export type MemberTaskSummary = {
  total: number;
  notStarted: number;
  inProgress: number;
  submitted: number;
  underReview: number;
  approved: number;
  changesRequested: number;
  rejected: number;
  overdue: number;
};

type ViewMode = 'cards' | 'list' | 'folders' | 'board';

const STATE_META: Record<
  string,
  { ar: string; en: string; tone: 'primary' | 'success' | 'warning' | 'danger' | 'neutral'; progress: number }
> = {
  assigned: { ar: 'لم يبدأ', en: 'Not Started', tone: 'neutral', progress: 10 },
  started: { ar: 'قيد التنفيذ', en: 'In Progress', tone: 'primary', progress: 45 },
  in_progress: { ar: 'قيد التنفيذ', en: 'In Progress', tone: 'primary', progress: 50 },
  submitted: { ar: 'تم التسليم', en: 'Submitted', tone: 'warning', progress: 75 },
  under_review: { ar: 'تحت المراجعة', en: 'Under Review', tone: 'warning', progress: 85 },
  reviewed: { ar: 'تحت المراجعة', en: 'Under Review', tone: 'warning', progress: 85 },
  revision_requested: { ar: 'مطلوب تعديل', en: 'Changes Requested', tone: 'danger', progress: 60 },
  changes_requested: { ar: 'مطلوب تعديل', en: 'Changes Requested', tone: 'danger', progress: 60 },
  approved: { ar: 'معتمدة', en: 'Approved', tone: 'success', progress: 100 },
  rejected: { ar: 'مرفوضة', en: 'Rejected', tone: 'danger', progress: 0 },
  cancelled: { ar: 'ملغاة', en: 'Cancelled', tone: 'neutral', progress: 0 },
  unknown: { ar: 'غير معروفة', en: 'Unknown', tone: 'warning', progress: 0 },
};

const PRIORITY_META: Record<TaskPriority, { ar: string; en: string; tone: 'neutral' | 'primary' | 'warning' | 'danger' }> = {
  low: { ar: 'منخفضة', en: 'Low', tone: 'neutral' },
  normal: { ar: 'عادية', en: 'Normal', tone: 'primary' },
  high: { ar: 'عالية', en: 'High', tone: 'warning' },
  urgent: { ar: 'عاجلة', en: 'Urgent', tone: 'danger' },
};

const BOARD_COLUMNS: Array<{
  key: string;
  labelAr: string;
  labelEn: string;
  tone: 'primary' | 'warning' | 'danger' | 'success';
  states: string[];
}> = [
  { key: 'todo', labelAr: 'لم تبدأ', labelEn: 'Not Started', tone: 'primary', states: ['assigned'] },
  {
    key: 'progress',
    labelAr: 'قيد التنفيذ / تعديل',
    labelEn: 'In Progress & Changes',
    tone: 'primary',
    states: ['started', 'in_progress', 'revision_requested', 'changes_requested'],
  },
  {
    key: 'review',
    labelAr: 'مسلّمة / مراجعة',
    labelEn: 'Submitted & Review',
    tone: 'warning',
    states: ['submitted', 'under_review', 'reviewed'],
  },
  { key: 'done', labelAr: 'معتمدة', labelEn: 'Approved', tone: 'success', states: ['approved'] },
  { key: 'rejected', labelAr: 'مرفوضة', labelEn: 'Rejected', tone: 'danger', states: ['rejected'] },
  { key: 'cancelled', labelAr: 'ملغاة', labelEn: 'Cancelled', tone: 'danger', states: ['cancelled'] },
  { key: 'unknown', labelAr: 'غير معروفة', labelEn: 'Unknown', tone: 'warning', states: ['unknown'] },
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
  const relatedPersonMatches = [...assignment.collaborators, ...assignment.reviewers].some(
    (person) =>
      person.name.toLowerCase().includes(query) ||
      person.id.toLowerCase().includes(query) ||
      (person.memberId !== null && String(person.memberId).includes(query)),
  );
  return assignedMemberMatches || relatedPersonMatches;
}

/**
 * Filter task groups cleanly.
 * - Preserves aggregate-state filtering for group views and individual-row filtering for List view.
 * - When `memberId` is provided, strictly restricts results to tasks assigned to that member
 *   and evaluates status/overdue filters against THAT member's assignment so no other team
 *   tasks leak underneath.
 */
export function filterTaskGroups(
  groups: CanonicalTaskGroup[],
  filter: TaskFilter,
  search: string,
  listView = false,
  memberId: number | null = null,
  teamFilter = 'all',
  priorityFilter: TaskPriority | 'all' = 'all',
): CanonicalTaskGroup[] {
  const query = search.trim().toLowerCase();
  return groups.flatMap((group) => {
    if (teamFilter !== 'all') {
      const groupTeamKey = group.teamId ?? 'global';
      if (groupTeamKey !== teamFilter) return [];
    }
    if (priorityFilter !== 'all' && group.priority !== priorityFilter) return [];

    if (memberId !== null) {
      const memberAssignments = group.assignments.filter(
        (assignment) => assignment.memberId === memberId && assignment.state !== 'cancelled',
      );
      if (memberAssignments.length === 0) return [];
      const matchingMemberAssignments = memberAssignments.filter(FILTER_MATCHERS[filter]);
      if (matchingMemberAssignments.length === 0) return [];
      if (query && !matchesGroupSearch(group, query)) return [];
      const primary = matchingMemberAssignments[0];
      const focusedAssignments = listView ? matchingMemberAssignments : memberAssignments;
      const focusedProgress = Math.round(
        focusedAssignments.reduce((acc, a) => {
          if (a.state === 'approved') return acc + 100;
          if (a.state === 'under_review' || a.state === 'reviewed') return acc + 85;
          if (a.state === 'submitted') return acc + 75;
          if (a.state === 'changes_requested' || a.state === 'revision_requested') return acc + 55;
          if (a.state === 'in_progress' || a.state === 'started') return acc + 50;
          return acc;
        }, 0) / Math.max(focusedAssignments.length, 1),
      );
      return [
        {
          ...group,
          state: primary.state,
          overdue: matchingMemberAssignments.some((a) => a.overdue),
          progress: focusedProgress,
          assignments: focusedAssignments,
        },
      ];
    }

    if (!listView) {
      if (!matchesGroupSearch(group, query)) return [];
      return matchesGroupFilter(group, filter) ? [group] : [];
    }

    const stateFilteredAssignments = group.assignments.filter(FILTER_MATCHERS[filter]);
    if (stateFilteredAssignments.length === 0) return [];
    const assignments =
      !query || matchesGroupFields(group, query)
        ? stateFilteredAssignments
        : stateFilteredAssignments.filter((assignment) => matchesAssignmentPerson(assignment, query));
    return assignments.length > 0 ? [{ ...group, assignments }] : [];
  });
}

/** Tab counts follow the visible unit: task groups in group views and assignments in List. */
export function countTaskFilters(
  groups: CanonicalTaskGroup[],
  listView = false,
  memberId: number | null = null,
): Record<TaskFilter, number> {
  const scopedGroups =
    memberId === null
      ? groups
      : groups.flatMap((group) => {
          const memberAssignments = group.assignments.filter(
            (a) => a.memberId === memberId && a.state !== 'cancelled',
          );
          if (memberAssignments.length === 0) return [];
          return [
            {
              ...group,
              state: memberAssignments[0].state,
              overdue: memberAssignments.some((a) => a.overdue),
              assignments: memberAssignments,
            },
          ];
        });

  const count = (filter: TaskFilter) =>
    listView
      ? scopedGroups.reduce((total, group) => total + group.assignments.filter(FILTER_MATCHERS[filter]).length, 0)
      : scopedGroups.filter((group) => matchesGroupFilter(group, filter)).length;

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

/** Exact per-member task counts across all required submission/review states. */
export function summarizeMemberTasks(items: CanonicalTaskAssignment[], memberId: number): MemberTaskSummary {
  const summary: MemberTaskSummary = {
    total: 0,
    notStarted: 0,
    inProgress: 0,
    submitted: 0,
    underReview: 0,
    approved: 0,
    changesRequested: 0,
    rejected: 0,
    overdue: 0,
  };
  for (const item of items) {
    if (item.memberId !== memberId || item.state === 'cancelled') continue;
    summary.total += 1;
    if (item.state === 'assigned') summary.notStarted += 1;
    if (item.state === 'in_progress' || item.state === 'started') summary.inProgress += 1;
    if (item.state === 'submitted') summary.submitted += 1;
    if (item.state === 'under_review' || item.state === 'reviewed') summary.underReview += 1;
    if (item.state === 'approved') summary.approved += 1;
    if (item.state === 'changes_requested' || item.state === 'revision_requested') summary.changesRequested += 1;
    if (item.state === 'rejected') summary.rejected += 1;
    if (item.overdue) summary.overdue += 1;
  }
  return summary;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || 'PH';
}

function formatDeadline(iso: string | null, t: (ar: string, en: string) => string): string {
  if (!iso) return t('بدون موعد', 'No deadline');
  try {
    return formatCairoDateTime(iso);
  } catch {
    return iso;
  }
}

function stateBadge(state: string, overdue: boolean, t: (ar: string, en: string) => string) {
  const meta = STATE_META[state] ?? STATE_META.unknown;
  return {
    label: t(meta.ar, meta.en),
    tone: overdue && state !== 'approved' && state !== 'rejected' ? 'danger' : meta.tone,
  };
}

function taskDetailHref(basePath: string, group: CanonicalTaskGroup, memberId: number | null): string {
  const preferred =
    (memberId !== null
      ? group.assignments.find((a) => a.memberId === memberId && a.actionable) ??
        group.assignments.find((a) => a.memberId === memberId)
      : null) ??
    group.assignments.find((a) => a.actionable) ??
    group.assignments[0];
  return preferred ? `${basePath}/tasks/${encodeURIComponent(preferred.assignmentId)}` : `${basePath}/tasks`;
}

function perPersonSummaryLine(group: CanonicalTaskGroup, t: (ar: string, en: string) => string): string {
  const active = group.assignments.filter((a) => a.state !== 'cancelled');
  if (active.length === 0) return t('لا يوجد مكلّفون نشطون', 'No active assignees');
  const approved = active.filter((a) => a.state === 'approved').length;
  const submitted = active.filter((a) => a.state === 'submitted').length;
  const underReview = active.filter((a) => a.state === 'under_review' || a.state === 'reviewed').length;
  const changes = active.filter((a) => a.state === 'changes_requested' || a.state === 'revision_requested').length;
  const rejected = active.filter((a) => a.state === 'rejected').length;
  const parts = [`${approved}/${active.length} ${t('معتمدة', 'approved')}`];
  if (underReview > 0) parts.push(`${underReview} ${t('تحت المراجعة', 'under review')}`);
  if (submitted > 0) parts.push(`${submitted} ${t('مسلّمة', 'submitted')}`);
  if (changes > 0) parts.push(`${changes} ${t('تعديل', 'changes')}`);
  if (rejected > 0) parts.push(`${rejected} ${t('مرفوضة', 'rejected')}`);
  return parts.join(' · ');
}

function PersonAvatar({ name, avatarUrl, size = 24 }: { name: string; avatarUrl: string | null; size?: number }) {
  return (
    <span
      className="ph-ws-avatar"
      style={{ width: size, height: size, flexBasis: size, fontSize: Math.max(9, Math.round(size * 0.4)) }}
    >
      {avatarUrl ? <img src={avatarUrl} alt={name} loading="lazy" /> : <span aria-hidden="true">{initials(name)}</span>}
    </span>
  );
}

type RailMember = {
  memberId: number;
  name: string;
  avatarUrl: string | null;
  role: string | null;
  teamName: string | null;
  taskCount: number;
  overdueCount: number;
  needsReviewCount: number;
};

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

export function TasksWorkspaceView({
  kind,
  teamId,
  basePath,
  items,
  counts,
  scope,
  initialFilter = 'all',
  initialMemberId = null,
  loadError = null,
  canCreate,
}: {
  kind: 'member' | 'admin' | 'team';
  teamId?: string;
  basePath: string;
  items: CanonicalTaskAssignment[];
  counts: CanonicalTaskCounts;
  scope: TaskScope;
  initialFilter?: TaskFilter;
  initialMemberId?: number | null;
  loadError?: string | null;
  canCreate: boolean;
}) {
  const router = useRouter();
  const { locale, t } = useLocale();
  const [viewMode, setViewMode] = useState<ViewMode>('cards');
  const [filter, setFilter] = useState<TaskFilter>(initialFilter);
  const [query, setQuery] = useState('');
  const [teamFilter, setTeamFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'all'>('all');
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(
    kind === 'member' ? null : initialMemberId,
  );
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<{ tone: 'success' | 'warning' | 'danger'; text: string } | null>(null);

  // Create task inline panel state
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [points, setPoints] = useState('10');
  const [bonus, setBonus] = useState('0');
  const [minus, setMinus] = useState('0');
  const [priority, setPriority] = useState<TaskPriority>('normal');
  const [category, setCategory] = useState('delivery');
  const [assignmentScope, setAssignmentScope] = useState<TaskAssignmentScope>(kind === 'team' ? 'team' : 'members');
  const [selectedTeamId, setSelectedTeamId] = useState<string>(teamId ?? '');
  const [deadline, setDeadline] = useState('');
  const [referenceType, setReferenceType] = useState<TaskReferenceType | ''>('');
  const [referenceValue, setReferenceValue] = useState('');
  const [referenceLabel, setReferenceLabel] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<number[]>([]);
  const [selectedCollaborators, setSelectedCollaborators] = useState<number[]>([]);
  const [selectedReviewers, setSelectedReviewers] = useState<string[]>([]);
  const [targets, setTargets] = useState<PickerTargets>({ members: [], teams: [], reviewers: [] });
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    if (kind !== 'member') {
      setSelectedMemberId(initialMemberId);
    }
  }, [initialMemberId, kind]);

  // Sync ?member= and ?filter= to the browser URL without a disruptive navigation
  function syncUrl(nextFilter: TaskFilter, nextMemberId: number | null) {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (nextFilter === 'all') url.searchParams.delete('filter');
    else url.searchParams.set('filter', nextFilter);
    if (kind !== 'member' && nextMemberId !== null) url.searchParams.set('member', String(nextMemberId));
    else url.searchParams.delete('member');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }

  function applyFilter(next: TaskFilter) {
    setFilter(next);
    syncUrl(next, selectedMemberId);
  }

  function applyMemberFilter(memberId: number | null) {
    if (kind === 'member') return;
    const resolved = selectedMemberId === memberId ? null : memberId;
    setSelectedMemberId(resolved);
    syncUrl(filter, resolved);
  }

  function clearMemberFilter() {
    if (kind === 'member') return;
    setSelectedMemberId(null);
    syncUrl(filter, null);
  }

  function clearAllFilters() {
    setFilter('all');
    setQuery('');
    setTeamFilter('all');
    setPriorityFilter('all');
    if (kind !== 'member') setSelectedMemberId(null);
    syncUrl('all', null);
  }

  // Load picker targets when opening Create Task
  useEffect(() => {
    if (!showCreate || !canCreate) return;
    const qs = new URLSearchParams({ kind });
    const targetTeam = kind === 'team' ? teamId : selectedTeamId;
    if (targetTeam) qs.set('team', targetTeam);
    const controller = new AbortController();
    setTargetsLoading(true);
    fetch(`/api/work/task-targets?${qs}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error('Targets failed');
        return res.json() as Promise<Record<string, unknown>>;
      })
      .then((data) => {
        const members = readTargetRows(data.members).flatMap((row) => {
          const id = Number(row.id ?? row.member_id);
          const name = row.name ?? row.full_name;
          return Number.isSafeInteger(id) && typeof name === 'string' ? [{ id, name }] : [];
        });
        const teams = readTargetRows(data.teams).flatMap((row) => {
          const id = row.id ?? row.team_id;
          return typeof id === 'string' && typeof row.name === 'string' ? [{ id, name: row.name }] : [];
        });
        const reviewers = readTargetRows(data.reviewers).flatMap((row) =>
          typeof row.id === 'string' && typeof row.name === 'string'
            ? [{ id: row.id, name: row.name, role: typeof row.role === 'string' ? row.role : 'reviewer' }]
            : [],
        );
        setTargets({ members, teams, reviewers });
        setSelectedMembers((prev) => prev.filter((id) => members.some((m) => m.id === id)));
        setSelectedCollaborators((prev) => prev.filter((id) => members.some((m) => m.id === id)));
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        setCreateError(
          locale === 'ar'
            ? 'تعذر تحميل قائمة الأعضاء والفرق والمراجعين.'
            : 'Could not load members, teams, and reviewer options.',
        );
      })
      .finally(() => setTargetsLoading(false));
    return () => controller.abort();
  }, [showCreate, canCreate, kind, teamId, selectedTeamId, locale]);

  const allGroups = useMemo(() => groupItems(items), [items]);

  // Distinct teams and members for the left filter rail (admin / team workspaces)
  const railTeams = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const group of allGroups) {
      const id = group.teamId ?? 'global';
      const name = group.teamName ?? t('مهام عامة', 'General / Global');
      const prev = map.get(id);
      if (prev) prev.count += 1;
      else map.set(id, { id, name, count: 1 });
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [allGroups, t]);

  const railMembers = useMemo<RailMember[]>(() => {
    if (kind === 'member') return [];
    const map = new Map<number, RailMember>();
    for (const item of items) {
      if (item.memberId === null || item.state === 'cancelled') continue;
      const existing = map.get(item.memberId);
      const isReview = item.state === 'submitted' || item.state === 'under_review' || item.state === 'reviewed';
      if (existing) {
        existing.taskCount += 1;
        if (item.overdue) existing.overdueCount += 1;
        if (isReview) existing.needsReviewCount += 1;
        if (!existing.role && item.memberRole) existing.role = item.memberRole;
        if (!existing.teamName && item.teamName) existing.teamName = item.teamName;
      } else {
        map.set(item.memberId, {
          memberId: item.memberId,
          name: item.memberName ?? `Member #${item.memberId}`,
          avatarUrl: item.memberAvatarUrl,
          role: item.memberRole,
          teamName: item.teamName,
          taskCount: 1,
          overdueCount: item.overdue ? 1 : 0,
          needsReviewCount: isReview ? 1 : 0,
        });
      }
    }
    return [...map.values()].sort((a, b) => b.taskCount - a.taskCount || a.name.localeCompare(b.name));
  }, [items, kind]);

  const activeMember = useMemo(
    () => (selectedMemberId !== null ? railMembers.find((m) => m.memberId === selectedMemberId) ?? null : null),
    [railMembers, selectedMemberId],
  );

  const memberSummary = useMemo(
    () => (selectedMemberId !== null ? summarizeMemberTasks(items, selectedMemberId) : null),
    [items, selectedMemberId],
  );

  const isList = viewMode === 'list';
  const filterCounts = useMemo(
    () => countTaskFilters(allGroups, isList, selectedMemberId),
    [allGroups, isList, selectedMemberId],
  );

  const visibleGroups = useMemo(
    () => filterTaskGroups(allGroups, filter, query, isList, selectedMemberId, teamFilter, priorityFilter),
    [allGroups, filter, query, isList, selectedMemberId, teamFilter, priorityFilter],
  );

  const visibleAssignments = useMemo(
    () => visibleGroups.flatMap((g) => g.assignments),
    [visibleGroups],
  );

  const folderGroups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; groups: CanonicalTaskGroup[] }>();
    for (const group of visibleGroups) {
      const label =
        group.teamName ||
        (group.category && group.category !== 'general' ? group.category : t('مهام عامة', 'General Tasks'));
      const key = group.teamId ?? group.category ?? 'general';
      const existing = map.get(key);
      if (existing) existing.groups.push(group);
      else map.set(key, { key, label, groups: [group] });
    }
    return [...map.values()].sort((a, b) => b.groups.length - a.groups.length || a.label.localeCompare(b.label));
  }, [visibleGroups, t]);

  const activeBoardColumns = useMemo(() => {
    return BOARD_COLUMNS.map((col) => ({
      ...col,
      groups: visibleGroups.filter((g) => col.states.includes(g.state)),
    })).filter((col) => col.groups.length > 0);
  }, [visibleGroups]);

  const hasActiveFilters =
    filter !== 'all' ||
    query.trim().length > 0 ||
    teamFilter !== 'all' ||
    priorityFilter !== 'all' ||
    selectedMemberId !== null;

  async function handleCreateTask(event: React.FormEvent) {
    event.preventDefault();
    setCreateError(null);
    const titleValue = title.trim();
    const descriptionValue = description.trim();
    const categoryValue = category.trim() || 'general';
    const pointsValue = Number(points);
    const bonusValue = Number(bonus);
    const minusValue = Number(minus);
    const refValue = referenceValue.trim();
    const refUrl = safeExternalUrl(refValue);

    if (
      !titleValue ||
      titleValue.length > 200 ||
      descriptionValue.length > 10000 ||
      !Number.isInteger(pointsValue) ||
      pointsValue < 0 ||
      pointsValue > 50 ||
      !Number.isInteger(bonusValue) ||
      bonusValue < 0 ||
      bonusValue > 50 ||
      !Number.isInteger(minusValue) ||
      minusValue < 0 ||
      minusValue > 50 ||
      !categoryValue ||
      categoryValue.length > 80 ||
      referenceLabel.trim().length > 120 ||
      refValue.length > (['document', 'file', 'text'].includes(referenceType) ? 1000 : 2048) ||
      (referenceType && refValue && ['url', 'github', 'figma'].includes(referenceType) && !refUrl) ||
      (referenceType === 'file' && refValue && !refUrl) ||
      selectedMembers.length === 0 ||
      (assignmentScope === 'team' && !selectedTeamId)
    ) {
      setCreateError(
        t(
          'تحقق من العنوان، الأعضاء المكلّفين، النقاط (0–50)، المكافأة/الخصم (0–50)، ونوع المرجع الاختياري.',
          'Check title, assigned members, points (0–50), bonus/minus (0–50), and optional reference format.',
        ),
      );
      return;
    }

    setCreating(true);
    try {
      const deadlineIso = deadline ? cairoInputToInstant(deadline) : null;
      const reference =
        !referenceType || !refValue
          ? null
          : {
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
        setCreateError(body.error || t('تعذر إنشاء المهمة.', 'Could not create task.'));
        return;
      }
      clearTaskIdempotencyKey(intent, requestBody);
      setTitle('');
      setDescription('');
      setDeadline('');
      setPoints('10');
      setBonus('0');
      setMinus('0');
      setSelectedMembers([]);
      setSelectedCollaborators([]);
      setSelectedReviewers([]);
      setReferenceType('');
      setReferenceValue('');
      setReferenceLabel('');
      setShowCreate(false);
      router.refresh();
    } catch {
      setCreateError(
        t(
          'تعذر الاتصال بالخادم. لم يُؤكّد إنشاء المهمة؛ أعد المحاولة بأمان.',
          'Network error. Task creation was not confirmed; retry safely.',
        ),
      );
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
    const selectedAssignments = items.filter(
      (item) =>
        selectedIds.includes(item.assignmentId) &&
        item.actionable &&
        (item.state === 'submitted' || item.state === 'under_review') &&
        Boolean(item.latestSubmissionId) &&
        item.version !== null,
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
            feedback:
              decision === 'approved'
                ? 'Approved via workspace batch review.'
                : 'Changes requested via workspace batch review.',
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
          } else {
            failedCount += 1;
          }
        } catch {
          failedCount += 1;
        }
      }
      setBulkMsg({
        tone: failedCount === 0 ? 'success' : 'warning',
        text: t(
          `تم تحديث ${okCount} من ${selectedAssignments.length} تكليفات؛ بقي ${failedCount} لإعادة المحاولة.`,
          `Updated ${okCount} of ${selectedAssignments.length} reviewable assignments; ${failedCount} remain selected.`,
        ),
      });
      setSelectedIds((current) => current.filter((id) => !completed.has(id)));
      router.refresh();
    } finally {
      setBulkBusy(false);
    }
  }

  const scopeLabel =
    kind === 'member'
      ? t('نطاقي: مهامي المكلّف بها', 'Scope: My Assignments')
      : kind === 'team'
        ? t(`الفريق: ${scope.teamName ?? scope.label}`, `Team: ${scope.teamName ?? scope.label}`)
        : t(`${scope.label}: كل الفرق والأعضاء`, `${scope.label}: All Teams & Members`);

  if (loadError) {
    return (
      <div className="ph-page" data-testid="tasks-workspace" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
        <section className="ph-ws-header">
          <div>
            <span className="ph-page-kicker">
              <Sparkles size={14} aria-hidden="true" />
              {t('مساحة عمل المهام', 'Tasks Workspace')}
            </span>
            <h1 className="ph-page-title">
              {kind === 'member' ? t('مهامي والتسليمات', 'My Tasks') : t('إدارة المهام والمراجعات', 'Tasks')}
            </h1>
          </div>
          <span className="ph-badge" data-tone="primary" data-testid="tasks-scope-indicator">
            <Building2 size={13} aria-hidden="true" /> {scopeLabel}
          </span>
        </section>
        <div className="ph-alert" data-tone="danger" role="alert" data-testid="tasks-load-error">
          <AlertTriangle size={18} aria-hidden="true" />
          <div style={{ flex: 1 }}>
            <strong>{t('تعذر تحميل بيانات المهام', 'Tasks could not be loaded')}</strong>
            <p style={{ margin: '4px 0 10px', fontSize: 13 }}>
              {loadError ||
                t(
                  'حدث خطأ أثناء جلب المهام. هذه ليست حالة «لا توجد مهام» — أعد المحاولة.',
                  'Something went wrong while loading task data. This is not an empty workspace — please retry.',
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

  function renderTaskCard(group: CanonicalTaskGroup) {
    const detailHref = taskDetailHref(basePath, group, selectedMemberId);
    const activeAssignments = group.assignments.filter((a) => a.state !== 'cancelled');
    const focusedAssignment =
      selectedMemberId !== null ? activeAssignments.find((a) => a.memberId === selectedMemberId) ?? null : null;
    const badge = stateBadge(focusedAssignment?.state ?? group.state, focusedAssignment?.overdue ?? group.overdue, t);
    const prio = PRIORITY_META[group.priority];
    const refUrl = group.reference ? safeExternalUrl(group.reference.value) : null;

    return (
      <article
        key={`${group.source}:${group.taskId}`}
        className="ph-ws-card"
        data-overdue={badge.tone === 'danger' && group.overdue ? 'true' : 'false'}
        data-testid="task-card"
        data-task-id={group.taskId}
        data-source={group.source}
      >
        <div className="ph-ws-card-top">
          <div className="ph-ws-card-tags">
            {group.teamName && (
              <span className="ph-ws-tag">
                <Building2 size={11} aria-hidden="true" />
                {group.teamName}
              </span>
            )}
            {group.category && (
              <span className="ph-ws-tag">{group.category}</span>
            )}
            <span className="ph-badge" data-tone={prio.tone}>
              {t(prio.ar, prio.en)}
            </span>
          </div>
          <div className="ph-ws-card-statuses">
            <span className="ph-badge" data-tone={badge.tone} data-testid="task-card-status">
              {badge.label}
            </span>
            {(focusedAssignment?.overdue ?? group.overdue) && (
              <span className="ph-badge" data-tone="danger">
                <AlertTriangle size={11} aria-hidden="true" />
                {t('متأخرة', 'Overdue')}
              </span>
            )}
          </div>
        </div>

        <div className="ph-ws-card-body">
          <Link href={detailHref} className="ph-ws-card-title" data-testid="task-card-title">
            {group.title}
          </Link>
          {group.description && <p className="ph-ws-card-desc">{group.description}</p>}
        </div>

        {/* Clean progress & per-person completion bar */}
        <div className="ph-ws-card-progress">
          <div className="ph-ws-card-progress-head">
            <span>{perPersonSummaryLine(group, t)}</span>
            <strong dir="ltr">{group.progress}%</strong>
          </div>
          <div className="ph-progress-track" aria-hidden="true">
            <div
              className="ph-progress-fill"
              data-tone={group.overdue ? 'danger' : group.progress === 100 ? 'success' : 'primary'}
              style={{ width: `${group.progress}%` }}
            />
          </div>
        </div>

        {/* Per-person status strip — never hides multi-member per-person status */}
        {activeAssignments.length > 0 && (
          <div className="ph-ws-card-people" data-testid="task-card-assignees">
            {activeAssignments.slice(0, 5).map((assignment) => {
              const pBadge = stateBadge(assignment.state, assignment.overdue, t);
              const name = assignment.memberName ?? (assignment.memberId ? `Member #${assignment.memberId}` : t('عضو', 'Member'));
              const isSelected = selectedMemberId !== null && assignment.memberId === selectedMemberId;
              const chipContent = (
                <>
                  <PersonAvatar name={name} avatarUrl={assignment.memberAvatarUrl} size={20} />
                  <span className="ph-ws-person-name">{name}</span>
                  <span className="ph-ws-person-state" data-tone={pBadge.tone}>
                    {pBadge.label}
                  </span>
                </>
              );

              if (kind !== 'member' && assignment.memberId !== null) {
                return (
                  <button
                    key={assignment.assignmentId}
                    type="button"
                    className="ph-ws-person-chip"
                    data-active={isSelected ? 'true' : 'false'}
                    data-testid={`task-card-member-${assignment.memberId}`}
                    onClick={() => applyMemberFilter(assignment.memberId)}
                    title={t(`عرض مهام ${name}`, `Filter tasks for ${name}`)}
                  >
                    {chipContent}
                  </button>
                );
              }
              return (
                <span key={assignment.assignmentId} className="ph-ws-person-chip">
                  {chipContent}
                </span>
              );
            })}
            {activeAssignments.length > 5 && (
              <span className="ph-ws-tag" dir="ltr">
                +{activeAssignments.length - 5}
              </span>
            )}
          </div>
        )}

        {/* Meta footer */}
        <div className="ph-ws-card-foot">
          <div className="ph-ws-card-meta">
            <span className="ph-ws-meta-item" data-overdue={group.overdue ? 'true' : 'false'}>
              <CalendarClock size={13} aria-hidden="true" />
              <span>{formatDeadline(group.deadline, t)}</span>
            </span>
            <span className="ph-ws-meta-item" dir="ltr">
              {group.points} {t('نقطة', 'pts')}
              {group.bonus > 0 ? ` · +${group.bonus}` : ''}
              {group.minus > 0 ? ` · −${group.minus}` : ''}
            </span>
            {group.reference && (
              <span className="ph-ws-meta-item">
                <Link2 size={12} aria-hidden="true" />
                {refUrl ? (
                  <a href={refUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
                    {group.reference.label || group.reference.type}
                  </a>
                ) : (
                  <span>{group.reference.label || group.reference.type}</span>
                )}
              </span>
            )}
          </div>
          <Link href={detailHref} className="ph-ws-open-link" data-testid="open-task-detail">
            <span>{t('عرض التفاصيل', 'View Details')}</span>
            <ArrowRight size={13} aria-hidden="true" />
          </Link>
        </div>
      </article>
    );
  }

  return (
    <div className="ph-page ph-ws-root" data-testid="tasks-workspace" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      {/* Header */}
      <section className="ph-ws-header">
        <div className="ph-ws-header-main">
          <div className="ph-ws-kicker-row">
            <span className="ph-page-kicker">
              <Sparkles size={13} aria-hidden="true" />
              {t('مساحة عمل المهام الموحدة', 'Canonical Tasks Workspace')}
            </span>
            <span className="ph-badge" data-tone="primary" data-testid="tasks-scope-indicator">
              {kind === 'member' ? <UserRound size={12} aria-hidden="true" /> : <Building2 size={12} aria-hidden="true" />}
              {scopeLabel}
            </span>
          </div>
          <h1 className="ph-page-title">
            {kind === 'member' ? t('مهامي والتسليمات', 'My Tasks & Submissions') : t('إدارة المهام والمراجعات', 'Tasks & Reviews')}
          </h1>
          <p className="ph-page-desc">
            {kind === 'member'
              ? t(
                  'تتبع مهامك المكلّف بها، وسلّم الروابط والملاحظات، وتابع ملاحظات المراجعة بتوقيت القاهرة.',
                  'Track your assignments, submit links and notes, and act on reviewer feedback in Cairo time.',
                )
              : t(
                  'متابعة التسليمات لكل عضو على حدة، المراجعة والاعتماد وطلب التعديل والمكافآت والخصومات في مكان واحد.',
                  'Track per-person submissions, review decisions, resubmissions, and score impacts from one canonical workspace.',
                )}
          </p>
        </div>

        <div className="ph-ws-header-actions">
          <div className="ph-ws-view-switch" role="tablist" aria-label={t('طريقة العرض', 'View mode')}>
            {(
              [
                ['cards', LayoutGrid, t('بطاقات', 'Cards')],
                ['list', List, t('قائمة', 'List')],
                ['folders', Folder, t('مجلدات', 'Folders')],
                ['board', Kanban, t('لوحة', 'Board')],
              ] as Array<[ViewMode, typeof LayoutGrid, string]>
            ).map(([mode, Icon, label]) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={viewMode === mode}
                className="ph-ws-view-btn"
                data-active={viewMode === mode ? 'true' : 'false'}
                data-testid={`tasks-view-${mode}`}
                onClick={() => setViewMode(mode)}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {canCreate && (
            <button
              type="button"
              className="ph-btn-primary"
              data-testid="tasks-create-toggle"
              onClick={() => {
                setCreateError(null);
                setShowCreate((v) => !v);
              }}
            >
              {showCreate ? <X size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
              <span>{showCreate ? t('إغلاق النموذج', 'Close Form') : t('إنشاء مهمة', 'Create Task')}</span>
            </button>
          )}
        </div>
      </section>

      {/* Clean 4-Card KPI Strip (Donezo / Planex style — zero duplicate pills) */}
      <section className="ph-ws-kpis" aria-label={t('ملخص المهام', 'Task Summary')}>
        <button
          type="button"
          className="ph-ws-kpi ph-ws-kpi-hero"
          data-active={filter === 'all' ? 'true' : 'false'}
          data-testid="tasks-kpi-total"
          onClick={() => applyFilter('all')}
        >
          <span className="ph-ws-kpi-label">
            {isList ? t('إجمالي التكليفات', 'Total Assignments') : t('إجمالي المهام', 'Total Tasks')}
          </span>
          <strong className="ph-ws-kpi-val">{filterCounts.all}</strong>
          <span className="ph-ws-kpi-sub">
            {filterCounts.progress} {t('قيد التنفيذ', 'in progress')} · {filterCounts.assigned} {t('لم تبدأ', 'not started')}
          </span>
        </button>

        <button
          type="button"
          className="ph-ws-kpi"
          data-tone="warning"
          data-active={filter === 'review' ? 'true' : 'false'}
          data-testid="tasks-kpi-review"
          onClick={() => applyFilter('review')}
        >
          <span className="ph-ws-kpi-label">{t('بانتظار المراجعة', 'Pending Review')}</span>
          <strong className="ph-ws-kpi-val">{filterCounts.review}</strong>
          <span className="ph-ws-kpi-sub">
            {filterCounts.revision} {t('مطلوب تعديل', 'changes requested')}
          </span>
        </button>

        <button
          type="button"
          className="ph-ws-kpi"
          data-tone={filterCounts.overdue > 0 ? 'danger' : 'neutral'}
          data-active={filter === 'overdue' ? 'true' : 'false'}
          data-testid="tasks-kpi-overdue"
          onClick={() => applyFilter('overdue')}
        >
          <span className="ph-ws-kpi-label">{t('مهام متأخرة', 'Overdue')}</span>
          <strong className="ph-ws-kpi-val">{filterCounts.overdue}</strong>
          <span className="ph-ws-kpi-sub">
            {t('بتوقيت القاهرة', 'Africa/Cairo deadline')}
          </span>
        </button>

        <button
          type="button"
          className="ph-ws-kpi"
          data-tone="success"
          data-active={filter === 'approved' ? 'true' : 'false'}
          data-testid="tasks-kpi-approved"
          onClick={() => applyFilter('approved')}
        >
          <span className="ph-ws-kpi-label">{t('المعتمدة', 'Approved')}</span>
          <strong className="ph-ws-kpi-val">{filterCounts.approved}</strong>
          <span className="ph-ws-kpi-sub">
            {filterCounts.rejected} {t('مرفوضة', 'rejected')}
          </span>
        </button>
      </section>

      {/* Inline Create Task Form (No stacked modals!) */}
      {canCreate && showCreate && (
        <form onSubmit={handleCreateTask} className="ph-card ph-ws-create-form" data-testid="create-task-form">
          <div className="ph-card-head">
            <div>
              <h2 className="ph-card-title">{t('إنشاء مهمة جديدة', 'Create New Task')}</h2>
              <p className="ph-page-desc" style={{ marginTop: 4 }}>
                {t(
                  'حدّد الأعضاء المكلّفين، المتعاونين، المراجعين، الموعد النهائي، سياسة النقاط والمكافأة والخصم، والمرجع الاختياري.',
                  'Assign one or more members, collaborators, reviewers, Cairo deadline, scoring policy, and an optional reference.',
                )}
              </p>
            </div>
            <button type="button" className="ph-btn-secondary" onClick={() => setShowCreate(false)}>
              <X size={14} aria-hidden="true" />
              {t('إلغاء', 'Cancel')}
            </button>
          </div>

          {createError && (
            <div className="ph-alert" data-tone="danger" role="alert">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>{createError}</span>
            </div>
          )}

          <div className="ph-ws-form-grid">
            <label className="ph-label ph-ws-span-2">
              <span>{t('عنوان المهمة *', 'Task Title *')}</span>
              <input
                type="text"
                className="ph-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                maxLength={200}
                placeholder={t('مثال: بناء صفحة تسليمات الفريق', 'e.g. Build Team Submissions View')}
                data-testid="create-task-title"
              />
            </label>

            <label className="ph-label ph-ws-span-2">
              <span>{t('الوصف والتعليمات', 'Description & Instructions')}</span>
              <textarea
                className="ph-textarea"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('تفاصيل التنفيذ ومتطلبات التسليم…', 'Acceptance criteria, deliverables, and instructions…')}
                data-testid="create-task-description"
              />
            </label>

            <label className="ph-label">
              <span>{t('الأولوية', 'Priority')}</span>
              <select
                className="ph-select"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                data-testid="create-task-priority"
              >
                <option value="low">{t('منخفضة', 'Low')}</option>
                <option value="normal">{t('عادية', 'Normal')}</option>
                <option value="high">{t('عالية', 'High')}</option>
                <option value="urgent">{t('عاجلة', 'Urgent')}</option>
              </select>
            </label>

            <label className="ph-label">
              <span>{t('التصنيف / المجلد', 'Category / Folder')}</span>
              <input
                type="text"
                className="ph-input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                maxLength={80}
                placeholder="delivery"
                data-testid="create-task-category"
              />
            </label>

            <label className="ph-label">
              <span>{t('الموعد النهائي (بتوقيت القاهرة)', 'Deadline (Africa/Cairo)')}</span>
              <input
                type="datetime-local"
                className="ph-input"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                data-testid="create-task-deadline"
              />
            </label>

            {kind === 'admin' && (
              <label className="ph-label">
                <span>{t('نطاق المهمة', 'Task Scope')}</span>
                <select
                  className="ph-select"
                  value={assignmentScope}
                  onChange={(e) => setAssignmentScope(e.target.value as TaskAssignmentScope)}
                  data-testid="create-task-scope"
                >
                  <option value="members">{t('أعضاء محددون', 'Selected Members')}</option>
                  <option value="team">{t('فريق محدد', 'Specific Team')}</option>
                  <option value="global">{t('عام (كل الفرق)', 'Global')}</option>
                </select>
              </label>
            )}

            {kind === 'admin' && assignmentScope !== 'global' && (
              <label className="ph-label">
                <span>{t('الفريق', 'Team')}</span>
                <select
                  className="ph-select"
                  value={selectedTeamId}
                  onChange={(e) => setSelectedTeamId(e.target.value)}
                  required={assignmentScope === 'team'}
                  data-testid="create-task-team"
                >
                  <option value="">{t('اختر فريقًا…', 'Select team…')}</option>
                  {targets.teams.map((tm) => (
                    <option key={tm.id} value={tm.id}>
                      {tm.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="ph-label">
              <span>{t('النقاط الأساسية (0–50)', 'Base Points (0–50)')}</span>
              <input
                type="number"
                className="ph-input"
                min={0}
                max={50}
                value={points}
                onChange={(e) => setPoints(e.target.value)}
                data-testid="create-task-points"
              />
            </label>

            <label className="ph-label">
              <span>{t('سياسة المكافأة (+0–50)', 'Bonus Policy (+0–50)')}</span>
              <input
                type="number"
                className="ph-input"
                min={0}
                max={50}
                value={bonus}
                onChange={(e) => setBonus(e.target.value)}
                data-testid="create-task-bonus"
              />
            </label>

            <label className="ph-label">
              <span>{t('سياسة الخصم (−0–50)', 'Minus Policy (−0–50)')}</span>
              <input
                type="number"
                className="ph-input"
                min={0}
                max={50}
                value={minus}
                onChange={(e) => setMinus(e.target.value)}
                data-testid="create-task-minus"
              />
            </label>
          </div>

          {/* People Pickers: Multi-member Assignees, Collaborators, Reviewers */}
          <div className="ph-ws-pickers">
            <fieldset className="ph-task-picker-fieldset" data-testid="create-task-assignees">
              <legend>
                {t('الأعضاء المكلّفون *', 'Assigned Members *')} ({selectedMembers.length})
              </legend>
              {targetsLoading ? (
                <small>{t('جارٍ تحميل الأعضاء…', 'Loading members…')}</small>
              ) : targets.members.length === 0 ? (
                <small>{t('لا يوجد أعضاء متاحون في هذا النطاق.', 'No eligible members in this scope.')}</small>
              ) : (
                targets.members.map((member) => (
                  <label key={member.id}>
                    <input
                      type="checkbox"
                      checked={selectedMembers.includes(member.id)}
                      onChange={(e) =>
                        setSelectedMembers((prev) =>
                          e.target.checked ? [...prev, member.id] : prev.filter((id) => id !== member.id),
                        )
                      }
                    />
                    <span>{member.name}</span>
                  </label>
                ))
              )}
            </fieldset>

            <fieldset className="ph-task-picker-fieldset" data-testid="create-task-collaborators">
              <legend>
                {t('المتعاونون (اختياري)', 'Collaborators (Optional)')} ({selectedCollaborators.length})
              </legend>
              {targets.members.map((member) => (
                <label key={member.id}>
                  <input
                    type="checkbox"
                    checked={selectedCollaborators.includes(member.id)}
                    onChange={(e) =>
                      setSelectedCollaborators((prev) =>
                        e.target.checked ? [...prev, member.id] : prev.filter((id) => id !== member.id),
                      )
                    }
                  />
                  <span>{member.name}</span>
                </label>
              ))}
            </fieldset>

            <fieldset className="ph-task-picker-fieldset" data-testid="create-task-reviewers">
              <legend>
                {t('المراجعون (اختياري)', 'Reviewers (Optional)')} ({selectedReviewers.length})
              </legend>
              {targets.reviewers.map((rev) => (
                <label key={rev.id}>
                  <input
                    type="checkbox"
                    checked={selectedReviewers.includes(rev.id)}
                    onChange={(e) =>
                      setSelectedReviewers((prev) =>
                        e.target.checked ? [...prev, rev.id] : prev.filter((id) => id !== rev.id),
                      )
                    }
                  />
                  <span>
                    {rev.name} <small>({rev.role})</small>
                  </span>
                </label>
              ))}
            </fieldset>
          </div>

          {/* Optional Reference (never required) */}
          <div className="ph-ws-form-grid">
            <label className="ph-label">
              <span>{t('نوع المرجع (اختياري)', 'Reference Type (Optional)')}</span>
              <select
                className="ph-select"
                value={referenceType}
                onChange={(e) => setReferenceType(e.target.value as TaskReferenceType | '')}
                data-testid="create-task-ref-type"
              >
                <option value="">{t('بدون مرجع (اختياري)', 'No reference (optional)')}</option>
                <option value="url">{t('رابط URL', 'Web URL')}</option>
                <option value="github">{t('GitHub Issue / PR', 'GitHub Issue / PR')}</option>
                <option value="figma">{t('تصميم Figma', 'Figma Design')}</option>
                <option value="document">{t('مستند / شرح', 'Document')}</option>
                <option value="file">{t('رابط ملف / صورة خارجي', 'External File / Image Link')}</option>
              </select>
            </label>

            {referenceType && (
              <>
                <label className="ph-label">
                  <span>{t('عنوان المرجع (اختياري)', 'Reference Label (Optional)')}</span>
                  <input
                    type="text"
                    className="ph-input"
                    value={referenceLabel}
                    onChange={(e) => setReferenceLabel(e.target.value)}
                    placeholder={t('مثال: ملف التصميم', 'e.g. Spec doc or PR')}
                    data-testid="create-task-ref-label"
                  />
                </label>
                <label className="ph-label ph-ws-span-2">
                  <span>{t('رابط أو نص المرجع', 'Reference Link or Content')}</span>
                  <input
                    type="text"
                    className="ph-input"
                    value={referenceValue}
                    onChange={(e) => setReferenceValue(e.target.value)}
                    placeholder="https://..."
                    data-testid="create-task-ref-value"
                  />
                </label>
              </>
            )}
          </div>

          <div className="ph-task-edit-footer">
            <span>{t('كل التواريخ تُحفظ وتُعرض بتوقيت القاهرة (Africa/Cairo).', 'All timestamps are recorded in Africa/Cairo.')}</span>
            <button type="submit" className="ph-btn-primary" disabled={creating} data-testid="create-task-submit">
              <Plus size={15} aria-hidden="true" />
              <span>{creating ? t('جارٍ الإنشاء…', 'Creating…') : t('حفظ وإنشاء المهمة', 'Create Task')}</span>
            </button>
          </div>
        </form>
      )}

      {/* Member-Focused Banner — shows ONLY this member's tasks + exact status counts */}
      {kind !== 'member' && selectedMemberId !== null && memberSummary && (
        <section className="ph-ws-member-banner" data-testid="member-filter-banner">
          <div className="ph-ws-member-banner-head">
            <div className="ph-ws-member-identity">
              <PersonAvatar
                name={activeMember?.name ?? `Member #${selectedMemberId}`}
                avatarUrl={activeMember?.avatarUrl ?? null}
                size={42}
              />
              <div>
                <span className="ph-ws-member-kicker">
                  {t('عرض مهام عضو محدد', 'Member-Focused View')}
                </span>
                <h2 className="ph-ws-member-title" data-testid="member-filter-name">
                  {t(
                    `عرض مهام: ${activeMember?.name ?? `#${selectedMemberId}`}`,
                    `Viewing tasks for: ${activeMember?.name ?? `Member #${selectedMemberId}`}`,
                  )}
                </h2>
                {(activeMember?.role || activeMember?.teamName) && (
                  <p className="ph-ws-member-sub">
                    {[activeMember.role, activeMember.teamName].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              className="ph-btn-secondary"
              data-testid="clear-member-filter"
              onClick={clearMemberFilter}
            >
              <X size={14} aria-hidden="true" />
              <span>{t('مسح تصفية العضو', 'Clear Member Filter')}</span>
            </button>
          </div>

          <div className="ph-ws-member-stats">
            <div className="ph-ws-mstat" data-tone={memberSummary.overdue > 0 ? 'danger' : 'neutral'} data-testid="member-stat-overdue">
              <span>{t('متأخرة', 'Overdue')}</span>
              <strong>{memberSummary.overdue}</strong>
            </div>
            <div className="ph-ws-mstat" data-tone="warning" data-testid="member-stat-submitted">
              <span>{t('مسلّمة', 'Submitted')}</span>
              <strong>{memberSummary.submitted}</strong>
            </div>
            <div className="ph-ws-mstat" data-tone="warning" data-testid="member-stat-under-review">
              <span>{t('تحت المراجعة', 'Under Review')}</span>
              <strong>{memberSummary.underReview}</strong>
            </div>
            <div className="ph-ws-mstat" data-tone="success" data-testid="member-stat-approved">
              <span>{t('معتمدة', 'Approved')}</span>
              <strong>{memberSummary.approved}</strong>
            </div>
            <div className="ph-ws-mstat" data-tone="danger" data-testid="member-stat-changes-requested">
              <span>{t('مطلوب تعديل', 'Changes Requested')}</span>
              <strong>{memberSummary.changesRequested}</strong>
            </div>
            <div className="ph-ws-mstat" data-tone="danger" data-testid="member-stat-rejected">
              <span>{t('مرفوضة', 'Rejected')}</span>
              <strong>{memberSummary.rejected}</strong>
            </div>
          </div>
        </section>
      )}

      {/* Main Split Workspace: Left Teams & Members Rail (Admin/Team) + Spacious Main Area */}
      <div className={kind !== 'member' ? 'ph-ws-shell' : 'ph-ws-shell-single'}>
        {kind !== 'member' && (
          <aside className="ph-ws-rail" aria-label={t('تصفية حسب الفريق والأعضاء', 'Team & Member Filters')}>
            {kind === 'admin' && railTeams.length > 0 && (
              <div className="ph-ws-rail-section">
                <div className="ph-ws-rail-head">
                  <Building2 size={14} aria-hidden="true" />
                  <span>{t('الفرق', 'Teams')}</span>
                </div>
                <div className="ph-ws-rail-list">
                  <button
                    type="button"
                    className="ph-ws-rail-item"
                    data-active={teamFilter === 'all' ? 'true' : 'false'}
                    onClick={() => setTeamFilter('all')}
                  >
                    <span>{t('كل الفرق', 'All Teams')}</span>
                    <span className="ph-ws-rail-count">{allGroups.length}</span>
                  </button>
                  {railTeams.map((tm) => (
                    <button
                      key={tm.id}
                      type="button"
                      className="ph-ws-rail-item"
                      data-active={teamFilter === tm.id ? 'true' : 'false'}
                      onClick={() => setTeamFilter(tm.id)}
                    >
                      <span>{tm.name}</span>
                      <span className="ph-ws-rail-count">{tm.count}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="ph-ws-rail-section" data-testid="workspace-members-rail">
              <div className="ph-ws-rail-head">
                <Users size={14} aria-hidden="true" />
                <span>{t('الأعضاء', 'Members')}</span>
                <span className="ph-ws-rail-count">{railMembers.length}</span>
              </div>
              {railMembers.length === 0 ? (
                <p className="ph-ws-rail-empty">
                  {t('لا يوجد أعضاء مكلّفون حاليًا.', 'No assigned members yet.')}
                </p>
              ) : (
                <div className="ph-ws-rail-list">
                  {selectedMemberId !== null && (
                    <button
                      type="button"
                      className="ph-ws-rail-item ph-ws-rail-reset"
                      onClick={clearMemberFilter}
                    >
                      <X size={13} aria-hidden="true" />
                      <span>{t('عرض كل الأعضاء', 'Show All Members')}</span>
                    </button>
                  )}
                  {railMembers.map((member) => (
                    <button
                      key={member.memberId}
                      type="button"
                      className="ph-ws-rail-item ph-ws-rail-member"
                      data-active={selectedMemberId === member.memberId ? 'true' : 'false'}
                      data-testid={`rail-member-${member.memberId}`}
                      onClick={() => applyMemberFilter(member.memberId)}
                    >
                      <PersonAvatar name={member.name} avatarUrl={member.avatarUrl} size={28} />
                      <div className="ph-ws-rail-member-info">
                        <strong>{member.name}</strong>
                        <small>{member.role || member.teamName || t('عضو', 'Member')}</small>
                      </div>
                      <span
                        className="ph-ws-rail-count"
                        data-tone={member.overdueCount > 0 ? 'danger' : undefined}
                      >
                        {member.taskCount}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}

        <div className="ph-ws-main">
          {/* Streamlined Single-Row Toolbar */}
          <section className="ph-ws-toolbar">
            <label className="ph-ws-search" aria-label={t('بحث عن مهمة أو عضو', 'Search tasks')}>
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('ابحث بعنوان المهمة، العضو، الفريق، أو التصنيف…', 'Search title, assignee, team, or category…')}
                data-testid="tasks-search-input"
              />
            </label>

            <div className="ph-ws-quick-filters" role="tablist" aria-label={t('تصفية سريعة', 'Quick status filters')}>
              {(
                [
                  ['all', t('الكل', 'All')],
                  ['overdue', t('متأخرة', 'Overdue')],
                  ['review', t('مراجعة', 'Review')],
                  ['revision', t('تعديل', 'Changes')],
                  ['approved', t('معتمدة', 'Approved')],
                ] as Array<[TaskFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={filter === key}
                  className="ph-ws-pill"
                  data-active={filter === key ? 'true' : 'false'}
                  data-filter={key}
                  onClick={() => applyFilter(key)}
                >
                  <span>{label}</span>
                  <span className="ph-ws-pill-count" dir="ltr">{filterCounts[key]}</span>
                </button>
              ))}
            </div>

            <div className="ph-ws-selects">
              <select
                className="ph-select ph-ws-select"
                value={filter}
                onChange={(e) => applyFilter(e.target.value as TaskFilter)}
                aria-label={t('حالة المهمة', 'Task status')}
                data-testid="tasks-status-select"
              >
                <option value="all">{t('كل الحالات', 'All Statuses')} ({filterCounts.all})</option>
                <option value="overdue">{t('متأخرة', 'Overdue')} ({filterCounts.overdue})</option>
                <option value="urgent">{t('عاجلة', 'Urgent')} ({filterCounts.urgent})</option>
                <option value="assigned">{t('لم تبدأ', 'Not Started')} ({filterCounts.assigned})</option>
                <option value="progress">{t('قيد التنفيذ', 'In Progress')} ({filterCounts.progress})</option>
                <option value="review">{t('مسلّمة / مراجعة', 'Submitted / Review')} ({filterCounts.review})</option>
                <option value="revision">{t('مطلوب تعديل', 'Changes Requested')} ({filterCounts.revision})</option>
                <option value="approved">{t('معتمدة', 'Approved')} ({filterCounts.approved})</option>
                <option value="rejected">{t('مرفوضة', 'Rejected')} ({filterCounts.rejected})</option>
                {filterCounts.cancelled > 0 && (
                  <option value="cancelled">{t('ملغاة', 'Cancelled')} ({filterCounts.cancelled})</option>
                )}
                {filterCounts.unknown > 0 && (
                  <option value="unknown">{t('غير معروفة', 'Unknown')} ({filterCounts.unknown})</option>
                )}
              </select>

              <select
                className="ph-select ph-ws-select"
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | 'all')}
                aria-label={t('الأولوية', 'Priority')}
                data-testid="tasks-priority-select"
              >
                <option value="all">{t('كل الأولويات', 'All Priorities')}</option>
                <option value="urgent">{t('عاجلة', 'Urgent')}</option>
                <option value="high">{t('عالية', 'High')}</option>
                <option value="normal">{t('عادية', 'Normal')}</option>
                <option value="low">{t('منخفضة', 'Low')}</option>
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  className="ph-btn-secondary ph-ws-clear-btn"
                  data-testid="tasks-clear-filters"
                  onClick={clearAllFilters}
                >
                  <X size={13} aria-hidden="true" />
                  <span>{t('مسح', 'Reset')}</span>
                </button>
              )}
            </div>
          </section>

          {bulkMsg && (
            <div className="ph-alert" data-tone={bulkMsg.tone} role="status">
              <span>{bulkMsg.text}</span>
            </div>
          )}

          {/* Batch review bar in List view */}
          {canCreate && isList && selectedIds.length > 0 && (
            <div className="ph-ws-batch-bar">
              <span>
                {t(`تم تحديد ${selectedIds.length} تكليف`, `${selectedIds.length} selected`)}
              </span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="ph-btn-success"
                  disabled={bulkBusy}
                  onClick={() => handleBulkAction('approved')}
                >
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>{t('اعتماد المحدد', 'Approve Selected')}</span>
                </button>
                <button
                  type="button"
                  className="ph-btn-warning"
                  disabled={bulkBusy}
                  onClick={() => handleBulkAction('revision_requested')}
                >
                  <Clock3 size={14} aria-hidden="true" />
                  <span>{t('طلب تعديل للمحدد', 'Request Changes')}</span>
                </button>
                <button type="button" className="ph-btn-secondary" onClick={() => setSelectedIds([])}>
                  {t('إلغاء التحديد', 'Clear')}
                </button>
              </div>
            </div>
          )}

          {/* Empty State */}
          {counts.total === 0 ? (
            <section className="ph-card ph-ws-empty" data-testid="tasks-empty-workspace">
              <Sparkles size={26} aria-hidden="true" />
              <h3>{t('لا توجد مهام في هذا النطاق بعد', 'No tasks in this workspace yet')}</h3>
              <p>
                {canCreate
                  ? t('ابدأ بإنشاء أول مهمة وتوزيعها على أعضاء الفريق.', 'Create your first task and assign team members to start tracking submissions.')
                  : t('ستظهر هنا المهام المكلّف بها فور إسنادها إليك.', 'Your assigned tasks will appear here as soon as they are assigned.')}
              </p>
              {canCreate && (
                <button type="button" className="ph-btn-primary" onClick={() => setShowCreate(true)}>
                  <Plus size={15} aria-hidden="true" />
                  <span>{t('إنشاء مهمة جديدة', 'Create Task')}</span>
                </button>
              )}
            </section>
          ) : visibleGroups.length === 0 ? (
            <section className="ph-card ph-ws-empty" data-testid="tasks-empty-filter">
              <Search size={24} aria-hidden="true" />
              <h3>{t('لا توجد مهام مطابقة للتصفية الحالية', 'No tasks match your current filters')}</h3>
              <p>
                {selectedMemberId !== null
                  ? t('لا توجد مهام مطابقة لهذا العضو تحت الحالة المحددة.', 'No matching tasks found for this member under the selected filter.')
                  : t('جرّب تغيير البحث أو مسح عوامل التصفية.', 'Try adjusting your search query or resetting active filters.')}
              </p>
              <button type="button" className="ph-btn-secondary" onClick={clearAllFilters}>
                <RotateCcw size={14} aria-hidden="true" />
                <span>{t('إعادة ضبط التصفية', 'Reset All Filters')}</span>
              </button>
            </section>
          ) : viewMode === 'cards' ? (
            /* Spacious Responsive Cards Grid (Default) */
            <section className="ph-ws-cards-grid" data-testid="tasks-cards-grid">
              {visibleGroups.map((group) => renderTaskCard(group))}
            </section>
          ) : viewMode === 'list' ? (
            /* Planex-Style Clean Structured List / Table View */
            <section className="ph-card ph-ws-list-panel" data-testid="tasks-list-view">
              <ul className="ph-ws-list">
                {visibleGroups.map((group) => {
                  const detailHref = taskDetailHref(basePath, group, selectedMemberId);
                  const prio = PRIORITY_META[group.priority];
                  return (
                    <li key={`${group.source}:${group.taskId}`} className="ph-ws-list-item" data-testid="task-list-row">
                      <div className="ph-ws-list-head">
                        <div className="ph-ws-list-title-col">
                          <Link href={detailHref} className="ph-ws-card-title">
                            {group.title}
                          </Link>
                          <div className="ph-ws-card-tags">
                            {group.teamName && <span className="ph-ws-tag">{group.teamName}</span>}
                            {group.category && <span className="ph-ws-tag">{group.category}</span>}
                            <span className="ph-badge" data-tone={prio.tone}>{t(prio.ar, prio.en)}</span>
                            <span className="ph-ws-meta-item">
                              <CalendarClock size={12} aria-hidden="true" />
                              {formatDeadline(group.deadline, t)}
                            </span>
                          </div>
                        </div>
                        <div className="ph-ws-list-right">
                          <div className="ph-ws-list-prog">
                            <span dir="ltr">{group.progress}%</span>
                            <div className="ph-progress-track" style={{ width: 96 }} aria-hidden="true">
                              <div className="ph-progress-fill" style={{ width: `${group.progress}%` }} />
                            </div>
                          </div>
                          <Link href={detailHref} className="ph-btn-secondary" style={{ padding: '6px 11px', fontSize: 12.5 }}>
                            {t('التفاصيل', 'View Details')}
                          </Link>
                        </div>
                      </div>

                      {/* Per-person submission rows */}
                      <ul className="ph-ws-subrows">
                        {group.assignments.map((assignment) => {
                          const pBadge = stateBadge(assignment.state, assignment.overdue, t);
                          const rowHref = `${basePath}/tasks/${encodeURIComponent(assignment.assignmentId)}`;
                          const reviewable =
                            canCreate &&
                            assignment.actionable &&
                            (assignment.state === 'submitted' || assignment.state === 'under_review') &&
                            Boolean(assignment.latestSubmissionId);
                          return (
                            <li key={assignment.assignmentId} className="ph-ws-subrow">
                              <div className="ph-ws-subrow-person">
                                {reviewable && (
                                  <input
                                    type="checkbox"
                                    checked={selectedIds.includes(assignment.assignmentId)}
                                    onChange={(e) =>
                                      setSelectedIds((prev) =>
                                        e.target.checked
                                          ? [...prev, assignment.assignmentId]
                                          : prev.filter((id) => id !== assignment.assignmentId),
                                      )
                                    }
                                    aria-label={assignment.memberName ?? assignment.assignmentId}
                                  />
                                )}
                                <PersonAvatar
                                  name={assignment.memberName ?? 'Member'}
                                  avatarUrl={assignment.memberAvatarUrl}
                                  size={22}
                                />
                                {kind !== 'member' && assignment.memberId !== null ? (
                                  <button
                                    type="button"
                                    className="ph-ws-link-btn"
                                    onClick={() => applyMemberFilter(assignment.memberId)}
                                  >
                                    {assignment.memberName ?? `Member #${assignment.memberId}`}
                                  </button>
                                ) : (
                                  <strong>{assignment.memberName ?? t('مكلّف', 'Assignee')}</strong>
                                )}
                                {assignment.memberRole && <small>{assignment.memberRole}</small>}
                              </div>
                              <div className="ph-ws-subrow-meta">
                                <span className="ph-badge" data-tone={pBadge.tone}>{pBadge.label}</span>
                                {assignment.overdue && (
                                  <span className="ph-badge" data-tone="danger">{t('متأخرة', 'Overdue')}</span>
                                )}
                                {assignment.scoreImpact !== 0 && (
                                  <span
                                    className="ph-badge"
                                    data-tone={assignment.scoreImpact > 0 ? 'success' : 'danger'}
                                    dir="ltr"
                                  >
                                    {assignment.scoreImpact > 0 ? '+' : ''}
                                    {assignment.scoreImpact} pts
                                  </span>
                                )}
                                <Link href={rowHref} className="ph-ws-open-link">
                                  {t('فتح', 'Open')}
                                </Link>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  );
                })}
              </ul>
              <div className="ph-ws-list-footer">
                {t(
                  `عرض ${visibleAssignments.length} تكليف ضمن ${visibleGroups.length} مهمة`,
                  `Showing ${visibleAssignments.length} assignments across ${visibleGroups.length} tasks`,
                )}
              </div>
            </section>
          ) : viewMode === 'folders' ? (
            /* Clean Project/Team Folders View */
            <section className="ph-ws-folders" data-testid="tasks-folders-view">
              {folderGroups.map((folder) => {
                const isOpen = openFolders[folder.key] !== false;
                return (
                  <div key={folder.key} className="ph-card ph-ws-folder">
                    <button
                      type="button"
                      className="ph-ws-folder-head"
                      onClick={() => setOpenFolders((prev) => ({ ...prev, [folder.key]: !isOpen }))}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
                        {isOpen ? <FolderOpen size={17} aria-hidden="true" /> : <Folder size={17} aria-hidden="true" />}
                        <strong>{folder.label}</strong>
                      </span>
                      <span className="ph-badge" data-tone="primary">{folder.groups.length}</span>
                    </button>
                    {isOpen && (
                      <div className="ph-ws-cards-grid">
                        {folder.groups.map((group) => renderTaskCard(group))}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          ) : (
            /* Adaptive Board View — ONLY active non-empty columns, never empty stacked wastelands */
            <section
              className="ph-ws-board"
              style={{
                gridTemplateColumns: `repeat(${Math.min(Math.max(activeBoardColumns.length, 1), 3)}, minmax(0, 1fr))`,
              }}
              data-testid="tasks-board-view"
            >
              {activeBoardColumns.map((col) => (
                <div key={col.key} className="ph-ws-board-col">
                  <div className="ph-ws-board-col-head">
                    <strong>{t(col.labelAr, col.labelEn)}</strong>
                    <span className="ph-badge" data-tone={col.tone}>{col.groups.length}</span>
                  </div>
                  <div className="ph-ws-board-col-cards">
                    {col.groups.map((group) => renderTaskCard(group))}
                  </div>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

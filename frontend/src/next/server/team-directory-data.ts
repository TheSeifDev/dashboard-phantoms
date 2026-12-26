import 'server-only';
import { getCairoDate } from '../../features/dashboard/taskContributions';
import { SAFE_MEMBER_COLUMNS } from './dashboard-data';
import { isAuthError, logServerLoaderError, restSelect, sessionToken } from './gateway';

export interface DirectoryMemberCard {
  id: number;
  fullName: string;
  role: string;
  teamId: string | null;
  teamName: string;
  track: string;
  status: 'active' | 'busy' | 'inactive';
  academicId: string | null;
  email: string | null;
  githubHandle: string | null;
  githubAvatarUrl: string | null;
  currentTaskTitle: string | null;
  currentTaskStatus: string | null;
  completedCount: number;
  inProgressCount: number;
  overdueCount: number;
  totalAssigned: number;
  progressPct: number;
  performanceScore: number;
  rank: number | null;
  attendanceCount: number;
  lastActivityCairo: string | null;
}

export interface TeamDirectorySnapshot {
  members: DirectoryMemberCard[];
  teams: Array<{ id: string; name: string }>;
  canViewPrivateFields: boolean;
  canManageTasks: boolean;
  todayCairo: string;
}

const GITHUB_HANDLE_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;

export function sanitizeGithubHandle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw
    .trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/^@/, '')
    .split(/[/?#]/)[0]
    ?.trim();
  if (!trimmed || !GITHUB_HANDLE_RE.test(trimmed)) return null;
  return trimmed;
}

export function safeGithubAvatarUrl(handle: string | null): string | null {
  if (!handle || !GITHUB_HANDLE_RE.test(handle)) return null;
  return `https://github.com/${encodeURIComponent(handle)}.png?size=96`;
}

interface RawMember {
  id: number;
  full_name: string | null;
  email: string | null;
  work_status: string | null;
  meeting_attendance: number | null;
  completion_rank: number | null;
  specialization: string | null;
  academic_number: string | null;
  academic_group: string | null;
  custom_fields: Record<string, unknown> | null;
  created_at: string | null;
}

interface RawTeam {
  id: string;
  name: string;
}

interface RawTeamMember {
  team_id: string;
  member_id: number;
  status?: string | null;
}

interface RawTask {
  id: number;
  title: string | null;
  has_deadline: boolean | null;
  deadline_date: string | null;
  tracking: Record<string, { status?: string; updated_at?: string; submitted_at?: string }> | null;
}

function safeCairoDateFromValue(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return value.trim();
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  return getCairoDate(d);
}

export async function loadTeamDirectoryData(options: {
  teamId?: string;
  canViewPrivateFields: boolean;
  canManageTasks: boolean;
}): Promise<TeamDirectorySnapshot> {
  const token = await sessionToken();
  const todayCairo = getCairoDate();
  if (!token) {
    return {
      members: [],
      teams: [],
      canViewPrivateFields: false,
      canManageTasks: false,
      todayCairo,
    };
  }

  const route = options.teamId ? `/team/${options.teamId}/members` : '/admin/members';
  const [rawMembers, rawTeams, rawTeamMembers, rawTasks] = await Promise.all([
    restSelect<RawMember>('members', SAFE_MEMBER_COLUMNS, token, {
      order: 'completion_rank.asc.nullslast,full_name.asc',
      limit: '250',
    }).catch((error) => {
      logServerLoaderError({
        route,
        loader: 'loadTeamDirectoryData',
        operation: 'rest:members',
        error,
      });
      if (isAuthError(error)) throw error;
      return [] as RawMember[];
    }),
    restSelect<RawTeam>('teams', 'id,name', token, {
      order: 'name.asc',
      limit: '100',
    }).catch((error) => {
      logServerLoaderError({
        route,
        loader: 'loadTeamDirectoryData',
        operation: 'rest:teams',
        error,
      });
      if (isAuthError(error)) throw error;
      return [] as RawTeam[];
    }),
    restSelect<RawTeamMember>('team_memberships', 'team_id,member_id,status', token, {
      limit: '500',
    }).catch((error) => {
      logServerLoaderError({
        route,
        loader: 'loadTeamDirectoryData',
        operation: 'rest:team_memberships',
        error,
      });
      if (isAuthError(error)) throw error;
      return [] as RawTeamMember[];
    }),
    restSelect<RawTask>(
      'tasks',
      'id,title,has_deadline,deadline_date,tracking',
      token,
      { order: 'created_at.desc', limit: '250' },
    ).catch((error) => {
      logServerLoaderError({
        route,
        loader: 'loadTeamDirectoryData',
        operation: 'rest:tasks',
        error,
      });
      if (isAuthError(error)) throw error;
      return [] as RawTask[];
    }),
  ]);

  const teamNameById = new Map(rawTeams.map((t) => [t.id, t.name]));
  const membershipByMember = new Map<number, { teamId: string; role: string }>();
  for (const tm of rawTeamMembers) {
    if (!membershipByMember.has(tm.member_id) || (options.teamId && tm.team_id === options.teamId)) {
      membershipByMember.set(tm.member_id, {
        teamId: tm.team_id,
        role: tm.status && tm.status !== 'active' ? tm.status : 'member',
      });
    }
  }

  const filteredMembers = options.teamId
    ? rawMembers.filter((m) =>
        rawTeamMembers.some((tm) => tm.team_id === options.teamId && tm.member_id === m.id),
      )
    : rawMembers;

  // Aggregate per-member task stats in a single pass
  const statsByMember = new Map<
    number,
    {
      completed: number;
      inProgress: number;
      overdue: number;
      total: number;
      currentTaskTitle: string | null;
      currentTaskStatus: string | null;
      lastActivityIso: string | null;
    }
  >();

  for (const task of rawTasks) {
    const tracking = task.tracking && typeof task.tracking === 'object' ? task.tracking : {};
    const deadlineCairo =
      task.has_deadline !== false ? safeCairoDateFromValue(task.deadline_date) : null;
    const isPastDeadline = Boolean(deadlineCairo && deadlineCairo < todayCairo);

    for (const [key, entry] of Object.entries(tracking)) {
      const memberId = Number(key);
      if (!Number.isFinite(memberId)) continue;
      let stat = statsByMember.get(memberId);
      if (!stat) {
        stat = {
          completed: 0,
          inProgress: 0,
          overdue: 0,
          total: 0,
          currentTaskTitle: null,
          currentTaskStatus: null,
          lastActivityIso: null,
        };
        statsByMember.set(memberId, stat);
      }
      stat.total += 1;
      const st = (entry?.status || 'not_started').toLowerCase();
      if (st === 'approved' || st === 'completed' || st === 'done') {
        stat.completed += 1;
      } else {
        stat.inProgress += 1;
        if (isPastDeadline) stat.overdue += 1;
        if (!stat.currentTaskTitle && task.title) {
          stat.currentTaskTitle = task.title;
          stat.currentTaskStatus = st;
        }
      }
      const ts = entry?.updated_at || entry?.submitted_at || null;
      if (ts && (!stat.lastActivityIso || ts > stat.lastActivityIso)) {
        stat.lastActivityIso = ts;
      }
    }
  }

  const cards: DirectoryMemberCard[] = filteredMembers.map((m) => {
    const cf = m.custom_fields && typeof m.custom_fields === 'object' ? m.custom_fields : {};
    const githubHandle = sanitizeGithubHandle(
      cf.github ?? cf.github_username ?? cf.github_handle ?? cf.githubUrl,
    );
    const membership = membershipByMember.get(m.id);
    const teamId = membership?.teamId ?? null;
    const teamName = (teamId && teamNameById.get(teamId)) || 'General Team';
    const stat = statsByMember.get(m.id) ?? {
      completed: 0,
      inProgress: 0,
      overdue: 0,
      total: 0,
      currentTaskTitle: null,
      currentTaskStatus: null,
      lastActivityIso: null,
    };

    const progressPct =
      stat.total > 0 ? Math.min(100, Math.round((stat.completed / stat.total) * 100)) : 0;
    const attendanceCount = Number(m.meeting_attendance ?? 0) || 0;
    const performanceScore = Math.max(
      0,
      Math.min(100, Math.round(progressPct * 0.7 + Math.min(attendanceCount, 15) * 2 - stat.overdue * 5)),
    );

    const rawStatus = (m.work_status || 'active').toLowerCase();
    const status: DirectoryMemberCard['status'] =
      rawStatus.includes('inactive') || rawStatus.includes('pause')
        ? 'inactive'
        : stat.inProgress >= 3
          ? 'busy'
          : 'active';

    return {
      id: m.id,
      fullName: m.full_name?.trim() || `Member #${m.id}`,
      role: membership?.role || 'member',
      teamId,
      teamName,
      track: m.specialization?.trim() || m.academic_group?.trim() || 'Core',
      status,
      academicId: options.canViewPrivateFields ? m.academic_number ?? null : null,
      email: options.canViewPrivateFields ? m.email ?? null : null,
      githubHandle,
      githubAvatarUrl: safeGithubAvatarUrl(githubHandle),
      currentTaskTitle: stat.currentTaskTitle,
      currentTaskStatus: stat.currentTaskStatus,
      completedCount: stat.completed,
      inProgressCount: stat.inProgress,
      overdueCount: stat.overdue,
      totalAssigned: stat.total,
      progressPct,
      performanceScore,
      rank: m.completion_rank ?? null,
      attendanceCount,
      lastActivityCairo: stat.lastActivityIso
        ? safeCairoDateFromValue(stat.lastActivityIso)
        : m.created_at
          ? safeCairoDateFromValue(m.created_at)
          : null,
    };
  });

  const visibleTeams = options.teamId
    ? rawTeams.filter((t) => t.id === options.teamId)
    : rawTeams;

  return {
    members: cards,
    teams: visibleTeams,
    canViewPrivateFields: options.canViewPrivateFields,
    canManageTasks: options.canManageTasks,
    todayCairo,
  };
}

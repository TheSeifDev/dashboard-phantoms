import 'server-only';
import { getCairoDate } from '../../features/dashboard/taskContributions';
import { SAFE_MEMBER_COLUMNS } from './dashboard-data';
import { GatewayError, logServerLoaderError, restSelect, rpc, sessionToken } from './gateway';
import { loadCanonicalTasks } from './tasks';
import type { ShellWorkspace } from './navigation';
import type { TaskState } from './tasks-types';

export type DirectoryTaskPreview = {
  assignmentId: string;
  taskId: string;
  title: string;
  state: TaskState;
  deadline: string | null;
  overdue: boolean;
  source: 'work' | 'legacy';
  scoreImpact: number;
};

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
  activeTasks: DirectoryTaskPreview[];
  taskScore: number;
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
  canViewRanking: boolean;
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

function safeCairoDateFromValue(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return value.trim();
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  return getCairoDate(d);
}

function directoryPerformanceRanks(value: unknown): Map<number, { score: number; rank: number }> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Performance ranking response is malformed.');
  }
  const rows = (value as Record<string, unknown>).ranking;
  if (!Array.isArray(rows)) throw new Error('Performance ranking response is malformed.');
  const result = new Map<number, { score: number; rank: number }>();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error('Performance ranking row is malformed.');
    }
    const item = row as Record<string, unknown>;
    const memberId = Number(item.memberId ?? item.member_id);
    const score = Number(item.score);
    const rank = Number(item.rank);
    if (!Number.isSafeInteger(memberId) || !Number.isSafeInteger(score) || !Number.isSafeInteger(rank) || rank < 1 || result.has(memberId)) {
      throw new Error('Performance ranking row is invalid.');
    }
    result.set(memberId, { score, rank });
  }
  return result;
}

export async function loadTeamDirectoryData(options: {
  workspace: ShellWorkspace;
  teamId?: string;
  canViewPrivateFields: boolean;
  canManageTasks: boolean;
  canViewRanking: boolean;
}): Promise<TeamDirectorySnapshot> {
  const token = await sessionToken();
  const todayCairo = getCairoDate();
  if (!token) throw new GatewayError(401);

  const route = options.teamId ? `/team/${options.teamId}/members` : '/admin/members';
  const [rawMembers, rawTeams, rawTeamMembers, canonicalTasks, rankingResponse] = await Promise.all([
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
      throw error;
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
      throw error;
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
      throw error;
    }),
    options.canManageTasks ? loadCanonicalTasks(options.workspace, { route }) : Promise.resolve(null),
    options.canViewRanking
      ? rpc('work_performance_ranking_v2', {
          p_workspace: options.teamId ? 'team' : 'admin',
          p_team: options.teamId ?? null,
        }, token)
      : Promise.resolve(null),
  ]);
  const performanceByMember = options.canViewRanking
    ? directoryPerformanceRanks(rankingResponse)
    : new Map<number, { score: number; rank: number }>();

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

  // Aggregate the same canonical assignments used by Tasks and Dashboard.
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
      activeTasks: DirectoryTaskPreview[];
    }
  >();

  for (const item of canonicalTasks?.items ?? []) {
    const memberId = item.memberId;
    if (memberId === null) continue;
    let stat = statsByMember.get(memberId);
    if (!stat) {
      stat = {
        completed: 0, inProgress: 0, overdue: 0, total: 0,
        currentTaskTitle: null, currentTaskStatus: null, lastActivityIso: null,
        activeTasks: [],
      };
      statsByMember.set(memberId, stat);
    }
    stat.total += 1;
    if (item.state === 'approved') stat.completed += 1;
    else if (item.state !== 'rejected' && item.state !== 'cancelled') {
      stat.inProgress += 1;
      if (item.overdue) stat.overdue += 1;
      if (!stat.currentTaskTitle) {
        stat.currentTaskTitle = item.title;
        stat.currentTaskStatus = item.state;
      }
      stat.activeTasks.push({
        assignmentId: item.assignmentId,
        taskId: item.taskId,
        title: item.title,
        state: item.state,
        deadline: item.deadline,
        overdue: item.overdue,
        source: item.source,
        scoreImpact: item.scoreImpact,
      });
    }
    const timestamp = item.taskUpdatedAt ?? item.updatedAt ?? item.createdAt;
    if (timestamp && (!stat.lastActivityIso || timestamp > stat.lastActivityIso)) stat.lastActivityIso = timestamp;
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
      activeTasks: [],
    };

    const progressPct =
      stat.total > 0 ? Math.min(100, Math.round((stat.completed / stat.total) * 100)) : 0;
    const attendanceCount = Number(m.meeting_attendance ?? 0) || 0;
    const performance = performanceByMember.get(m.id);
    const performanceScore = performance?.score ?? 0;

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
      activeTasks: stat.activeTasks.slice(0, 4),
      taskScore: performanceScore,
      completedCount: stat.completed,
      inProgressCount: stat.inProgress,
      overdueCount: stat.overdue,
      totalAssigned: stat.total,
      progressPct,
      performanceScore,
      rank: performance?.rank ?? null,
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
    canViewRanking: options.canViewRanking,
    todayCairo,
  };
}

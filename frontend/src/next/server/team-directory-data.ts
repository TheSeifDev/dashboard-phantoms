import 'server-only';
import { getCairoDate } from '../../features/dashboard/taskContributions';
import { SAFE_MEMBER_COLUMNS } from './dashboard-data';
import { restSelect, sessionToken } from './gateway';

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
  role?: string | null;
}

interface RawTask {
  id: number;
  title: string | null;
  status: string | null;
  deadline: string | null;
  tracking: Record<string, { status?: string; updated_at?: string; submitted_at?: string }> | null;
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

  const [rawMembers, rawTeams, rawTeamMembers, rawTasks] = await Promise.all([
    restSelect<RawMember>(
      token,
      'members',
      `select=${SAFE_MEMBER_COLUMNS}&order=completion_rank.asc.nullslast,full_name.asc&limit=250`,
    ).catch(() => []),
    restSelect<RawTeam>(token, 'teams', 'select=id,name&order=name.asc&limit=100').catch(() => []),
    restSelect<RawTeamMember>(token, 'team_members', 'select=team_id,member_id,role&limit=500').catch(
      () => [],
    ),
    restSelect<RawTask>(
      token,
      'tasks',
      'select=id,title,status,deadline,tracking&order=created_at.desc&limit=250',
    ).catch(() => []),
  ]);

  const teamNameById = new Map(rawTeams.map((t) => [t.id, t.name]));
  const membershipByMember = new Map<number, { teamId: string; role: string }>();
  for (const tm of rawTeamMembers) {
    if (!membershipByMember.has(tm.member_id) || (options.teamId && tm.team_id === options.teamId)) {
      membershipByMember.set(tm.member_id, {
        teamId: tm.team_id,
        role: tm.role || 'member',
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
    const deadlineCairo = task.deadline ? getCairoDate(new Date(task.deadline)) : null;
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
        ? getCairoDate(new Date(stat.lastActivityIso))
        : m.created_at
          ? getCairoDate(new Date(m.created_at))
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

import type { AdminPermission, AdminPermissions, TeamAccessEntry, TeamPermission } from '../../types/db';

export type TeamConsoleTab =
  | 'overview' | 'tasks' | 'agile' | 'evaluations' | 'plan' | 'references' | 'projects'
  | 'leadership' | 'members' | 'customize' | 'settings';

export type TeamConsoleAccess = {
  team: TeamAccessEntry | null;
  isOwner: boolean;
  isAdmin: boolean;
  globalPermissions?: Partial<AdminPermissions> | null;
};

const GLOBAL_PERMISSION_FOR_TEAM: Partial<Record<TeamPermission, AdminPermission>> = {
  dashboard: 'dashboard',
  members: 'members',
  tasks: 'tasks',
  ranking: 'ranking',
  notes: 'notes',
  announcements: 'announcements',
  whatsapp: 'whatsapp',
  ai_assistant: 'ai_assistant',
  team_projects: 'dashboard',
  team_performance: 'dashboard',
};

export function canAccessTeamFeature(feature: TeamPermission, access: TeamConsoleAccess): boolean {
  if (access.isOwner) return true;
  if (access.team?.role && access.team.permissions[feature] === true) return true;
  if (!access.isAdmin) return false;
  const globalFeature = GLOBAL_PERMISSION_FOR_TEAM[feature];
  return globalFeature !== undefined && access.globalPermissions?.[globalFeature] === true;
}

export function canAccessTeamConsoleTab(tab: TeamConsoleTab, access: TeamConsoleAccess): boolean {
  if (tab === 'leadership' || tab === 'customize' || tab === 'settings') return access.isOwner;
  if (tab === 'members') return canAccessTeamFeature('members', access);
  if (tab === 'overview' || tab === 'references') return canAccessTeamFeature('dashboard', access);
  if (tab === 'tasks') return canAccessTeamFeature('tasks', access);
  // Agile + Timeline are project-domain views; ordinary team tasks stay in Tasks.
  if (tab === 'agile') return canAccessTeamFeature('team_projects', access);
  if (tab === 'evaluations') return canAccessTeamFeature('ranking', access);
  if (tab === 'plan') return canAccessTeamFeature('team_performance', access);
  if (tab === 'projects') return canAccessTeamFeature('team_projects', access);
  return false;
}

/** Keep a requested query-string deep link intact until trusted access arrives. */
export function resolveTeamConsoleTab(
  requested: string | null,
  allowedTabs: readonly TeamConsoleTab[] | null,
): TeamConsoleTab | null {
  if (allowedTabs === null) return null;
  if (requested && allowedTabs.includes(requested as TeamConsoleTab)) return requested as TeamConsoleTab;
  return allowedTabs[0] ?? 'overview';
}

type WorkspaceAccess = {
  is_admin?: boolean;
  is_team_admin?: boolean;
  teams?: TeamAccessEntry[];
};

/** Global access always keeps its original workspace. Team access is separate. */
export function managerDestination(access: WorkspaceAccess | null | undefined): '/admin' | '/team' | null {
  if (access?.is_admin === true) return '/admin';
  // A team-admin flag is only a projection; require a verified active seat.
  if (authorizedTeamEntries(access).length > 0) return '/admin';
  return null;
}

/** Global administrators may explicitly open a team using their global feature
 * permissions; this never changes their landing page or creates a team seat. */
export function workspaceTeamEntries(access: WorkspaceAccess | null | undefined): TeamAccessEntry[] {
  if (access?.is_admin !== true) return authorizedTeamEntries(access);
  if (!Array.isArray(access.teams)) return [];
  return access.teams.filter((team) => (
    typeof team.team_id === 'string' && team.team_id.length > 0 && team.role === null
    && typeof team.permissions === 'object' && team.permissions !== null
  ));
}

export function authorizedTeamEntries(access: WorkspaceAccess | null | undefined): TeamAccessEntry[] {
  // A Head/Monitor also reports is_admin=true (management shell), so the seat
  // list must come from the entries' own role, never from that flag.
  if (access?.is_team_admin !== true || !Array.isArray(access.teams)) return [];
  return access.teams.filter((team) => (
    typeof team.team_id === 'string' && team.team_id.length > 0
    && (team.role === 'head' || team.role === 'monitor')
    && typeof team.permissions === 'object' && team.permissions !== null
  ));
}

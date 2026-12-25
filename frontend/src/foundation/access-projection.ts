import type { Principal, TeamSeat } from '../../../packages/domain/src/workspaces.ts';
import type { PermissionKey } from '../../../packages/domain/src/identity.ts';
import type { AdminAccess } from '../types/db.ts';

const permissionMap = {
  dashboard: 'dashboard',
  members: 'members',
  tasks: 'tasks',
  ranking: 'performance',
  notes: 'communications',
  announcements: 'communications',
  whatsapp: 'communications',
  ai_assistant: 'dashboard',
  web_projects: 'projects',
} as const satisfies Record<keyof NonNullable<AdminAccess['permissions']>, PermissionKey>;

/** Projection for navigation only. Never pass its result to server authorization. */
export function projectLegacyAccess(userId: string, memberId: number | null, access: AdminAccess): Principal {
  const permissions = (Object.entries(access.permissions) as Array<[keyof typeof permissionMap, boolean]>)
    .filter(([, granted]) => granted === true)
    .map(([key]) => permissionMap[key]);
  const teamSeats: TeamSeat[] = access.teams
    .filter((team) => team.role === 'head' || team.role === 'monitor')
    .map((team) => ({
      teamId: team.team_id,
      role: team.role as TeamSeat['role'],
      active: true,
      permissions: (Object.entries(team.permissions) as Array<[keyof typeof permissionMap, boolean]>)
        .filter(([key, granted]) => key in permissionMap && granted === true)
        .map(([key]) => permissionMap[key]),
    }));
  return {
    userId,
    memberId,
    globalRole: access.is_owner ? 'owner' : access.role === 'admin' ? 'admin' : null,
    globalPermissions: [...new Set(permissions)],
    teamSeats,
  };
}


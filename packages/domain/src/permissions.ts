import type { IdentityContext, PermissionKey, Role, TeamId, WorkspaceKind } from './identity.ts';

const ADMIN_ROLES: readonly Role[] = ['owner', 'admin'];
const TEAM_ROLES: readonly Role[] = ['owner', 'admin', 'head', 'monitor'];

export function hasRole(identity: IdentityContext, role: Role): boolean {
  return identity.roles.includes(role);
}

export function isGlobalAdministrator(identity: IdentityContext): boolean {
  return identity.roles.some((role) => ADMIN_ROLES.includes(role));
}

export function isTeamOperator(identity: IdentityContext): boolean {
  return identity.roles.some((role) => TEAM_ROLES.includes(role));
}

export function hasPermission(
  identity: IdentityContext,
  workspace: WorkspaceKind,
  permission: PermissionKey,
  teamId?: TeamId,
): boolean {
  if (hasRole(identity, 'owner')) return true;

  return identity.workspaces.some((access) => (
    access.workspace === workspace
    && access.permissions.includes(permission)
    && (workspace !== 'team' || access.teamId === teamId)
  ));
}

export function canAccessWorkspace(
  identity: IdentityContext,
  workspace: WorkspaceKind,
  teamId?: TeamId,
): boolean {
  if (hasRole(identity, 'owner')) return true;
  if (workspace === 'member') return identity.memberId !== null;
  if (workspace === 'admin') return isGlobalAdministrator(identity);
  return isTeamOperator(identity) && identity.workspaces.some((access) => (
    access.workspace === 'team' && access.teamId === teamId
  ));
}

export function normalizeIdentityContext(value: IdentityContext): IdentityContext {
  return {
    ...value,
    roles: [...new Set(value.roles)],
    workspaces: value.workspaces.map((access) => ({
      ...access,
      permissions: [...new Set(access.permissions)],
    })),
  };
}


export type UserId = string;
export type MemberId = number;
export type TeamId = string;

export type Role = 'owner' | 'admin' | 'head' | 'monitor' | 'member';

export type WorkspaceKind = 'member' | 'team' | 'admin';

export type PermissionKey =
  | 'dashboard'
  | 'members'
  | 'tasks'
  | 'performance'
  | 'communications'
  | 'projects'
  | 'icpc'
  | 'calendar'
  | 'settings'
  | 'identity_governance';

export interface WorkspaceAccess {
  workspace: WorkspaceKind;
  teamId?: TeamId;
  permissions: readonly PermissionKey[];
}

export interface IdentityContext {
  userId: UserId;
  memberId: MemberId | null;
  roles: readonly Role[];
  workspaces: readonly WorkspaceAccess[];
}


import type { MemberId, PermissionKey, Role, TeamId, UserId, WorkspaceKind } from './identity.ts';

export interface TeamSeat {
  teamId: TeamId;
  role: 'head' | 'monitor';
  permissions: readonly PermissionKey[];
  active: boolean;
}

/** Canonical projection of a server-verified principal, never browser storage. */
export interface Principal {
  userId: UserId;
  memberId: MemberId | null;
  globalRole: 'owner' | 'admin' | null;
  globalPermissions: readonly PermissionKey[];
  teamSeats: readonly TeamSeat[];
}

export interface WorkspaceRef {
  kind: WorkspaceKind;
  teamId?: TeamId;
}

export interface WorkspaceOption extends WorkspaceRef {
  role: Role;
  permissions: readonly PermissionKey[];
}

export const MEMBER_PERMISSIONS: readonly PermissionKey[] = [
  'dashboard', 'tasks', 'performance', 'communications', 'projects', 'icpc', 'calendar', 'settings',
];

export function availableWorkspaces(principal: Principal): WorkspaceOption[] {
  const options: WorkspaceOption[] = [];
  if (principal.memberId !== null) {
    options.push({ kind: 'member', role: 'member', permissions: MEMBER_PERMISSIONS });
  }
  if (principal.globalRole) {
    options.push({ kind: 'admin', role: principal.globalRole, permissions: principal.globalPermissions });
  }
  const seen = new Set<string>();
  for (const seat of principal.teamSeats) {
    if (!seat.active || !seat.teamId || seen.has(seat.teamId)) continue;
    seen.add(seat.teamId);
    options.push({ kind: 'team', teamId: seat.teamId, role: seat.role, permissions: seat.permissions });
  }
  return options;
}

export function sameWorkspace(left: WorkspaceRef, right: WorkspaceRef): boolean {
  return left.kind === right.kind && (left.kind !== 'team' || left.teamId === right.teamId);
}

export function selectWorkspace(principal: Principal, requested: WorkspaceRef): WorkspaceOption | null {
  return availableWorkspaces(principal).find((option) => sameWorkspace(option, requested)) ?? null;
}

export function defaultWorkspace(principal: Principal): WorkspaceOption | null {
  const options = availableWorkspaces(principal);
  return options.find((option) => option.kind === 'member') ?? options[0] ?? null;
}


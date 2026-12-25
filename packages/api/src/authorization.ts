import type { PermissionKey } from '../../domain/src/identity.ts';
import { selectWorkspace } from '../../domain/src/workspaces.ts';
import type { Principal, WorkspaceRef } from '../../domain/src/workspaces.ts';
import { DomainError } from './errors.ts';

export interface AuthorizationRequest {
  sessionId: string;
  workspace: WorkspaceRef;
  permission: PermissionKey;
  resourceTeamId?: string;
  resourceMemberId?: number;
}

/** Implemented by trusted server code. It must verify Auth and load current grants. */
export interface TrustedIdentityResolver {
  resolve(sessionId: string): Promise<Principal | null>;
}

export async function authorizeCommand(resolver: TrustedIdentityResolver, request: AuthorizationRequest): Promise<Principal> {
  const principal = await resolver.resolve(request.sessionId);
  if (!principal) throw new DomainError({ code: 'UNAUTHENTICATED', message: 'Session is not active.' });
  const access = selectWorkspace(principal, request.workspace);
  if (!access) throw new DomainError({ code: 'FORBIDDEN', message: 'Workspace access denied.' });
  if (request.workspace.kind === 'team' && request.resourceTeamId !== request.workspace.teamId) {
    throw new DomainError({ code: 'FORBIDDEN', message: 'Team scope mismatch.' });
  }
  if (request.workspace.kind === 'member' && request.resourceMemberId !== principal.memberId) {
    throw new DomainError({ code: 'FORBIDDEN', message: 'Member scope mismatch.' });
  }
  if (request.workspace.kind !== 'admin' && request.permission === 'identity_governance') {
    throw new DomainError({ code: 'FORBIDDEN', message: 'Governance requires the Admin workspace.' });
  }
  if (access.role !== 'owner' && !access.permissions.includes(request.permission)) {
    throw new DomainError({ code: 'FORBIDDEN', message: 'Permission denied.' });
  }
  return principal;
}


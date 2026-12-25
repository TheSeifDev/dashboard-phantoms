import type { Principal, TeamSeat } from '../../domain/src/workspaces.ts';
import type { PermissionKey } from '../../domain/src/identity.ts';
import type { TrustedIdentityResolver } from './authorization.ts';

type LegacyPermission = 'dashboard' | 'members' | 'tasks' | 'ranking' | 'notes' | 'announcements' | 'whatsapp' | 'ai_assistant' | 'web_projects';
const translation: Record<LegacyPermission, PermissionKey> = {
  dashboard: 'dashboard', members: 'members', tasks: 'tasks', ranking: 'performance',
  notes: 'communications', announcements: 'communications', whatsapp: 'communications',
  ai_assistant: 'dashboard', web_projects: 'projects',
};
const permissionKeys = new Set(Object.keys(translation));

export interface VerifiedAuthUser { id: string }
export interface LegacyAccessResult {
  is_owner?: boolean;
  role?: 'owner' | 'admin' | null;
  permissions?: Record<string, unknown>;
  teams?: Array<{ team_id?: string; role?: 'head' | 'monitor' | null; permissions?: Record<string, unknown> }>;
}
export interface MemberBindingResult { member_id?: number; active?: boolean }

/** The implementation must use Supabase Auth getUser(token), not decode JWT alone. */
export interface SupabaseIdentityGateway {
  getUser(accessToken: string): Promise<VerifiedAuthUser | null>;
  isSessionLive(sessionId: string, userId: string): Promise<boolean>;
  getAdminAccess(accessToken: string): Promise<LegacyAccessResult>;
  getMemberAccess(accessToken: string): Promise<MemberBindingResult | null>;
}

function verifiedSessionId(token: string): string | null {
  const segment = token.split('.')[1];
  if (!segment) return null;
  try {
    const claims = JSON.parse(atob(segment.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
    return typeof claims.session_id === 'string' && claims.session_id.length > 0 ? claims.session_id : null;
  } catch { return null; }
}

function grants(value: Record<string, unknown> | undefined): PermissionKey[] {
  return [...new Set(Object.entries(value ?? {})
    .filter(([key, enabled]) => permissionKeys.has(key) && enabled === true)
    .map(([key]) => translation[key as LegacyPermission]))];
}

/** Server-only resolver. A null result fails closed at authorizeCommand. */
export class SupabaseIdentityResolver implements TrustedIdentityResolver {
  private readonly gateway: SupabaseIdentityGateway;

  constructor(gateway: SupabaseIdentityGateway) { this.gateway = gateway; }

  async resolve(accessToken: string): Promise<Principal | null> {
    if (!accessToken) return null;
    try {
      const user = await this.gateway.getUser(accessToken);
      if (!user?.id) return null;
      const sessionId = verifiedSessionId(accessToken);
      if (!sessionId || !(await this.gateway.isSessionLive(sessionId, user.id))) return null;
      const access = await this.gateway.getAdminAccess(accessToken);
      const member = await this.gateway.getMemberAccess(accessToken);
      const teamSeats: TeamSeat[] = (access.teams ?? [])
        .filter((team) => Boolean(team.team_id) && (team.role === 'head' || team.role === 'monitor'))
        .map((team) => ({ teamId: team.team_id!, role: team.role as 'head' | 'monitor', permissions: grants(team.permissions), active: true }));
      return {
        userId: user.id,
        memberId: member?.active === true && Number.isSafeInteger(member.member_id) && (member.member_id ?? 0) > 0
          ? member.member_id! : null,
        globalRole: access.is_owner === true && access.role === 'owner' ? 'owner' : access.role === 'admin' ? 'admin' : null,
        globalPermissions: grants(access.permissions),
        teamSeats,
      };
    } catch { return null; }
  }
}


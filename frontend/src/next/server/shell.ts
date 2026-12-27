import 'server-only';
import { cache } from 'react';
import { GatewayError, getMemberPasswordAccess, rawSessionToken, rpc } from './gateway';
import { loadAccountIdentity, type AccountIdentitySnapshot } from './profile-data';
import { shellWorkspaces, workspaceLandingHref, type ShellWorkspace } from './navigation';

export type ShellData = {
  workspaces: ShellWorkspace[];
  email: string | null;
  memberId: number | null;
  identity: AccountIdentitySnapshot;
  role: string;
  defaultHref: string;
};

export const shellData = cache(async (): Promise<ShellData | null> => {
  try {
    const token = await rawSessionToken();
    if (!token) return null;
    const [member, access] = (await Promise.all([
      getMemberPasswordAccess(token),
      rpc('get_admin_access', {}, token),
    ])) as [
      { active?: boolean; email?: string; member_id?: number; must_change_password?: boolean } | null,
      Parameters<typeof shellWorkspaces>[1],
    ];
    if (member?.must_change_password) return null;
    const workspaces = shellWorkspaces(member?.active === true, access ?? {});
    if (!workspaces.length) return null;
    const primary = workspaces[0];
    const email = member?.email ?? null;
    const memberId = typeof member?.member_id === 'number' ? member.member_id : null;
    const identity = await loadAccountIdentity(memberId, email);
    return {
      workspaces,
      email,
      memberId,
      identity,
      role: access?.role ?? (member?.active ? 'member' : 'guest'),
      defaultHref: workspaceLandingHref(primary),
    };
  } catch (error) {
    if (error instanceof GatewayError && (error.status === 401 || error.status === 403)) {
      return null;
    }
    throw error;
  }
});

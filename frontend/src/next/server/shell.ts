import 'server-only';
import { GatewayError, rpc, sessionToken } from './gateway';
import { shellWorkspaces, workspaceLandingHref, type ShellWorkspace } from './navigation';

export type ShellData = {
  workspaces: ShellWorkspace[];
  email: string | null;
  memberId: number | null;
  role: string;
  defaultHref: string;
};

export async function shellData(): Promise<ShellData | null> {
  try {
    const token = await sessionToken();
    const member = (await rpc('get_member_password_access', {}, token)) as {
      active?: boolean;
      email?: string;
      member_id?: number;
    } | null;
    const access = (await rpc('get_admin_access', {}, token)) as Parameters<
      typeof shellWorkspaces
    >[1];
    const workspaces = shellWorkspaces(member?.active === true, access ?? {});
    if (!workspaces.length) return null;
    const primary = workspaces[0];
    return {
      workspaces,
      email: member?.email ?? null,
      memberId: typeof member?.member_id === 'number' ? member.member_id : null,
      role: access?.role ?? (member?.active ? 'member' : 'guest'),
      defaultHref: workspaceLandingHref(primary),
    };
  } catch (error) {
    if (error instanceof GatewayError && (error.status === 401 || error.status === 403)) {
      return null;
    }
    throw error;
  }
}

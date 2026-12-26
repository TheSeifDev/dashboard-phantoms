import 'server-only';
import { GatewayError, rpc, sessionToken } from './task-gateway';
import { shellWorkspaces } from './workspace-navigation';

export async function shellData() {
  try {
    const token = await sessionToken();
    const member = await rpc('get_member_password_access', {}, token) as { active?: boolean; email?: string } | null;
    const access = await rpc('get_admin_access', {}, token) as Parameters<typeof shellWorkspaces>[1];
    return { workspaces: shellWorkspaces(member?.active === true, access), email: member?.email ?? null };
  } catch (error) {
    if (error instanceof GatewayError && error.status === 401) return null;
    throw error;
  }
}

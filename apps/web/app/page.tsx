import { GatewayError, rpc, sessionToken, uuid } from '../lib/task-gateway';
import { SignOut } from '../lib/sign-out';
export default async function Home() {
  try {
    const token = await sessionToken();
    const member = await rpc('get_member_password_access', {}, token) as { active?: boolean } | null;
    const access = await rpc('get_admin_access', {}, token) as {
      role?: string; permissions?: { tasks?: boolean };
      teams?: Array<{ team_id: string; name: string; role: string | null; permissions?: { tasks?: boolean } }>;
    };
    return <main className="work-page"><h1>PHANTOMS Tasks</h1>
      <nav aria-label="Task workspaces"><ul>
        {member?.active && <><li><a href="/member/tasks">Member Portal</a></li>
          <li><a href="/member/notifications">My notifications</a></li></>}
        {(access.role === 'owner' || (access.role === 'admin' && access.permissions?.tasks)) &&
          <li><a href="/admin/tasks">Admin Workspace</a></li>}
        {access.teams?.filter(t => uuid.test(t.team_id) && (t.role === 'head' || t.role === 'monitor') && t.permissions?.tasks)
          .map(t => <li key={t.team_id}><a href={`/team/${t.team_id}/tasks`}>{t.name} Team Console</a></li>)}
      </ul></nav><SignOut /></main>;
  } catch (error) {
    if (error instanceof GatewayError && error.status === 401) return <main><h1>PHANTOMS Tasks</h1><a href="/login">Sign in</a></main>;
    throw error;
  }
}

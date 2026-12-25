import 'server-only';
import { GatewayError, rpc, uuid } from './task-gateway';

/** Narrow user-token writes. The existing project RLS policies remain authoritative. */
export async function saveProjectRecord(projectId: string, token: string, table: 'web_project_milestones' | 'web_resources',
  id: string | null, fields: Record<string, unknown>) {
  if (!uuid.test(projectId) || (id && !uuid.test(id))) throw new GatewayError(400);
  if (await rpc('web_is_project_lead', { p_project_id: projectId }, token) !== true) throw new GatewayError(403);
  const base = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_ANON_KEY;
  if (!base || !key) throw new GatewayError(503);
  const headers = { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  let payload = { ...fields };
  if (!id) {
    const userResponse = await fetch(`${base}/auth/v1/user`, { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) });
    const user = await userResponse.json().catch(() => null) as { id?: string } | null;
    if (!userResponse.ok || !user?.id || !uuid.test(user.id)) throw new GatewayError(401);
    payload = { ...payload, project_id: projectId, created_by_auth_user_id: user.id,
      ...(table === 'web_resources' ? { scope_id: projectId } : {}) };
  }
  const query = id ? `?id=eq.${id}&project_id=eq.${projectId}` : '';
  const response = await fetch(`${base}/rest/v1/${table}${query}`, {
    method: id ? 'PATCH' : 'POST', headers, cache: 'no-store', body: JSON.stringify(payload), signal: AbortSignal.timeout(15000),
  });
  const rows = await response.json().catch(() => null) as unknown;
  if (!response.ok || !Array.isArray(rows) || rows.length !== 1) throw new GatewayError(response.status === 403 ? 403 : 400);
}

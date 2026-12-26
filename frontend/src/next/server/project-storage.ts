import 'server-only';
import { GatewayError, rpc, supabaseConfig, uuid } from './gateway';

export async function saveProjectRecord(
  projectId: string,
  token: string,
  table:
    | 'web_project_milestones'
    | 'web_resources'
    | 'web_project_integrations'
    | 'web_project_deliverables'
    | 'web_project_milestone_dependencies'
    | 'web_project_tasks',
  id: string | null,
  fields: Record<string, unknown>,
) {
  if (!uuid.test(projectId) || (id && !uuid.test(id))) throw new GatewayError(400);
  if ((await rpc('web_is_project_lead', { p_project_id: projectId }, token)) !== true) {
    throw new GatewayError(403);
  }
  const { base, key } = supabaseConfig();
  const headers = {
    apikey: key,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };
  let payload = { ...fields };
  if (!id) {
    const userResponse = await fetch(`${base}/auth/v1/user`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    const user = (await userResponse.json().catch(() => null)) as { id?: string } | null;
    if (!userResponse.ok || !user?.id || !uuid.test(user.id)) throw new GatewayError(401);
    payload = {
      ...payload,
      project_id: projectId,
      created_by_auth_user_id: user.id,
      ...(table === 'web_resources' ? { scope_id: projectId } : {}),
    };
  }
  const query = id ? `?id=eq.${id}&project_id=eq.${projectId}` : '';
  const response = await fetch(`${base}/rest/v1/${table}${query}`, {
    method: id ? 'PATCH' : 'POST',
    headers,
    cache: 'no-store',
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  const rows = (await response.json().catch(() => null)) as unknown;
  if (!response.ok || !Array.isArray(rows) || rows.length !== 1) {
    throw new GatewayError(response.status === 403 ? 403 : 400);
  }
}

export async function assignProjectTask(
  projectId: string,
  taskId: string,
  memberId: number,
  token: string,
) {
  if (
    !uuid.test(projectId) ||
    !uuid.test(taskId) ||
    !Number.isSafeInteger(memberId) ||
    memberId <= 0 ||
    (await rpc('web_is_project_lead', { p_project_id: projectId }, token)) !== true
  ) {
    throw new GatewayError(403);
  }
  const { base, key } = supabaseConfig();
  const headers = {
    apikey: key,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };
  const userResponse = await fetch(`${base}/auth/v1/user`, {
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  const user = (await userResponse.json().catch(() => null)) as { id?: string } | null;
  if (!userResponse.ok || !user?.id || !uuid.test(user.id)) throw new GatewayError(401);
  const response = await fetch(`${base}/rest/v1/web_project_task_assignees`, {
    method: 'POST',
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      project_id: projectId,
      task_id: taskId,
      member_id: memberId,
      assigned_by_auth_user_id: user.id,
      is_primary: true,
    }),
  });
  const result = (await response.json().catch(() => null)) as unknown;
  if (!response.ok || !Array.isArray(result) || result.length !== 1) {
    throw new GatewayError(response.status === 403 ? 403 : 400);
  }
}

export async function submitProjectDeliverable(
  projectId: string,
  token: string,
  id: string | null,
  fields: Record<string, unknown>,
) {
  if (!uuid.test(projectId) || (id && !uuid.test(id))) throw new GatewayError(400);
  const member = await rpc('web_current_member_id', {}, token);
  if (
    typeof member !== 'number' ||
    (await rpc('web_is_project_contributor', { p_project_id: projectId }, token)) !== true
  ) {
    throw new GatewayError(403);
  }
  const { base, key } = supabaseConfig();
  const query = id
    ? `?id=eq.${id}&project_id=eq.${projectId}&submitted_by_member_id=eq.${member}`
    : '';
  const response = await fetch(`${base}/rest/v1/web_project_deliverables${query}`, {
    method: id ? 'PATCH' : 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
    headers: {
      apikey: key,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify({
      ...fields,
      status: 'submitted',
      submitted_at: new Date().toISOString(),
      ...(id
        ? { reviewed_by_auth_user_id: null, reviewed_at: null, review_notes: '' }
        : { project_id: projectId, submitted_by_member_id: member }),
    }),
  });
  const result = (await response.json().catch(() => null)) as unknown;
  if (!response.ok || !Array.isArray(result) || result.length !== 1) {
    throw new GatewayError(response.status === 403 ? 403 : 400);
  }
}

import { failure, GatewayError, requireSameOrigin, rpc, sessionToken, uuid, workspaceFromPath } from '../../../../lib/task-gateway';
import { safeHttpUrl } from '../../../../../../packages/domain/src/safe-url';
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const key = request.headers.get('idempotency-key') ?? '';
    if (!uuid.test(key)) throw new GatewayError(400);
    const input = await request.json() as { workspace?: { kind: string; teamId?: string }; payload?: Record<string, unknown> };
    if (!input.workspace || !input.payload || !['create','start','submit','review'].includes(String(input.payload.action))) throw new GatewayError(400);
    if (input.payload.action === 'submit' && input.payload.url != null && input.payload.url !== '' &&
      (typeof input.payload.url !== 'string' || !safeHttpUrl(input.payload.url))) throw new GatewayError(400);
    const workspace = workspaceFromPath(input.workspace.kind, input.workspace.teamId);
    const result = await rpc('work_task_command', { p_request_id: key, p_workspace: workspace.kind,
      p_team: workspace.teamId ?? (input.payload.action === 'create' && workspace.kind === 'admin' ? input.payload.teamId ?? null : null),
      p_payload: input.payload }, await sessionToken());
    return Response.json(result);
  } catch (error) { return failure(error); }
}

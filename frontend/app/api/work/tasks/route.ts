import { safeHttpUrl } from '../../../../../packages/domain/src/safe-url.ts';
import {
  failure,
  GatewayError,
  requireSameOrigin,
  rpc,
  sessionToken,
  uuid,
  workspaceFromPath,
} from '../../../../src/next/server/gateway';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const key = request.headers.get('idempotency-key') ?? '';
    if (!uuid.test(key)) throw new GatewayError(400, 'Missing valid idempotency key.');
    const input = (await request.json()) as {
      workspace?: { kind: string; teamId?: string };
      payload?: Record<string, unknown>;
    };
    if (
      !input.workspace ||
      !input.payload ||
      !['create', 'start', 'submit', 'review'].includes(String(input.payload.action))
    ) {
      throw new GatewayError(400);
    }
    if (
      input.payload.action === 'submit' &&
      input.payload.url != null &&
      input.payload.url !== '' &&
      (typeof input.payload.url !== 'string' || !safeHttpUrl(input.payload.url))
    ) {
      throw new GatewayError(400, 'Submission link must be a valid http(s) URL.');
    }
    const workspace = workspaceFromPath(input.workspace.kind, input.workspace.teamId);
    const result = await rpc(
      'work_task_command',
      {
        p_request_id: key,
        p_workspace: workspace.kind,
        p_team:
          workspace.teamId ??
          (input.payload.action === 'create' && workspace.kind === 'admin'
            ? (input.payload.teamId ?? null)
            : null),
        p_payload: input.payload,
      },
      await sessionToken(),
    );
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

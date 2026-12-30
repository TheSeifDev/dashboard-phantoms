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
      !['create', 'start', 'submit', 'start_review', 'review', 'reject', 'review_note', 'adjust_score'].includes(
        String(input.payload.action),
      )
    ) {
      throw new GatewayError(400);
    }
    if (
      input.payload.action === 'review_note' &&
      (typeof input.payload.note !== 'string' || input.payload.note.trim().length < 1 || input.payload.note.length > 1000)
    ) {
      throw new GatewayError(400, 'Review note must be between 1 and 1000 characters.');
    }
    if (input.payload.action === 'adjust_score') {
      const kind = input.payload.kind;
      const pts = Number(input.payload.points);
      const reason = typeof input.payload.reason === 'string' ? input.payload.reason.trim() : '';
      if (
        (kind !== 'bonus' && kind !== 'minus') ||
        !Number.isInteger(pts) ||
        pts < 1 ||
        pts > 50 ||
        reason.length < 1 ||
        reason.length > 1000
      ) {
        throw new GatewayError(400, 'Bonus/minus adjustments require 1–50 points and a clear reason.');
      }
    }
    if (
      input.payload.action === 'submit' &&
      input.payload.url != null &&
      input.payload.url !== '' &&
      (typeof input.payload.url !== 'string' || !safeHttpUrl(input.payload.url))
    ) {
      throw new GatewayError(400, 'Submission link must be a valid http(s) URL.');
    }
    if (
      input.payload.action === 'create' &&
      input.payload.teamId != null &&
      (typeof input.payload.teamId !== 'string' || !uuid.test(input.payload.teamId))
    ) {
      throw new GatewayError(400, 'Invalid task team.');
    }
    const workspace = workspaceFromPath(input.workspace.kind, input.workspace.teamId);
    const payload = { ...input.payload };
    if (input.payload.action === 'create') delete payload.teamId;
    const result = await rpc(
      'work_task_action_v2',
      {
        p_request_id: key,
        p_workspace: workspace.kind,
        p_team:
          workspace.teamId ??
          (input.payload.action === 'create' && workspace.kind === 'admin'
            ? (input.payload.teamId ?? null)
            : null),
        p_payload: payload,
      },
      await sessionToken(),
    );
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

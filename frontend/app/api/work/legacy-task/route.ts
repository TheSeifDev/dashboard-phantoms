import { safeHttpUrl } from '../../../../../packages/domain/src/safe-url.ts';
import {
  failure, GatewayError, requireSameOrigin, rpc, sessionToken, uuid, workspaceFromPath,
} from '../../../../src/next/server/gateway';

const LEGACY_ID = /^[1-9][0-9]{0,17}$/;

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const taskId = params.get('taskId');
    if (!taskId || !LEGACY_ID.test(taskId)) throw new GatewayError(400);
    const workspace = workspaceFromPath(params.get('kind') ?? '', params.get('teamId') ?? undefined);
    if (workspace.kind === 'member') throw new GatewayError(403);
    const snapshot = await rpc('work_legacy_task_snapshot_v1', {
      p_task: taskId, p_workspace: workspace.kind, p_team: workspace.teamId ?? null,
    }, await sessionToken());
    return Response.json(snapshot, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const key = request.headers.get('idempotency-key') ?? '';
    if (!uuid.test(key)) throw new GatewayError(400);
    const input = await request.json() as {
      workspace?: { kind: string; teamId?: string };
      payload?: Record<string, unknown>;
    };
    const taskId = input.payload?.taskId;
    const action = input.payload?.action;
    if (!input.workspace || typeof taskId !== 'string' || !LEGACY_ID.test(taskId) ||
      !['edit', 'submit', 'approve', 'revision', 'reject'].includes(String(action))) throw new GatewayError(400);
    const workspace = workspaceFromPath(input.workspace.kind, input.workspace.teamId);
    if ((action === 'submit') !== (workspace.kind === 'member')) throw new GatewayError(403);
    if (action === 'submit') {
      const note = input.payload?.note;
      const url = input.payload?.url;
      if (typeof note !== 'string' || note.length > 2000 || typeof url !== 'string' || url.length > 2048 ||
        (!note.trim() && !url.trim()) || (url.trim() && !safeHttpUrl(url))) throw new GatewayError(400);
    }
    if (action === 'approve' || action === 'revision' || action === 'reject') {
      const memberId = input.payload?.memberId;
      const feedback = input.payload?.feedback;
      if (!Number.isSafeInteger(memberId) || Number(memberId) <= 0 || typeof feedback !== 'string' ||
        feedback.length > 1000 || (action !== 'approve' && feedback.trim().length < 3)) throw new GatewayError(400);
    }
    if (action === 'edit') {
      const payload = input.payload;
      const targets = payload?.assignedTo;
      if (typeof payload?.editToken !== 'string' || !/^[0-9a-f]{32}$/.test(payload.editToken) ||
        typeof payload.title !== 'string' || payload.title.trim().length < 1 || payload.title.length > 200 ||
        typeof payload.description !== 'string' || payload.description.length > 10000 ||
        !Number.isInteger(payload.bonusPoints) || Number(payload.bonusPoints) < 0 || Number(payload.bonusPoints) > 50 ||
        (targets !== 'ALL' && (!Array.isArray(targets) || targets.length < 1 || targets.length > 500 ||
          !targets.every((id) => Number.isSafeInteger(id) && id > 0))) ||
        (payload.deadline !== null && (typeof payload.deadline !== 'string' ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(payload.deadline)))) throw new GatewayError(400);
    }
    const result = await rpc(action === 'reject'
      ? 'work_legacy_task_reject_v1'
      : action === 'approve' ? 'work_legacy_task_approve_v1' : 'work_legacy_task_action_v1', {
      p_request_id: key, p_workspace: workspace.kind, p_team: workspace.teamId ?? null,
      p_payload: input.payload,
    }, await sessionToken());
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

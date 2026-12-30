import {
  failure,
  GatewayError,
  requireSameOrigin,
  rpc,
  sessionToken,
  uuid,
  workspaceFromPath,
} from '../../../../src/next/server/gateway';
import type { TaskEditScope } from '../../../../src/next/server/tasks-types';
import { taskEditScopeMatchesTeam } from '../../../../src/next/tasks/task-edit-scope';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const key = request.headers.get('idempotency-key') ?? '';
    const input = (await request.json()) as {
      workspace?: { kind: string; teamId?: string };
      taskId?: string;
      version?: number;
      title?: string;
      description?: string;
      deadline?: string | null;
      points?: number;
      priority?: string;
      category?: string;
      scope?: TaskEditScope;
      bonus?: number;
      minus?: number;
      reference?: unknown;
      collaboratorIds?: number[];
      reviewerIds?: string[];
      teamId?: string | null;
      memberIds?: number[];
    };
    if (
      !uuid.test(key) ||
      !input.workspace ||
      !input.taskId ||
      !uuid.test(input.taskId) ||
      !Number.isInteger(input.version) ||
      Number(input.version) < 0 ||
      typeof input.title !== 'string' ||
      typeof input.description !== 'string' ||
      !Number.isInteger(input.points) ||
      !taskEditScopeMatchesTeam(input.scope, input.teamId) ||
      (input.teamId !== undefined && input.teamId !== null && (typeof input.teamId !== 'string' || !uuid.test(input.teamId))) ||
      (input.memberIds !== undefined && (!Array.isArray(input.memberIds) || input.memberIds.length < 1 || input.memberIds.length > 500 || !input.memberIds.every((id) => Number.isSafeInteger(id) && id > 0))) ||
      (input.deadline != null &&
        (typeof input.deadline !== 'string' ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(input.deadline)))
    ) {
      throw new GatewayError(400);
    }
    const workspace = workspaceFromPath(input.workspace.kind, input.workspace.teamId);
    if (workspace.kind === 'member') throw new GatewayError(403);
    const { workspace: _workspace, ...fields } = input;
    const result = await rpc(
      'work_task_action_v2',
      {
        p_request_id: key,
        p_workspace: workspace.kind,
        p_team: workspace.teamId ?? null,
        p_payload: {
          action: 'edit',
          taskId: input.taskId,
          expectedVersion: input.version,
          ...Object.fromEntries(Object.entries(fields).filter(([name]) => name !== 'taskId' && name !== 'version')),
        },
      },
      await sessionToken(),
    );
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

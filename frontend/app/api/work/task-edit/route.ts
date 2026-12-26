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
    const input = (await request.json()) as {
      workspace?: { kind: string; teamId?: string };
      taskId?: string;
      version?: number;
      title?: string;
      description?: string;
      deadline?: string | null;
      points?: number;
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
      (input.deadline != null &&
        (typeof input.deadline !== 'string' ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(input.deadline)))
    ) {
      throw new GatewayError(400);
    }
    const workspace = workspaceFromPath(input.workspace.kind, input.workspace.teamId);
    if (workspace.kind === 'member') throw new GatewayError(403);
    const result = await rpc(
      'work_edit_task',
      {
        p_request: key,
        p_workspace: workspace.kind,
        p_team: workspace.teamId ?? null,
        p_task: input.taskId,
        p_version: input.version,
        p_title: input.title,
        p_description: input.description,
        p_deadline: input.deadline ?? null,
        p_points: input.points,
      },
      await sessionToken(),
    );
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

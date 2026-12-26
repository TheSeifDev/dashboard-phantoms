import { failure, GatewayError, rpc, sessionToken, uuid } from '../../../../src/next/server/gateway';

export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const kind = query.get('kind');
    const team = query.get('team');
    if (
      (kind !== 'admin' && kind !== 'team') ||
      (team && !uuid.test(team)) ||
      (kind === 'team' && !team)
    ) {
      throw new GatewayError(400);
    }
    const result = await rpc(
      'product_task_targets',
      { p_workspace: kind, p_team: team },
      await sessionToken(),
    );
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(error);
  }
}

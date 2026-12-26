import {
  failure,
  GatewayError,
  requireSameOrigin,
  rpc,
  sessionToken,
  uuid,
} from '../../../../src/next/server/gateway';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await request.text();
    if (body.length > 256) throw new GatewayError(400);
    const { kind, id } = JSON.parse(body) as { kind?: string; id?: string };
    if (
      !id ||
      !((kind === 'task' && uuid.test(id)) || (kind === 'announcement' && /^[1-9]\d{0,17}$/.test(id)))
    ) {
      throw new GatewayError(400);
    }
    const ok = await rpc('product_mark_inbox_read', { p_kind: kind, p_id: id }, await sessionToken());
    return Response.json({ ok }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

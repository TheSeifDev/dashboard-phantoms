import {
  failure,
  GatewayError,
  requireSameOrigin,
  sessionToken,
  supabaseConfig,
} from '../../../../src/next/server/gateway';
import { shellData } from '../../../../src/next/server/shell';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await request.text();
    if (body.length > 30_000) throw new GatewayError(400);
    const input = JSON.parse(body) as { question?: unknown; history?: unknown };
    if (typeof input.question !== 'string' || !input.question.trim() || input.question.length > 4000) {
      throw new GatewayError(400);
    }
    const access = await shellData();
    if (!access) throw new GatewayError(401);
    if (!access.workspaces.some((w) => w.kind === 'admin' && w.permissions.includes('ai_assistant'))) {
      throw new GatewayError(403);
    }
    const history = Array.isArray(input.history)
      ? input.history
          .slice(-12)
          .filter(
            (t): t is { role: string; text: string } =>
              !!t &&
              (t.role === 'user' || t.role === 'assistant') &&
              typeof t.text === 'string' &&
              t.text.length <= 4000,
          )
          .map((t) => ({ role: t.role, parts: [{ text: t.text }] }))
      : [];
    const { base, key } = supabaseConfig();
    const response = await fetch(`${base}/functions/v1/phantoms-ai`, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(25_000),
      headers: {
        apikey: key,
        Authorization: `Bearer ${await sessionToken()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ question: input.question, context: '', history }),
    });
    if (!response.ok) throw new GatewayError(response.status === 403 ? 403 : 503);
    const result = (await response.json()) as { answer?: unknown };
    if (typeof result.answer !== 'string') throw new GatewayError(503);
    return Response.json(
      { answer: result.answer.slice(0, 16_000) },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return failure(error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}

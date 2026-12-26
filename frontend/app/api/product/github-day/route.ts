import { NextResponse } from 'next/server';
import {
  addIsoDays,
  getCairoDate,
  isIsoDate,
} from '../../../../src/features/dashboard/taskContributions';
import { GatewayError } from '../../../../src/next/server/gateway';
import {
  githubSnapshot,
  parseGithubEvents,
  type GithubDayEvent,
} from '../../../../src/next/server/github';
import { shellData } from '../../../../src/next/server/shell';

export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const date = query.get('date');
    const member = query.get('member');
    if (
      !isIsoDate(date) ||
      (member && (!/^[1-9]\d{0,15}$/.test(member) || !Number.isSafeInteger(Number(member))))
    ) {
      throw new GatewayError(400);
    }
    const workspaces = (await shellData())?.workspaces ?? [];
    if (!workspaces.length) throw new GatewayError(401);
    if (member && !workspaces.some((w) => w.kind === 'admin')) throw new GatewayError(403);

    const snapshot = await githubSnapshot(date.slice(0, 4), member ? Number(member) : null);
    if (date > snapshot.insight.today) throw new GatewayError(400);
    const earliest = addIsoDays(snapshot.insight.today, -89);
    if (!earliest || date < earliest) {
      return NextResponse.json(
        { events: [], failed: [], unavailable: true },
        { headers: { 'Cache-Control': 'private, no-store' } },
      );
    }

    const handles = snapshot.calendars
      .filter((c) => (c.days[date] ?? 0) > 0)
      .map((c) => c.handle);
    const settled = await Promise.allSettled(
      handles.map(async (handle) => {
        const response = await fetch(
          `https://api.github.com/users/${encodeURIComponent(handle)}/events/public?per_page=100`,
          {
            headers: { Accept: 'application/vnd.github+json' },
            signal: AbortSignal.timeout(6500),
            next: { revalidate: 300 },
          },
        );
        if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 200_000) {
          throw new Error('Events unavailable');
        }
        const parsed = parseGithubEvents(handle, await response.json());
        if (!parsed) throw new Error('Invalid events');
        return parsed.filter((event) => getCairoDate(new Date(event.at)) === date);
      }),
    );

    const events: GithubDayEvent[] = [];
    const failed: string[] = [];
    settled.forEach((outcome, index) =>
      outcome.status === 'fulfilled'
        ? events.push(...outcome.value)
        : failed.push(handles[index]),
    );
    events.sort((a, b) => b.at.localeCompare(a.at));
    return NextResponse.json(
      { events, failed, unavailable: false },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    return NextResponse.json(
      { error: 'Contribution day could not be loaded.' },
      {
        status: error instanceof GatewayError ? error.status : 503,
        headers: { 'Cache-Control': 'private, no-store' },
      },
    );
  }
}

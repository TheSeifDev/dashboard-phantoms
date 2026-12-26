import { NextResponse } from 'next/server';
import { addIsoDays, getCairoDate, isIsoDate } from '../../../../../../frontend/src/features/dashboard/taskContributions';
import { parseGithubEvents, type GithubDayEvent } from '../../../../lib/github-contributions';
import { githubSnapshot } from '../../../../lib/github-server';
import { shellData } from '../../../../lib/shell-data';
import { GatewayError } from '../../../../lib/task-gateway';

function eventsBase(): string {
  const override = process.env.PHANTOMS_GITHUB_EVENTS_BASE;
  if (!override || process.env.PHANTOMS_DISPOSABLE_E2E !== '1') return 'https://api.github.com';
  const url = new URL(override);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port !== '4318'
    || url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid disposable events endpoint');
  return url.origin;
}

export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const date = query.get('date');
    const member = query.get('member');
    if (!isIsoDate(date) || (member && (!/^[1-9]\d{0,15}$/.test(member) || !Number.isSafeInteger(Number(member))))) throw new GatewayError(400);
    const workspaces = (await shellData())?.workspaces ?? [];
    if (!workspaces.length) throw new GatewayError(401);
    if (member && !workspaces.some(workspace => workspace.kind === 'admin')) throw new GatewayError(403);
    const snapshot = await githubSnapshot(date.slice(0,4), member ? Number(member) : null);
    if (date > snapshot.insight.today) throw new GatewayError(400);
    const earliest = addIsoDays(snapshot.insight.today,-89);
    if (!earliest || date < earliest) return NextResponse.json({events:[],failed:[],unavailable:true},
      {headers:{'Cache-Control':'private, no-store'}});
    const handles = snapshot.calendars.filter(calendar => (calendar.days[date] ?? 0) > 0).map(calendar => calendar.handle);
    const base = eventsBase();
    const settled = await Promise.allSettled(handles.map(async handle => {
      const response = await fetch(`${base}/users/${encodeURIComponent(handle)}/events/public?per_page=100`, {
        headers:{Accept:'application/vnd.github+json'}, signal:AbortSignal.timeout(6500),
        ...(process.env.PHANTOMS_DISPOSABLE_E2E === '1' ? {cache:'no-store' as const} : {next:{revalidate:300}}),
      });
      if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 200_000) throw new Error('Events unavailable');
      const parsed = parseGithubEvents(handle,await response.json());
      if (!parsed) throw new Error('Invalid events');
      return parsed.filter(event => getCairoDate(new Date(event.at)) === date);
    }));
    const events:GithubDayEvent[] = [];
    const failed:string[] = [];
    settled.forEach((outcome,index) => outcome.status === 'fulfilled' ? events.push(...outcome.value) : failed.push(handles[index]));
    events.sort((a,b) => b.at.localeCompare(a.at));
    return NextResponse.json({events,failed,unavailable:false}, {headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    return NextResponse.json({error:'Contribution day could not be loaded.'},
      {status:error instanceof GatewayError ? error.status : 503, headers:{'Cache-Control':'private, no-store'}});
  }
}

import 'server-only';
import { rpc, sessionToken } from './task-gateway';
import { cairoToday, parseGithubCalendar, parseInsight, type GithubCalendar, type GithubSnapshot } from './github-contributions';

const PUBLIC_CALENDAR = 'https://github-contributions-api.jogruber.de';
function calendarBase(): string {
  const override = process.env.PHANTOMS_GITHUB_CONTRIB_BASE;
  if (!override) return PUBLIC_CALENDAR;
  if (process.env.PHANTOMS_DISPOSABLE_E2E !== '1') return PUBLIC_CALENDAR;
  const url = new URL(override);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port !== '4318'
    || url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid disposable GitHub calendar endpoint');
  return url.origin;
}

export async function githubSnapshot(requestedYear?: string): Promise<GithubSnapshot> {
  const currentYear = Number(cairoToday().slice(0,4));
  const year = requestedYear && /^\d{4}$/.test(requestedYear) ? Number(requestedYear) : currentYear;
  if (year < 2000 || year > currentYear) throw new Error('Invalid contribution year');
  const data = await rpc('get_member_team_insights', {p_year:year}, await sessionToken());
  const insight = parseInsight(data, year);
  if (!insight) throw new Error('Invalid contribution summary');
  if (insight.links.length === 0) return { insight, calendars:[], failed:[], state:'disconnected' };
  const calendars: GithubCalendar[] = [];
  const failed: string[] = [];
  const base = calendarBase();
  let cursor = 0;
  const workers = Array.from({length:Math.min(6, insight.links.length)}, async () => {
    while (cursor < insight.links.length) {
      const link = insight.links[cursor++];
      try {
        const response = await fetch(`${base}/v4/${encodeURIComponent(link.handle)}?y=${year}`, {
          headers:{Accept:'application/json'}, signal:AbortSignal.timeout(6500),
          ...(process.env.PHANTOMS_DISPOSABLE_E2E === '1' ? {cache:'no-store' as const} : {next:{revalidate:1800}}),
        });
        if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 200_000) throw new Error('Calendar unavailable');
        const parsed = parseGithubCalendar(link.handle, year, insight.today, await response.json());
        if (!parsed) throw new Error('Invalid calendar');
        calendars.push(parsed);
      } catch { failed.push(link.handle); }
    }
  });
  await Promise.all(workers);
  return { insight, calendars, failed, state: calendars.length === 0 ? 'error'
    : calendars.every(calendar => calendar.total === 0) ? 'empty' : 'connected' };
}

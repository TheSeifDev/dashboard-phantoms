import 'server-only';
import {
  contributionCoverageDate,
  getCairoDate,
  isIsoDate,
  parseTaskContributions,
  type ContributionDay,
} from '../../features/dashboard/taskContributions';
import { GatewayError, rpc, sessionToken } from './gateway';

const HANDLE = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/;
const RESERVED = new Set([
  'about',
  'orgs',
  'settings',
  'features',
  'topics',
  'collections',
  'marketplace',
  'sponsors',
  'login',
  'join',
  'explore',
  'pricing',
  'enterprise',
]);

export type GithubLink = { memberId: number; name: string; handle: string };
export type GithubCalendar = { handle: string; year: number; days: Record<string, number>; total: number };
export type GithubInsight = {
  year: number;
  today: string;
  days: ContributionDay[];
  links: GithubLink[];
  coverageSince: string | null;
  selectedMemberId: number | null;
};
export type GithubState = 'connected' | 'disconnected' | 'empty' | 'error' | 'unavailable';
export type GithubSnapshot = {
  insight: GithubInsight;
  calendars: GithubCalendar[];
  failed: string[];
  state: GithubState;
};
export type GithubDayEvent = {
  id: string;
  kind: string;
  repo: string;
  title: string;
  detail: string;
  at: string;
  url: string;
};

export function normalizeGithubHandle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value) return null;
  const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)/i.exec(value);
  if (url) value = url[1];
  else if (/^https?:\/\//i.test(value) || value.includes('/')) return null;
  value = value.replace(/^@/, '');
  return HANDLE.test(value) && !RESERVED.has(value.toLowerCase()) ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function parseInsight(value: unknown, year: number): GithubInsight | null {
  const root = record(value);
  if (
    !root ||
    root.timezone !== 'Africa/Cairo' ||
    root.year !== year ||
    !isIsoDate(root.today) ||
    !Array.isArray(root.days) ||
    root.days.length > 366 ||
    !Array.isArray(root.roster) ||
    root.roster.length > 500
  ) {
    return null;
  }
  const days: ContributionDay[] = [];
  const dates = new Set<string>();
  let approvals = 0;
  for (const item of root.days) {
    const day = record(item);
    if (
      !day ||
      !isIsoDate(day.date) ||
      !day.date.startsWith(`${year}-`) ||
      day.date > root.today ||
      !Number.isSafeInteger(day.count) ||
      Number(day.count) < 0 ||
      dates.has(day.date)
    ) {
      return null;
    }
    dates.add(day.date);
    approvals += Number(day.count);
    days.push({ date: day.date, count: Number(day.count) });
  }
  if (root.total_approvals !== approvals) return null;

  const links: GithubLink[] = [];
  const handles = new Set<string>();
  for (const item of root.roster) {
    const member = record(item);
    if (
      !member ||
      !Number.isSafeInteger(member.member_id) ||
      Number(member.member_id) < 1 ||
      typeof member.full_name !== 'string' ||
      member.full_name.length > 200
    ) {
      return null;
    }
    const handle = normalizeGithubHandle(member.github_handle);
    if (!handle || handles.has(handle.toLowerCase())) continue;
    handles.add(handle.toLowerCase());
    links.push({ memberId: Number(member.member_id), name: member.full_name, handle });
  }

  return {
    year,
    today: root.today,
    days,
    links,
    coverageSince:
      typeof root.history_complete_since === 'string'
        ? contributionCoverageDate(root.history_complete_since)
        : null,
    selectedMemberId: null,
  };
}

export function parseGithubCalendar(
  handle: string,
  year: number,
  today: string,
  value: unknown,
): GithubCalendar | null {
  if (!normalizeGithubHandle(handle) || !isIsoDate(today)) return null;
  const root = record(value);
  if (!root || !Array.isArray(root.contributions) || root.contributions.length > 366) return null;
  const days: Record<string, number> = {};
  let total = 0;
  for (const item of root.contributions) {
    const day = record(item);
    if (
      !day ||
      !isIsoDate(day.date) ||
      !day.date.startsWith(`${year}-`) ||
      day.date > today ||
      !Number.isSafeInteger(day.count) ||
      Number(day.count) < 0 ||
      Number(day.count) > 500 ||
      day.date in days
    ) {
      return null;
    }
    days[day.date] = Number(day.count);
    total += Number(day.count);
  }
  return { handle, year, days, total };
}

function safeGithubUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || value.length > 2048) return fallback;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      url.hostname === 'github.com' &&
      !url.username &&
      !url.password
      ? url.toString()
      : fallback;
  } catch {
    return fallback;
  }
}

export function parseGithubEvents(handle: string, value: unknown): GithubDayEvent[] | null {
  if (!normalizeGithubHandle(handle) || !Array.isArray(value) || value.length > 100) return null;
  const events: GithubDayEvent[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const event = record(item);
    const actor = record(event?.actor);
    const repo = record(event?.repo);
    const payload = record(event?.payload);
    const name = repo?.name;
    const created = event?.created_at;
    if (
      !event ||
      typeof event.id !== 'string' ||
      event.id.length > 100 ||
      seen.has(event.id) ||
      typeof actor?.login !== 'string' ||
      actor.login.toLowerCase() !== handle.toLowerCase() ||
      typeof name !== 'string' ||
      !/^[\w.-]+\/[\w.-]+$/.test(name) ||
      typeof created !== 'string' ||
      !Number.isFinite(Date.parse(created))
    ) {
      continue;
    }
    seen.add(event.id);
    const repoUrl = `https://github.com/${name}`;
    const kind =
      typeof event.type === 'string' && /^[A-Za-z]+Event$/.test(event.type)
        ? event.type.replace(/Event$/, '')
        : 'Activity';
    const subject =
      record(payload?.pull_request) ?? record(payload?.issue) ?? record(payload?.release);
    const rawTitle = subject?.title ?? subject?.name ?? payload?.ref ?? kind;
    const title = typeof rawTitle === 'string' ? rawTitle.slice(0, 180) : kind;
    const detail = typeof payload?.action === 'string' ? payload.action.slice(0, 80) : '';
    events.push({
      id: event.id,
      kind,
      repo: name,
      title,
      detail,
      at: created,
      url: safeGithubUrl(subject?.html_url, repoUrl),
    });
  }
  return events;
}

const PUBLIC_CALENDAR = 'https://github-contributions-api.jogruber.de';

export async function githubSnapshot(
  requestedYear?: string,
  memberId: number | null = null,
): Promise<GithubSnapshot> {
  const currentYear = Number(getCairoDate().slice(0, 4));
  const year = requestedYear && /^\d{4}$/.test(requestedYear) ? Number(requestedYear) : currentYear;
  if (year < 2000 || year > currentYear) throw new GatewayError(400);
  const token = await sessionToken();
  const data = await rpc('get_member_team_insights', { p_year: year }, token);
  const insight = parseInsight(data, year);
  if (!insight) throw new GatewayError(503);

  if (memberId !== null) {
    const scoped = parseTaskContributions(
      await rpc('get_task_contributions', { p_year: year, p_member_id: memberId }, token),
      year,
    );
    if (scoped) {
      insight.days = scoped.days;
      insight.coverageSince = contributionCoverageDate(scoped.history_complete_since);
      insight.selectedMemberId = memberId;
    }
  }

  const links =
    memberId === null
      ? insight.links
      : insight.links.filter((link) => link.memberId === memberId);

  if (links.length === 0) {
    return { insight, calendars: [], failed: [], state: 'disconnected' };
  }

  const calendars: GithubCalendar[] = [];
  const failed: string[] = [];
  const deadline = AbortSignal.timeout(6500);
  let cursor = 0;

  const workers = Array.from({ length: Math.min(6, links.length) }, async () => {
    while (cursor < links.length) {
      const link = links[cursor++];
      try {
        const response = await fetch(
          `${PUBLIC_CALENDAR}/v4/${encodeURIComponent(link.handle)}?y=${year}`,
          {
            headers: { Accept: 'application/json' },
            signal: deadline,
            next: { revalidate: 1800 },
          },
        );
        if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 200_000) {
          throw new Error('Calendar unavailable');
        }
        const parsed = parseGithubCalendar(link.handle, year, insight.today, await response.json());
        if (!parsed) throw new Error('Invalid calendar');
        calendars.push(parsed);
      } catch {
        failed.push(link.handle);
      }
    }
  });

  await Promise.all(workers);

  return {
    insight,
    calendars,
    failed,
    state:
      calendars.length === 0
        ? 'error'
        : calendars.every((c) => c.total === 0)
          ? 'empty'
          : 'connected',
  };
}

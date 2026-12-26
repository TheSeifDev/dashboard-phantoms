import { buildContributionCalendar, calculateContributionStreaks, contributionCoverageDate, getCairoDate, isIsoDate, type ContributionDay } from '../../../frontend/src/features/dashboard/taskContributions';

const HANDLE = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/;
const RESERVED = new Set(['about', 'orgs', 'settings', 'features', 'topics', 'collections', 'marketplace', 'sponsors', 'login', 'join', 'explore', 'pricing', 'enterprise']);
export type GithubLink = { memberId: number; name: string; handle: string };
export type GithubCalendar = { handle: string; year: number; days: Record<string, number>; total: number };
export type Insight = { year: number; today: string; days: ContributionDay[]; links: GithubLink[]; coverageSince: string | null; selectedMemberId: number | null };
export type GithubState = 'connected' | 'disconnected' | 'empty' | 'error' | 'unavailable';
export type GithubSnapshot = { insight: Insight; calendars: GithubCalendar[]; failed: string[]; state: GithubState };
export type GithubDayEvent = { id:string; kind:string; repo:string; title:string; detail:string; at:string; url:string };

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
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Existing Vite RPC contract, narrowed to the fields rendered in the Next dashboard. */
export function parseInsight(value: unknown, year: number): Insight | null {
  const root = record(value);
  if (!root || root.timezone !== 'Africa/Cairo' || root.year !== year || !isIsoDate(root.today)
    || !Array.isArray(root.days) || root.days.length > 366 || !Array.isArray(root.roster) || root.roster.length > 500) return null;
  const days: ContributionDay[] = [];
  const dates = new Set<string>();
  let approvals = 0;
  for (const item of root.days) {
    const day = record(item);
    if (!day || !isIsoDate(day.date) || !day.date.startsWith(`${year}-`) || day.date > root.today
      || !Number.isSafeInteger(day.count) || Number(day.count) < 0 || dates.has(day.date)) return null;
    dates.add(day.date); approvals += Number(day.count);
    if (!Number.isSafeInteger(approvals)) return null;
    days.push({ date: day.date, count: Number(day.count) });
  }
  if (root.total_approvals !== approvals) return null;
  const links: GithubLink[] = [];
  const handles = new Set<string>();
  for (const item of root.roster) {
    const member = record(item);
    if (!member || !Number.isSafeInteger(member.member_id) || Number(member.member_id) < 1
      || typeof member.full_name !== 'string' || member.full_name.length > 200) return null;
    const handle = normalizeGithubHandle(member.github_handle);
    if (!handle || handles.has(handle.toLowerCase())) continue;
    handles.add(handle.toLowerCase());
    links.push({ memberId: Number(member.member_id), name: member.full_name, handle });
  }
  return { year, today: root.today, days, links, coverageSince: typeof root.history_complete_since === 'string' ? contributionCoverageDate(root.history_complete_since) : null, selectedMemberId:null };
}

/** Reject malformed, duplicate, out-of-year, future and oversized calendar data. */
export function parseGithubCalendar(handle: string, year: number, today: string, value: unknown): GithubCalendar | null {
  if (!normalizeGithubHandle(handle) || !isIsoDate(today)) return null;
  const root = record(value);
  if (!root || !Array.isArray(root.contributions) || root.contributions.length > 366) return null;
  const days: Record<string, number> = {};
  let total = 0;
  for (const item of root.contributions) {
    const day = record(item);
    if (!day || !isIsoDate(day.date) || !day.date.startsWith(`${year}-`) || day.date > today
      || !Number.isSafeInteger(day.count) || Number(day.count) < 0 || Number(day.count) > 500 || day.date in days) return null;
    days[day.date] = Number(day.count);
    total += Number(day.count);
  }
  return { handle, year, days, total };
}

export function contributionStatistics(insight: Insight, calendars: readonly GithubCalendar[], enabled: boolean, memberId: number | null = null) {
  const links = memberId === null ? insight.links : insight.links.filter(link => link.memberId === memberId);
  const chosen = new Set(links.map(link => link.handle.toLowerCase()));
  const byDate = new Map(insight.days.map(day => [day.date, { approvals: day.count, github: 0, crew: new Set<string>() }]));
  const monthly = Array.from({length: 12}, (_, month) => ({ month: month + 1, approvals: 0, github: 0, total: 0 }));
  if (enabled) for (const calendar of calendars) {
    if (!chosen.has(calendar.handle.toLowerCase())) continue;
    for (const [date, count] of Object.entries(calendar.days)) {
      if (count <= 0) continue;
      const day = byDate.get(date) ?? { approvals: 0, github: 0, crew: new Set<string>() };
      day.github += count;
      day.crew.add(calendar.handle.toLowerCase());
      byDate.set(date, day);
    }
  }
  const merged = [...byDate].map(([date, day]) => ({ date, count: day.approvals + day.github })).filter(day => day.count > 0).sort((a,b) => a.date.localeCompare(b.date));
  for (const day of merged) {
    const month = monthly[Number(day.date.slice(5,7)) - 1];
    const source = byDate.get(day.date)!;
    month.approvals += source.approvals; month.github += source.github; month.total += day.count;
  }
  const streaks = calculateContributionStreaks(merged, insight.today);
  return {
    days: merged,
    byDate,
    calendar: buildContributionCalendar(insight.year, merged, insight.today, insight.coverageSince),
    monthly,
    approvals: monthly.reduce((sum, month) => sum + month.approvals, 0),
    github: monthly.reduce((sum, month) => sum + month.github, 0),
    total: monthly.reduce((sum, month) => sum + month.total, 0),
    activeDays: merged.length,
    crewDays: [...byDate.values()].filter(day => day.crew.size >= 2).length,
    currentStreak: insight.year === Number(insight.today.slice(0,4)) ? streaks?.current ?? 0 : null,
    longestStreak: streaks?.best ?? 0,
  };
}

export const cairoToday = () => getCairoDate();

function safeGithubUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || value.length > 2048) return fallback;
  try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'github.com'
    && !url.username && !url.password ? url.toString() : fallback; } catch { return fallback; }
}

/** Public-event metadata only. Never trust remote actor, repository, title or URL fields. */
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
    if (!event || typeof event.id !== 'string' || event.id.length > 100 || seen.has(event.id)
      || typeof actor?.login !== 'string' || actor.login.toLowerCase() !== handle.toLowerCase()
      || typeof name !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(name)
      || typeof created !== 'string' || !Number.isFinite(Date.parse(created))) continue;
    seen.add(event.id);
    const repoUrl = `https://github.com/${name}`;
    const kind = typeof event.type === 'string' && /^[A-Za-z]+Event$/.test(event.type) ? event.type.replace(/Event$/,'') : 'Activity';
    const subject = record(payload?.pull_request) ?? record(payload?.issue) ?? record(payload?.release);
    const rawTitle = subject?.title ?? subject?.name ?? payload?.ref ?? kind;
    const title = typeof rawTitle === 'string' ? rawTitle.slice(0,180) : kind;
    const detail = typeof payload?.action === 'string' ? payload.action.slice(0,80) : '';
    events.push({id:event.id,kind,repo:name,title,detail,at:created,
      url:safeGithubUrl(subject?.html_url,repoUrl)});
  }
  return events;
}

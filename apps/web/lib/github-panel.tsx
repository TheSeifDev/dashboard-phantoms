'use client';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import dynamic from 'next/dynamic';
import { contributionStatistics, type GithubDayEvent, type GithubSnapshot } from './github-contributions';
import type { SkylineCell } from './github-skyline-3d';

const GithubSkyline3D = dynamic(() => import('./github-skyline-3d'), {ssr:false,
  loading:() => <p className="gh-3d-loading" role="status">Preparing the 3D scene…</p>});

const number = (value: number) => new Intl.NumberFormat('en-US').format(value);
const dateLabel = (value: string) => new Intl.DateTimeFormat('en-GB', {timeZone:'Africa/Cairo', weekday:'long', year:'numeric', month:'long', day:'numeric'}).format(new Date(`${value}T12:00:00Z`));
const monthLabel = (year: number, month: number) => new Intl.DateTimeFormat('en-GB', {timeZone:'Africa/Cairo', month:'short'}).format(new Date(Date.UTC(year,month,1,12)));

export function GithubContributionPanel({snapshot,allowMemberScope}: {snapshot: GithubSnapshot | null; allowMemberScope:boolean}) {
  const [enabled, setEnabled] = useState(true);
  const [view, setView] = useState<'hex'|'3d'>('hex');
  const [selected, setSelected] = useState<string | null>(null);
  const [dayDetails, setDayDetails] = useState<{events:GithubDayEvent[];failed:string[];unavailable:boolean} | 'loading' | 'error' | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [compact, setCompact] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try { setEnabled(localStorage.getItem('phantoms_github_sync') !== 'false');
      setView(localStorage.getItem('phantoms_contrib_view') === '3d' ? '3d' : 'hex'); } catch { /* preference is optional */ }
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(max-width:650px)');
    const update = () => setCompact(media.matches);
    update(); media.addEventListener('change',update);
    return () => media.removeEventListener('change',update);
  }, []);
  const insight = snapshot?.insight;
  const scope = insight?.selectedMemberId ?? null;
  const stats = useMemo(() => insight ? contributionStatistics(insight, snapshot.calendars, enabled, scope) : null,
    [insight, snapshot, enabled, scope]);
  const status = !snapshot ? 'Contribution history is temporarily unavailable.'
    : !snapshot.insight.links.length ? 'No linked GitHub accounts'
    : !enabled ? 'Merge paused'
    : snapshot.state === 'error' ? 'GitHub calendar unavailable'
    : snapshot.failed.length ? `${snapshot.calendars.length} synced · ${snapshot.failed.length} unavailable`
    : snapshot.state === 'empty' ? `${snapshot.calendars.length} connected · no contributions yet`
    : `${snapshot.calendars.length} ${snapshot.calendars.length === 1 ? 'account' : 'accounts'} synced`;
  const statusTone = !snapshot || snapshot.state === 'error' || snapshot.failed.length ? 'error'
    : snapshot.state === 'disconnected' || !enabled ? 'idle' : 'ok';
  const calendar = stats?.calendar;
  const cells = calendar?.weeks.flatMap((week, col) => week.map((day,row) => ({day,col,row}))) ?? [];
  const skyCells = useMemo<SkylineCell[]>(() => calendar?.weeks.flatMap((week,col) => week.map((day,row) => ({
    date:day.date,col,row,total:day.count,level:day.level,
    crew:Math.min(4,stats?.byDate.get(day.date)?.crew.size ?? 0) as SkylineCell['crew'],
    future:day.isFuture,untracked:day.isUntracked,
  }))) ?? [], [calendar,stats]);
  const activeView = compact ? 'hex' : view;
  const selectedDay = selected ? stats?.byDate.get(selected) : null;
  useEffect(() => {
    if (!selected || !enabled || !selectedDay?.github) return;
    const controller = new AbortController();
    const query = new URLSearchParams({date:selected});
    if (scope !== null) query.set('member',String(scope));
    fetch(`/api/product/github-day?${query}`,{signal:controller.signal,cache:'no-store'})
      .then(async response => {if (!response.ok) throw new Error('Day request failed');
        return response.json() as Promise<{events:GithubDayEvent[];failed:string[];unavailable:boolean}>;})
      .then(setDayDetails).catch(() => {if (!controller.signal.aborted) setDayDetails('error');});
    return () => controller.abort();
  }, [selected,enabled,scope,selectedDay?.github]);
  const tabStop = focused ?? (insight?.today.startsWith(`${insight.year}-`) ? insight.today : `${insight?.year}-01-01`);
  const changeView = (next: 'hex'|'3d') => { setView(next); try { localStorage.setItem('phantoms_contrib_view',next); } catch {} };
  const changeYear = (year: string) => { const url = new URL(window.location.href); url.searchParams.set('year',year); window.location.assign(url.toString()); };
  const changeMember = (member: string) => { const url = new URL(window.location.href); if (member) url.searchParams.set('member',member);
    else url.searchParams.delete('member'); window.location.assign(url.toString()); };
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-contribution-date]');
    const current = button?.dataset.contributionDate;
    const offset: Record<string,number> = {ArrowRight:7,ArrowLeft:-7,ArrowDown:1,ArrowUp:-1};
    if (!current || offset[event.key] === undefined) return;
    event.preventDefault();
    const date = new Date(`${current}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset[event.key]);
    grid.current?.querySelector<HTMLButtonElement>(`button[data-contribution-date="${date.toISOString().slice(0,10)}"]`)?.focus();
  };
  return <section className="gh-panel" data-testid="dashboard-contributions" aria-labelledby="gh-title">
    <header className="gh-panel-header">
      <div className="gh-panel-heading"><span className="gh-orb" aria-hidden="true">⬡</span><div>
        <p className="gh-eyebrow">Team activity hive</p><h2 id="gh-title">Team contributions</h2>
        <p>Every approved delivery counts, and members’ GitHub activity merges in. The more people active on a day, the hotter its cell.</p>
      </div></div>
      <div className="gh-controls">
        <label className="gh-select">Year <select aria-label="Contribution year" value={insight?.year ?? ''} disabled={!insight}
          onChange={event => changeYear(event.currentTarget.value)}>{insight && Array.from({length:Math.min(5, insight.year-1999)},(_,i) => insight.year-i).map(y => <option key={y} value={y}>{y}</option>)}</select></label>
        {allowMemberScope && <label className="gh-select">Scope <select aria-label="Select a member for the contribution history" value={scope ?? ''}
          onChange={event => changeMember(event.currentTarget.value)} disabled={!insight}>
          <option value="">Entire team</option>{insight?.links.map(link => <option key={link.memberId} value={link.memberId}>{link.name} · @{link.handle}</option>)}
        </select></label>}
        <div className="gh-view" role="group" aria-label="Contribution view" hidden={compact}>
          <button type="button" aria-pressed={view === 'hex'} onClick={() => changeView('hex')}>⬡ Hive</button>
          <button type="button" aria-pressed={view === '3d'} onClick={() => changeView('3d')}>◇ 3D</button>
        </div>
      </div>
    </header>
    <div className="gh-summary">
      <div className="gh-total"><strong data-testid="contribution-total">{number(stats?.total ?? 0)}</strong><span>contributions in the selected year</span></div>
      <ul className="gh-breakdown" aria-label="Contribution sources">
        <li data-source="tasks">▣ <strong>{number(stats?.approvals ?? 0)}</strong> task approvals</li>
        <li data-source="github">⌘ <strong data-testid="github-total">{number(stats?.github ?? 0)}</strong> on GitHub</li>
        <li data-source="crew">♧ <strong>{number(stats?.crewDays ?? 0)}</strong> team days</li>
      </ul>
      <div className="gh-streaks"><div><span aria-hidden="true">♨</span><strong data-testid="current-streak">{stats?.currentStreak ?? '—'}</strong><small>current streak</small></div>
        <div><span aria-hidden="true">🏆</span><strong data-testid="longest-streak">{stats?.longestStreak ?? '—'}</strong><small>best streak</small></div></div>
    </div>
    <div className="gh-bar">
      <button type="button" className="gh-sync" aria-pressed={enabled && Boolean(insight?.links.length)} disabled={!insight?.links.length}
        onClick={() => {setEnabled(value => {try {localStorage.setItem('phantoms_github_sync',String(!value));} catch {} return !value;});}}>
        <span aria-hidden="true">⌘</span> Merge GitHub <span className="gh-switch" aria-hidden="true" /></button>
      <span role="status" className="gh-status" data-state={statusTone}><span className="gh-dot" aria-hidden="true" />{status}</span>
      <span className="gh-hint">Click any cell for that day’s full history</span>
    </div>
    {Boolean(insight?.links.length) && <details className="gh-accounts"><summary>{insight!.links.length} linked GitHub {insight!.links.length === 1 ? 'account' : 'accounts'}</summary>
      <ul>{insight!.links.map(link => <li key={link.memberId}>{link.name} · <a href={`https://github.com/${encodeURIComponent(link.handle)}`} target="_blank" rel="noopener noreferrer">@{link.handle}</a></li>)}</ul></details>}
    {scope !== null && <p className="gh-identity">Linked GitHub account: <a href={`https://github.com/${encodeURIComponent(insight?.links.find(link => link.memberId === scope)?.handle ?? '')}`} rel="noopener noreferrer" target="_blank">@{insight?.links.find(link => link.memberId === scope)?.handle}</a></p>}
    {!snapshot && <p role="alert" className="gh-state">Contribution history could not be loaded. <button type="button" onClick={() => window.location.reload()}>Retry</button></p>}
    {snapshot?.state === 'disconnected' && <p className="gh-state">Link a GitHub account in your member profile to add public contributions.</p>}
    {snapshot?.state === 'error' && <p role="alert" className="gh-state">GitHub calendars are unavailable. Task approvals remain visible. <button type="button" onClick={() => window.location.reload()}>Retry</button></p>}
    {snapshot?.state === 'empty' && <p className="gh-state">Linked accounts have no public contributions in this year yet.</p>}
    <div className="gh-scroll" dir="ltr" aria-label="Calendar of contributions for the year" hidden={activeView === '3d'}>
      <div className="gh-canvas" style={{'--weeks':calendar?.weeks.length ?? 53} as CSSProperties}>
        <div className="gh-months" aria-hidden="true">{calendar?.monthLabels.map(({weekIndex,month}) => <span key={month} style={{'--c':weekIndex} as CSSProperties}>{monthLabel(insight!.year,month)}</span>)}</div>
        <div className="gh-body"><div className="gh-weekdays" aria-hidden="true">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((label,row) => <span key={label} style={{'--r':row} as CSSProperties}>{row%2 ? label : ''}</span>)}</div>
          <div className="gh-grid" data-view={activeView} ref={grid} onKeyDown={move}>
            {cells.map(({day,col,row}) => day.inSelectedYear && !day.isFuture
              ? <button type="button" key={day.date} className="gh-cell" data-contribution-date={day.date} data-level={day.level}
                  data-crew={Math.min(4,stats?.byDate.get(day.date)?.crew.size ?? 0) || undefined}
                  data-untracked={day.isUntracked || undefined} data-today={day.date === insight?.today || undefined}
                  style={{'--c':col,'--r':row,'--o':row%2} as CSSProperties}
                  aria-label={`${dateLabel(day.date)}: ${day.count} contributions, ${stats?.byDate.get(day.date)?.approvals ?? 0} task approvals, ${stats?.byDate.get(day.date)?.github ?? 0} on GitHub${day.isUntracked ? ', incomplete history' : ''}`}
                  tabIndex={day.date === tabStop ? 0 : -1} onFocus={() => setFocused(day.date)} onClick={() => {setDayDetails('loading');setSelected(day.date);}}><span aria-hidden="true" /></button>
              : <span key={`${col}-${row}`} className="gh-future" style={{'--c':col,'--r':row,'--o':row%2} as CSSProperties} aria-hidden="true" />)}
          </div></div>
      </div>
    </div>
    {activeView === '3d' && calendar && <GithubSkyline3D cells={skyCells} weeks={calendar.weeks.length} theme="dark"
      label="3D skyline of the year’s contributions. Use Hive view for keyboard navigation."
      hint="Drag to orbit · scroll to zoom · click a column to open the day"
      unavailable="WebGL is unavailable in this browser. Use Hive view."
      onSelect={date => {setDayDetails('loading');setSelected(date);}} onHover={date => setHovered(date)} />}
    {activeView === '3d' && hovered && <p className="gh-3d-hover" role="status">{dateLabel(hovered)}</p>}
    {selected && <div className="gh-day" role="region" aria-label={`Contribution history for ${dateLabel(selected)}`}>
      <div className="gh-day-header"><strong>{dateLabel(selected)}</strong><span>{selectedDay?.approvals ?? 0} task approvals · {enabled ? selectedDay?.github ?? 0 : 0} GitHub contributions</span>
        <button type="button" onClick={() => {setSelected(null);setDayDetails(null);}} aria-label="Close contribution day">×</button></div>
      {enabled && snapshot?.calendars.filter(calendar => (calendar.days[selected] ?? 0) > 0).map(calendar => <p key={calendar.handle}>
        <a href={`https://github.com/${encodeURIComponent(calendar.handle)}`} target="_blank" rel="noopener noreferrer">@{calendar.handle}</a>
        {' · '}{calendar.days[selected]} contributions</p>)}
      {enabled && Boolean(selectedDay?.github) && (dayDetails === 'loading' ? <p role="status">Loading public GitHub events…</p>
        : dayDetails === 'error' ? <p role="alert">Public GitHub event details are unavailable.</p>
        : dayDetails && dayDetails.unavailable ? <p>Public event details are available for the most recent 90 days.</p>
        : dayDetails && <>{dayDetails.failed.length > 0 && <p role="alert">Some public GitHub events are unavailable.</p>}
          {dayDetails.events.length ? <ul>{dayDetails.events.map(event => <li key={event.id}><a href={event.url} target="_blank" rel="noopener noreferrer">{event.title}</a>
            <span>{event.kind} · {event.repo} · {new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit'}).format(new Date(event.at))}</span></li>)}</ul>
            : <p>No public GitHub events were returned for this day.</p>}</>)}
    </div>}
    <footer className="gh-footer"><div className="gh-legend" aria-label="Contribution intensity: less to more">Less {[0,1,2,3,4].map(level => <span key={level} data-level={level} aria-label={`Intensity ${level}`} />)} More</div>
      <div className="gh-crew-legend" aria-label="Team heat: one to four or more contributors">Team heat {[1,2,3,4].map(crew => <span key={crew} data-crew={crew} aria-label={`${crew} contributors`}>⬡ {crew === 4 ? '4+' : crew}</span>)}</div>
      <div className="gh-legend"><span data-untracked="true" /> Incomplete history</div></footer>
    <details className="gh-monthly"><summary>Monthly contribution statistics</summary><div>{stats?.monthly.map(month => <div key={month.month}>
      <strong>{monthLabel(insight!.year,month.month-1)}</strong><span>{month.total} total</span><span>{month.approvals} tasks</span><span>{month.github} GitHub</span></div>)}</div>
      <p>{stats?.activeDays ?? 0} active contribution days · {stats?.total ?? 0} total contributions</p></details>
    <details className="gh-help"><summary>How are contributions counted?</summary><p>Each task approval is counted once. Linked members’ public GitHub calendars add their daily contributions. Dates and streaks follow the Cairo calendar year.</p></details>
  </section>;
}

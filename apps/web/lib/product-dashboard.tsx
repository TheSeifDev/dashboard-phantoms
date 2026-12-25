import type { ProductPanel } from './product-data';
import { navigationItems, workspaceBase, type ShellWorkspace } from './workspace-navigation';
import { cairoDateInput } from '../../../packages/domain/src/date-time';
import type { GithubSnapshot } from './github-contributions';
import { GithubContributionPanel } from './github-panel';

function HexCluster({ count }: { count: number }) {
  const cells = [[0,0],[1,0],[0,1],[-1,1],[-1,0],[0,-1],[1,-1],[2,0],[1,1],[0,2],[-1,2],[-2,2],
    [-2,1],[-2,0],[-1,-1],[0,-2],[1,-2],[2,-2],[2,-1]];
  const points = Array.from({length:6}, (_,i) => {
    const angle = (i*60-30)*Math.PI/180;
    return `${19*Math.cos(angle)},${19*Math.sin(angle)}`;
  }).join(' ');
  return <svg className="dashboard-hive" viewBox="-100 -100 200 200" aria-hidden="true">
    <circle r="96" fill="none" stroke="var(--shell-line)" strokeDasharray="2 5" />
    {cells.map(([q,r],i) => <polygon key={i} points={points} transform={`translate(${34.6*(q+r/2)} ${30*r})`}
      fill={['#5b5bf7','#7877f9','#9291fc','#484bd8'][i%4]} opacity={i===0 ? 1 : .68} />)}
    <text textAnchor="middle" dominantBaseline="central" fill="white" fontSize="14" fontWeight="700">{count}</text>
  </svg>;
}
const stateIcons: Record<string,string> = {
  assigned:'M4 5h16v15H4z M8 3v4 M16 3v4 M8 12h8 M8 16h5',
  in_progress:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l4 2',
  submitted:'M4 5h16v14H4z M4 13h5l2 3h2l2-3h5 M8 8h8',
  approved:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M8 12l3 3 5-6',
};
function StateIcon({ state }: { state: string }) {
  return <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={stateIcons[state]} /></svg>;
}
export function DashboardView({ workspace, panels, github }: { workspace: ShellWorkspace; panels: ProductPanel[]; github: GithubSnapshot | null }) {
  const assignments = panels.find(p => p.title === 'Recent assignments')?.records ?? [];
  const states = ['assigned','in_progress','submitted','approved'];
  const tasksLink = `${workspaceBase(workspace)}/tasks`;
  const actions = navigationItems(workspace).filter(item => /Tasks|Members|Performance|Meetings/.test(item.label));
  const today = new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date());
  const hour = Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
  const greeting = hour < 5 ? 'Welcome back' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const reviewCount = assignments.filter(a => a.meta === 'submitted').length;
  const overdueCount = assignments.filter(a => a.date && Date.parse(a.date) < Date.now()
    && !['approved','cancelled'].includes(a.meta ?? '')).length;
  return <main className="product-page dashboard-workspace">
    <header className="dashboard-welcome"><div><p className="product-eyebrow"><span className="dashboard-live-dot" />{greeting} · {workspace.label}</p>
      <h1>{workspace.kind === 'member' ? 'Member dashboard' : 'Team dashboard'}</h1>
      <p>Assignments, reviews and team activity in one workspace.</p>
      {assignments.length > 0 && <div className="dashboard-status" aria-label="Recent assignment summary">
        <span data-tone="amber">{reviewCount} under review</span><span data-tone="red">{overdueCount} overdue</span>
      </div>}
      <time dateTime={cairoDateInput(new Date().toISOString())}>{today}</time>
      <nav aria-label="Quick actions">{actions.map(item => <a key={item.href} href={item.href}>{item.label} ↗</a>)}</nav>
    </div><HexCluster count={assignments.length} /></header>
    {panels.some(p => p.title === 'Recent assignments') && <section className="dashboard-metrics" aria-label="Recent assignment states">
      {states.map(state => <article key={state} data-state={state}><span className="dashboard-metric-label">
        <StateIcon state={state} />{state.replaceAll('_',' ')}</span>
      <strong>{assignments.filter(a => a.meta === state).length}</strong></article>)}
    </section>}
    {workspace.kind !== 'team' && <GithubContributionPanel snapshot={github} allowMemberScope={workspace.kind === 'admin'} />}
    <div className="product-panels">{panels.map(panel => <section className="product-panel" key={panel.title}>
      <header><h2>{panel.title}</h2><span>{panel.records.length}</span></header>
      {panel.records.length ? <ul>{panel.records.map((record,index) => <li key={index}>
        {panel.title === 'Recent assignments' && record.href ? <a href={`${tasksLink}/${record.href}`}>{record.title}</a> : <strong>{record.title}</strong>}
        {record.meta && <span className="product-chip">{record.meta.replaceAll('_',' ')}</span>}
      </li>)}</ul> : <p>No records available.</p>}
    </section>)}</div>
  </main>;
}

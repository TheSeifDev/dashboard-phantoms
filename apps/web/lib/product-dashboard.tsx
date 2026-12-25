import type { ProductPanel } from './product-data';
import { navigationItems, workspaceBase, type ShellWorkspace } from './workspace-navigation';
import { cairoDateInput } from '../../../packages/domain/src/date-time';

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
export function DashboardView({ workspace, panels }: { workspace: ShellWorkspace; panels: ProductPanel[] }) {
  const assignments = panels.find(p => p.title === 'Recent assignments')?.records ?? [];
  const states = ['assigned','in_progress','submitted','approved'];
  const tasksLink = `${workspaceBase(workspace)}/tasks`;
  const actions = navigationItems(workspace).filter(item => /Tasks|Members|Performance|Meetings/.test(item.label));
  const today = new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date());
  return <main className="product-page dashboard-workspace">
    <header className="dashboard-welcome"><div><p className="product-eyebrow">PHANTOMS · {workspace.label}</p>
      <h1>{workspace.kind === 'member' ? 'Member dashboard' : 'Team dashboard'}</h1>
      <p>Assignments, reviews and team activity in one workspace.</p>
      <time dateTime={cairoDateInput(new Date().toISOString())}>{today}</time>
      <nav aria-label="Quick actions">{actions.map(item => <a key={item.href} href={item.href}>{item.label} ↗</a>)}</nav>
    </div><HexCluster count={assignments.length} /></header>
    {panels.some(p => p.title === 'Recent assignments') && <section className="dashboard-metrics" aria-label="Recent assignment states">
      {states.map(state => <article key={state}><span>{state.replaceAll('_',' ')}</span>
        <strong>{assignments.filter(a => a.meta === state).length}</strong></article>)}
    </section>}
    <div className="product-panels">{panels.map(panel => <section className="product-panel" key={panel.title}>
      <header><h2>{panel.title}</h2><span>{panel.records.length}</span></header>
      {panel.records.length ? <ul>{panel.records.map((record,index) => <li key={index}>
        {panel.title === 'Recent assignments' && record.href ? <a href={`${tasksLink}/${record.href}`}>{record.title}</a> : <strong>{record.title}</strong>}
        {record.meta && <span className="product-chip">{record.meta.replaceAll('_',' ')}</span>}
      </li>)}</ul> : <p>No records available.</p>}
    </section>)}</div>
  </main>;
}

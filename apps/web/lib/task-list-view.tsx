'use client';
import { useState } from 'react';
import { formatCairoDateTime } from '../../../packages/domain/src/date-time';
type TaskRow = {assignmentId:string;title:string;state:string;deadline?:string|null};
export function TaskListView({rows,base}: {rows:TaskRow[];base:string}) {
  const [query,setQuery] = useState('');
  const [state,setState] = useState('');
  const filtered = rows.filter(row => row.title.toLowerCase().includes(query.toLowerCase()) && (!state || row.state === state));
  return <><div className="task-filters"><label>Search tasks<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
    <label>Status<select value={state} onChange={e => setState(e.target.value)}><option value="">All statuses</option>
      {['assigned','in_progress','submitted','revision_requested','approved'].map(s => <option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</select></label></div>
    {!filtered.length ? <p className="product-empty">{query || state ? 'No matching tasks.' : 'No tasks available.'}</p> :
      <ul className="task-list-cards">{filtered.map(row => <li key={row.assignmentId}>
        <a href={`${base}/${row.assignmentId}`}>{row.title}</a><span className="product-chip">{row.state.replaceAll('_',' ')}</span>
        {row.deadline && <time dateTime={row.deadline}>Due {formatCairoDateTime(row.deadline)}</time>}
      </li>)}</ul>}</>;
}

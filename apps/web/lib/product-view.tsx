'use client';
import { useState } from 'react';
import type { ProductPanel } from './product-data';
import { formatCairoDateTime } from '../../../packages/domain/src/date-time';
import { safeHttpUrl } from '../../../packages/domain/src/safe-url';

function displayDate(value: string) {
  try { return formatCairoDateTime(value); } catch { return value; }
}
export function ProductView({ title, subtitle, panels, projectBase, tabs, activeTab }: {
  title: string; subtitle: string; panels: ProductPanel[]; projectBase?: string; tabs?: string[]; activeTab?: string;
}) {
  const [query, setQuery] = useState('');
  return <main className="product-page">
    <header className="product-heading"><div><p className="product-eyebrow">{subtitle}</p><h1>{title}</h1></div>
      <label className="product-filter">Filter records<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
    </header>
    {tabs && <nav className="product-tabs" aria-label="Sections">{tabs.map(tab =>
      <a key={tab} aria-current={tab === activeTab ? 'page' : undefined} href={`?tab=${tab}`}>{tab}</a>)}</nav>}
    <div className="product-panels">{panels.map(panel => {
      const records = panel.records.filter(record => Object.values(record).join(' ').toLowerCase().includes(query.toLowerCase()));
      return <section className="product-panel" key={panel.title}>
        <header><h2>{panel.title}</h2><span>{records.length}</span></header>
        {records.length === 0 ? <p className="product-empty">{query ? 'No matching records.' : 'No records available.'}</p> :
          <ul>{records.map((record, index) => <li key={`${record.title}:${index}`}>
            <div className="product-record-title">{projectBase && record.href ? <a href={`${projectBase}/projects/${record.href}`}>{record.title}</a> : <strong>{record.title}</strong>}
              {record.meta && <span className="product-chip">{record.meta}</span>}</div>
            {record.detail && <p>{record.detail}</p>}
            {record.date && <time dateTime={record.date}>{displayDate(record.date)}</time>}
            {record.url && safeHttpUrl(record.url) && <a href={safeHttpUrl(record.url)!} target="_blank" rel="noreferrer">Open link ↗</a>}
          </li>)}</ul>}
      </section>;
    })}</div>
  </main>;
}

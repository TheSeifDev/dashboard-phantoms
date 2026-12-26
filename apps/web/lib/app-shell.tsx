'use client';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { navigationItems, workspaceBase, workspaceFromLocation, type ShellWorkspace } from './workspace-navigation';
import { SignOut } from './sign-out';

const icons: Record<string, string> = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  tasks: 'M4 6l2 2 4-4 M12 6h8 M4 13l2 2 4-4 M12 13h8 M4 20h16',
  users: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M20 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8',
  chart: 'M4 20h16 M7 16v-5 M12 16V5 M17 16V8',
  folder: 'M3 6h7l2 3h9v11H3z',
  code: 'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 4l-4 16',
  wallet: 'M3 6h16v14H3z M15 11h6v5h-6z',
  calendar: 'M4 6h16v15H4z M4 10h16 M8 3v5 M16 3v5',
  bell: 'M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2',
  search: 'M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14 M15 15l6 6',
};
function Icon({ name }: { name: string }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name] ?? icons.grid} /></svg>;
}
function Brand() {
  return <span className="shell-brand"><svg viewBox="0 0 40 40" aria-hidden="true" width="35" height="35">
    <path fill="currentColor" d="M20 1 37 10.5v19L20 39 3 29.5v-19z" /><path fill="var(--shell-panel)" d="m20 7 11.5 6.5v13L20 33 8.5 26.5v-13z" />
    <path fill="currentColor" d="m13 15 7-4 7 4v5l-7-4-3 1.7V22l10 5-7 4-7-4z" />
  </svg><strong>PHANTOMS</strong></span>;
}
export function AppShell({ children, workspaces, email }: { children: ReactNode; workspaces: ShellWorkspace[]; email: string | null }) {
  const pathname = usePathname();
  const current = workspaceFromLocation(pathname, workspaces);
  const items = current ? navigationItems(current) : [];
  const [mobile, setMobile] = useState(false);
  const [query, setQuery] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const results = useMemo(() => workspaces.flatMap(workspace => navigationItems(workspace)
    .map(item => ({ ...item, workspace: workspace.label })))
    .filter(item => `${item.label} ${item.workspace}`.toLowerCase().includes(query.toLowerCase())), [workspaces, query]);
  const openSearch = () => { setQuery(''); dialog.current?.showModal(); };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setQuery('');
        if (!dialog.current?.open) dialog.current?.showModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const links = <nav aria-label="Workspace navigation" className="shell-links">
    {items.map(item => <a key={item.href} href={item.href} onClick={() => setMobile(false)}
      aria-current={pathname === item.href ? 'page' : undefined}><Icon name={item.icon} />{item.label}</a>)}
  </nav>;
  const crumbs = pathname.split('/').filter(Boolean).filter(part => !/^[0-9a-f-]{36}$/i.test(part));
  return <div className="app-shell">
    <a className="shell-skip" href="#shell-content">Skip to content</a>
    <aside className={`shell-sidebar ${mobile ? 'shell-sidebar--open' : ''}`}>
      <a href="/" onClick={() => setMobile(false)} aria-label="PHANTOMS home"><Brand /></a>
      <button className="shell-close" type="button" aria-label="Close navigation" onClick={() => setMobile(false)}>×</button>
      <details className="shell-switcher"><summary><span>Workspace</span><strong>{current?.label ?? 'Choose workspace'}</strong></summary>
        <nav aria-label="Switch workspace">{workspaces.map(workspace => <a key={workspaceBase(workspace)}
          href={workspace.kind === 'member' ? '/member' : navigationItems(workspace)[0]?.href ?? '/'}>
          {workspace.label}</a>)}</nav>
      </details>
      {links}
      <div className="shell-account"><span>{email ?? 'Signed in'}</span><a href="/account/settings">Account settings</a><SignOut /></div>
    </aside>
    {mobile && <button className="shell-overlay" aria-label="Dismiss navigation backdrop" tabIndex={-1} onClick={() => setMobile(false)} />}
    <div className="shell-body"><header className="shell-header">
      <button className="shell-menu" type="button" aria-label="Open navigation" aria-expanded={mobile} onClick={() => setMobile(!mobile)}>☰</button>
      <nav aria-label="Breadcrumb" className="shell-crumbs"><a href="/">Workspaces</a>
        {crumbs.map((part, index) => <span key={index}> / {part.replaceAll('-', ' ')}</span>)}</nav>
      {workspaces.some(w => w.kind === 'member') && <a className="shell-notifications" href="/member/notifications" aria-label="Notification center"><Icon name="bell" /></a>}
      <button className="shell-search" type="button" aria-label="Search" onClick={openSearch}><Icon name="search" /> <span>Search</span> <kbd>⌘ K</kbd></button>
    </header><div id="shell-content" className="shell-content">{children}</div></div>
    <dialog ref={dialog} className="shell-dialog"><div className="shell-dialog-head"><h2>Search workspaces</h2>
      <button type="button" onClick={() => dialog.current?.close()} aria-label="Close search">×</button></div>
      <label>Search pages<input autoFocus value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className="shell-results">{results.length ? results.map(item => <a key={`${item.workspace}:${item.href}`} href={item.href}
        onClick={() => dialog.current?.close()}>{item.label}<small>{item.workspace}</small></a>) : <p>No matching pages.</p>}</div>
    </dialog>
  </div>;
}

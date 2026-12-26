import type { ReactNode } from 'react';
import '../../../packages/ui/src/tokens.css';
import './shell.css';
import './github-panel.css';
import './auth.css';
import { AppShell } from '../lib/app-shell';
import { shellData } from '../lib/shell-data';

export const metadata = { title: 'PHANTOMS Workspace' };
export default async function RootLayout({ children }: { children: ReactNode }) {
  const data = await shellData();
  return <html lang="en"><body style={{ margin: 0, background: 'var(--ph-bg)', color: 'var(--ph-text)', fontFamily: 'var(--ph-font-sans)' }}>
    {data ? <AppShell workspaces={data.workspaces} email={data.email}>{children}</AppShell> : children}
  </body></html>;
}

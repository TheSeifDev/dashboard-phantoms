import type { ReactNode } from 'react';
import { PhantomsShell } from '../../src/next/components/PhantomsShell';
import { requireWorkspace } from '../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const { data } = await requireWorkspace('admin');
  return (
    <PhantomsShell workspaces={data.workspaces} identity={data.identity}>
      {children}
    </PhantomsShell>
  );
}

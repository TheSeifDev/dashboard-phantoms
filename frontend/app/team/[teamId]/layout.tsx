import type { ReactNode } from 'react';
import { PhantomsShell } from '../../../src/next/components/PhantomsShell';
import { requireWorkspace } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function TeamWorkspaceLayout({
  params,
  children,
}: {
  params: Promise<{ teamId: string }>;
  children: ReactNode;
}) {
  const { teamId } = await params;
  const { data } = await requireWorkspace('team', teamId);
  return (
    <PhantomsShell workspaces={data.workspaces} identity={data.identity}>
      {children}
    </PhantomsShell>
  );
}

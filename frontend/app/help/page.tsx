import { HelpCenterView } from '../../src/next/components/HelpCenterView';
import { PhantomsShell } from '../../src/next/components/PhantomsShell';
import { requireShellSession } from '../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function HelpCenterPage() {
  const data = await requireShellSession();
  return (
    <PhantomsShell workspaces={data.workspaces} identity={data.identity}>
      <HelpCenterView />
    </PhantomsShell>
  );
}

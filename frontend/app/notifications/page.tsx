import { NotificationsInboxView } from '../../src/next/components/NotificationsInboxView';
import { PhantomsShell } from '../../src/next/components/PhantomsShell';
import { loadMemberInbox, requireShellSession } from '../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function NotificationsPage() {
  const data = await requireShellSession();
  const items = await loadMemberInbox();

  return (
    <PhantomsShell workspaces={data.workspaces} identity={data.identity}>
      <NotificationsInboxView items={items} />
    </PhantomsShell>
  );
}

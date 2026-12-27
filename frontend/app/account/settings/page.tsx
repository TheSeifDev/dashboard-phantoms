import { AccountProfileView } from '../../../src/next/components/AccountProfileView';
import { PhantomsShell } from '../../../src/next/components/PhantomsShell';
import { loadAccountProfile } from '../../../src/next/server/profile-data';
import { requireShellSession } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AccountSettingsPage() {
  const data = await requireShellSession();
  const workspaceLabels = data.workspaces.map((w) => w.label);
  const roleLabel = data.workspaces[0]?.roleLabel ?? 'Member';
  const profile = await loadAccountProfile(data.memberId, data.email, workspaceLabels);
  return (
    <PhantomsShell workspaces={data.workspaces} identity={data.identity}>
      <AccountProfileView profile={profile} roleLabel={roleLabel} />
    </PhantomsShell>
  );
}

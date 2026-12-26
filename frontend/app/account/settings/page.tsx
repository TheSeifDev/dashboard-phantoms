import { ChangePasswordCard } from '../../../src/next/components/AuthViews';
import { PhantomsShell } from '../../../src/next/components/PhantomsShell';
import { requireShellSession } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AccountSettingsPage() {
  const data = await requireShellSession();
  return (
    <PhantomsShell workspaces={data.workspaces} email={data.email}>
      <div className="ph-page">
        <section className="ph-page-header">
          <div>
            <span className="ph-page-kicker">Account Security</span>
            <h1 className="ph-page-title">Account & Password Security</h1>
            <p className="ph-page-desc">
              Update your password or manage active workspace sessions ({data.email ?? 'Signed in'}).
            </p>
          </div>
        </section>
        <ChangePasswordCard />
      </div>
    </PhantomsShell>
  );
}

import { shellData } from '../../../lib/shell-data';
import { SignOut } from '../../../lib/sign-out';

export default async function AccountSettings() {
  const data = await shellData();
  if (!data) return <main className="product-page"><h1>Session expired</h1><a href="/login">Sign in</a></main>;
  const member = data.workspaces.some(workspace => workspace.kind === 'member');
  return <main className="product-page"><header className="product-heading"><h1>Account settings</h1></header>
    <section className="product-panel"><h2>Current session</h2><p>{data.email ?? 'Signed in'}</p>
      <p>Workspace access is managed by your current permissions.</p><SignOut />
    </section>
    {member && <section className="product-panel"><h2>Member profile and password</h2>
      <p>Manage your member details and password in your Member Portal.</p><a href="/member/settings">Open member settings</a>
    </section>}
    <section className="product-panel"><h2>Account recovery</h2>
      <p>Request a recovery link if you have lost access to your account.</p><a href="/forgot-password">Account recovery</a>
    </section>
  </main>;
}

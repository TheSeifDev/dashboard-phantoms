import { shellData } from '../../../../lib/shell-data';
import { MemberExperience } from '../../../../lib/member-experience';

export default async function MemberExperiencePage() {
  const data = await shellData();
  if (!data) return <main className="product-page"><h1>Session expired</h1><a href="/login">Sign in</a></main>;
  if (!data.workspaces.some(w => w.kind === 'admin' && w.permissions.includes('members')))
    return <main className="product-page"><h1>Access denied</h1><a href="/">Workspaces</a></main>;
  return <MemberExperience />;
}

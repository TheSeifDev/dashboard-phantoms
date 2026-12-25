import { shellData } from '../../../lib/shell-data';
import { Assistant } from '../../../lib/assistant';
export default async function Page() {
  const data = await shellData();
  if (!data) return <main><h1>Session expired</h1><a href="/login">Sign in again</a></main>;
  if (!data.workspaces.some(w => w.kind === 'admin' && w.permissions.includes('ai_assistant')))
    return <main><h1>Access denied</h1><a href="/">Workspaces</a></main>;
  return <Assistant />;
}

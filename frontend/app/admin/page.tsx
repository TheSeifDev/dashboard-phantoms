import { redirect } from 'next/navigation';
import { workspaceLandingHref } from '../../src/next/server/navigation';
import { requireWorkspace } from '../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminIndexPage() {
  const { workspace } = await requireWorkspace('admin');
  redirect(workspaceLandingHref(workspace));
}

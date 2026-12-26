import { AiAssistantView } from '../../../src/next/components/AiAssistantView';
import { assertNavAllowed, requireWorkspace } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminAssistantPage() {
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, '/admin/assistant');
  return <AiAssistantView />;
}

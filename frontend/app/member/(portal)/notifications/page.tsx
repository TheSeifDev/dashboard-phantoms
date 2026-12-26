import { NotificationsInboxView } from '../../../../src/next/components/NotificationsInboxView';
import { loadMemberInbox, requireWorkspace } from '../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function MemberNotificationsPage() {
  await requireWorkspace('member');
  const items = await loadMemberInbox();
  return <NotificationsInboxView items={items} />;
}

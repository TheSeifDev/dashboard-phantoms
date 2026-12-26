import { InvitationForm } from '../../lib/invitation-form';
export const metadata = { referrer: 'no-referrer' as const };
export default function Page() { return <InvitationForm reset />; }

import { InvitationFormView } from '../../../src/next/components/AuthViews';

export default async function JoinTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <InvitationFormView mode="join" initialToken={token} />;
}

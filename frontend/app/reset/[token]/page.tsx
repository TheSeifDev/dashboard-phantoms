import { InvitationFormView } from '../../../src/next/components/AuthViews';

export default async function ResetTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <InvitationFormView mode="reset" initialToken={token} />;
}

import { redirect } from 'next/navigation';
import { UnifiedLoginView } from '../../src/next/components/AuthViews';
import { shellData } from '../../src/next/server/shell';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const data = await shellData();
  if (data) redirect(data.defaultHref);
  return <UnifiedLoginView />;
}

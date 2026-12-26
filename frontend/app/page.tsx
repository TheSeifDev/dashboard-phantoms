import { redirect } from 'next/navigation';
import { shellData } from '../src/next/server/shell';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const data = await shellData();
  if (!data) redirect('/login');
  redirect(data.defaultHref);
}

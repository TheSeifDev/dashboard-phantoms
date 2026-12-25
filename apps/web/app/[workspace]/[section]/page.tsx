import { ProductRoute } from '../../../lib/product-route';
export default async function Page({ params, searchParams }: {
  params: Promise<{ workspace: string; section: string }>; searchParams: Promise<{ tab?: string; year?: string; member?: string }>;
}) {
  const { workspace, section } = await params;
  const { tab, year, member } = await searchParams;
  return <ProductRoute kind={workspace} section={section} tab={tab} year={year} member={member} />;
}

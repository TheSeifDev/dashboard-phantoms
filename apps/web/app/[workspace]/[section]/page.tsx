import { ProductRoute } from '../../../lib/product-route';
export default async function Page({ params, searchParams }: {
  params: Promise<{ workspace: string; section: string }>; searchParams: Promise<{ tab?: string }>;
}) {
  const { workspace, section } = await params;
  const { tab } = await searchParams;
  return <ProductRoute kind={workspace} section={section} tab={tab} />;
}

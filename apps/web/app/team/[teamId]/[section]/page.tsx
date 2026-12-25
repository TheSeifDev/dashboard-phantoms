import { ProductRoute } from '../../../../lib/product-route';
export default async function Page({ params }: { params: Promise<{ teamId: string; section: string }> }) {
  const { teamId, section } = await params;
  return <ProductRoute kind="team" section={section} teamId={teamId} />;
}

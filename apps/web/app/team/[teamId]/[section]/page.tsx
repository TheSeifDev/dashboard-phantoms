import { ProductRoute } from '../../../../lib/product-route';
export default async function Page({ params, searchParams }: { params: Promise<{ teamId: string; section: string }>; searchParams: Promise<{year?:string}> }) {
  const { teamId, section } = await params;
  return <ProductRoute kind="team" section={section} teamId={teamId} year={(await searchParams).year} />;
}

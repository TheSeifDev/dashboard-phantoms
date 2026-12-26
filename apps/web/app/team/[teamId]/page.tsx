import { ProductRoute } from '../../../lib/product-route';
export default async function Page({ params }: { params: Promise<{ teamId: string }> }) {
  return <ProductRoute kind="team" section="" teamId={(await params).teamId} />;
}

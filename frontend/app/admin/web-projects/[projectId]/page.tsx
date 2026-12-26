import { notFound } from 'next/navigation';
import { ProductSectionView } from '../../../../src/next/components/ProductSectionView';
import { GatewayError } from '../../../../src/next/server/gateway';
import { productCommands } from '../../../../src/next/server/product-commands';
import { productProject } from '../../../../src/next/server/product-data';

export const dynamic = 'force-dynamic';

export default async function AdminWebProjectDetailPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const data = await productProject('admin', projectId).catch((err) => {
    if (err instanceof GatewayError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  });
  return (
    <ProductSectionView
      kicker="Web Project Studio"
      kickerAr="إدارة مشروع ويب"
      title={data.title}
      description={`Status: ${data.status} · Priority: ${data.priority}`}
      kind="admin"
      section="project-detail"
      projectId={projectId}
      panels={data.panels}
      commands={productCommands('admin', 'project-detail')}
      initial={{}}
      choices={data.choices}
      initialByChoice={data.initialByChoice}
    />
  );
}

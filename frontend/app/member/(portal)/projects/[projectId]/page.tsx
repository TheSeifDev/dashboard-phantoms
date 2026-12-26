import { notFound } from 'next/navigation';
import { ProductSectionView } from '../../../../../src/next/components/ProductSectionView';
import { GatewayError } from '../../../../../src/next/server/gateway';
import { productCommands } from '../../../../../src/next/server/product-commands';
import { productProject } from '../../../../../src/next/server/product-data';
import { requireWorkspace } from '../../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function MemberProjectDetailPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  await requireWorkspace('member');
  const { projectId } = await params;
  const data = await productProject('member', projectId).catch((err) => {
    if (err instanceof GatewayError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  });
  return (
    <ProductSectionView
      kicker="Web Project Workspace"
      kickerAr="مساحة مشروع الويب"
      title={data.title}
      description={`Status: ${data.status} · Priority: ${data.priority}`}
      kind="member"
      section="project-detail"
      projectId={projectId}
      panels={data.panels}
      commands={data.canContribute ? productCommands('member', 'project-detail') : []}
      initial={{}}
      choices={data.choices}
      initialByChoice={data.initialByChoice}
    />
  );
}

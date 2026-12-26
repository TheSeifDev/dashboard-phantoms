import { notFound } from 'next/navigation';
import { ProductSectionView } from '../../../../src/next/components/ProductSectionView';
import { GatewayError } from '../../../../src/next/server/gateway';
import { productCommands } from '../../../../src/next/server/product-commands';
import { productTeam } from '../../../../src/next/server/product-data';

export const dynamic = 'force-dynamic';

export default async function AdminTeamDetailPage({
  params,
}: {
  params: Promise<{ teamId: string }>;
}) {
  const { teamId } = await params;
  const data = await productTeam(teamId).catch((err) => {
    if (err instanceof GatewayError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  });
  return (
    <ProductSectionView
      kicker="Team Governance"
      kickerAr="إدارة الفريق"
      title={data.title}
      description="Team profile, leadership seats, roster, ranking, and member assignments."
      descriptionAr="ملف الفريق ومقاعد القيادة وقائمة الأعضاء والترتيب والتكليفات."
      kind="admin"
      section="team-detail"
      teamId={teamId}
      panels={data.panels}
      commands={data.editable ? productCommands('admin', 'team-detail') : []}
      initial={data.initial}
      choices={data.choices}
      initialByChoice={{}}
    />
  );
}

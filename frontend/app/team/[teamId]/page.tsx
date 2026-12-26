import { ProductSectionView } from '../../../src/next/components/ProductSectionView';
import { productSection } from '../../../src/next/server/product-data';
import { requireWorkspace } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function TeamOverviewPage({
  params,
}: {
  params: Promise<{ teamId: string }>;
}) {
  const { teamId } = await params;
  const { workspace } = await requireWorkspace('team', teamId);
  const data = await productSection('team', '', teamId);
  return (
    <ProductSectionView
      kicker="Team Workspace"
      kickerAr="مساحة الفريق"
      title={workspace.label}
      titleAr={workspace.labelAr}
      description="Live team roster, task review queue, and operational metrics."
      descriptionAr="أعضاء الفريق وطابور مراجعة المهام ومؤشرات التشغيل المباشرة."
      kind="team"
      section=""
      teamId={teamId}
      panels={data.panels}
      commands={[]}
      initial={data.initial}
      choices={data.choices}
      initialByChoice={data.initialByChoice}
      kpis={data.kpis}
      detailLinkPrefix={`/team/${teamId}/tasks`}
    />
  );
}

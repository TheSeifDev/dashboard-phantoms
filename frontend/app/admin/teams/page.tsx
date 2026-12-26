import { ProductSectionView } from '../../../src/next/components/ProductSectionView';
import { productCommands } from '../../../src/next/server/product-commands';
import { productSection } from '../../../src/next/server/product-data';
import { SECTION_META, assertNavAllowed, requireWorkspace } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminTeamsPage() {
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, '/admin/teams');
  const data = await productSection('admin', 'teams');
  const meta = SECTION_META.teams;
  return (
    <ProductSectionView
      kicker={meta.kicker}
      kickerAr={meta.kickerAr}
      title={meta.title}
      titleAr={meta.titleAr}
      description={meta.description}
      descriptionAr={meta.descriptionAr}
      kind="admin"
      section="teams"
      panels={data.panels}
      commands={workspace.permissions.includes('owner') ? productCommands('admin', 'teams') : []}
      initial={data.initial}
      choices={data.choices}
      initialByChoice={data.initialByChoice}
      kpis={data.kpis}
      detailLinkPrefix="/admin/teams"
    />
  );
}

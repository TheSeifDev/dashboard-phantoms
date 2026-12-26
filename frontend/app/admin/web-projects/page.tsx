import { ProductSectionView } from '../../../src/next/components/ProductSectionView';
import { productCommands } from '../../../src/next/server/product-commands';
import { productSection } from '../../../src/next/server/product-data';
import { SECTION_META, assertNavAllowed, requireWorkspace } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminWebProjectsPage() {
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, '/admin/web-projects');
  const data = await productSection('admin', 'web-projects');
  const meta = SECTION_META['web-projects'];
  return (
    <ProductSectionView
      kicker={meta.kicker}
      kickerAr={meta.kickerAr}
      title={meta.title}
      titleAr={meta.titleAr}
      description={meta.description}
      descriptionAr={meta.descriptionAr}
      kind="admin"
      section="web-projects"
      panels={data.panels}
      commands={productCommands('admin', 'web-projects')}
      initial={data.initial}
      choices={data.choices}
      initialByChoice={data.initialByChoice}
      kpis={data.kpis}
      detailLinkPrefix="/admin/web-projects"
    />
  );
}

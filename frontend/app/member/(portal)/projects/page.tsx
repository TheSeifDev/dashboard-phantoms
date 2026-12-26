import { ProductSectionView } from '../../../../src/next/components/ProductSectionView';
import { productCommands } from '../../../../src/next/server/product-commands';
import { productSection } from '../../../../src/next/server/product-data';
import { SECTION_META, requireWorkspace } from '../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function MemberProjectsPage() {
  await requireWorkspace('member');
  const data = await productSection('member', 'projects');
  const meta = SECTION_META.projects;
  return (
    <ProductSectionView
      kicker={meta.kicker}
      kickerAr={meta.kickerAr}
      title={meta.title}
      titleAr={meta.titleAr}
      description={meta.description}
      descriptionAr={meta.descriptionAr}
      kind="member"
      section="projects"
      panels={data.panels}
      commands={productCommands('member', 'projects')}
      initial={data.initial}
      choices={data.choices}
      initialByChoice={data.initialByChoice}
      kpis={data.kpis}
      detailLinkPrefix="/member/projects"
    />
  );
}

import { ProductSectionView } from '../../../src/next/components/ProductSectionView';
import { productSection } from '../../../src/next/server/product-data';
import { SECTION_META, requireWorkspace } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function MemberOverviewPage() {
  await requireWorkspace('member');
  const data = await productSection('member', '');
  const meta = SECTION_META.overview;
  return (
    <ProductSectionView
      kicker={meta.kicker}
      kickerAr={meta.kickerAr}
      title="Member Portal"
      titleAr="بوابة العضو"
      description={meta.description}
      descriptionAr={meta.descriptionAr}
      kind="member"
      section=""
      panels={data.panels}
      commands={[]}
      initial={data.initial}
      choices={data.choices}
      initialByChoice={data.initialByChoice}
      kpis={data.kpis}
      detailLinkPrefix="/member/tasks"
    />
  );
}

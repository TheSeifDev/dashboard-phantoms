import { AdminMembersExtras } from '../../../src/next/components/AdminMembersExtras';
import { ProductSectionView } from '../../../src/next/components/ProductSectionView';
import { productCommands } from '../../../src/next/server/product-commands';
import { productSection } from '../../../src/next/server/product-data';
import { SECTION_META, assertNavAllowed, requireWorkspace } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminMembersPage() {
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, '/admin/members');
  const data = await productSection('admin', 'members');
  const meta = SECTION_META.members;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <ProductSectionView
        kicker={meta.kicker}
        kickerAr={meta.kickerAr}
        title={meta.title}
        titleAr={meta.titleAr}
        description={meta.description}
        descriptionAr={meta.descriptionAr}
        kind="admin"
        section="members"
        panels={data.panels}
        commands={productCommands('admin', 'members')}
        initial={data.initial}
        choices={data.choices}
        initialByChoice={data.initialByChoice}
        kpis={data.kpis}
      />
      <AdminMembersExtras memberChoices={data.choices.member ?? []} />
    </div>
  );
}

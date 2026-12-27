import { AdminMembersExtras } from '../../../src/next/components/AdminMembersExtras';
import { ProductSectionView } from '../../../src/next/components/ProductSectionView';
import { TeamDirectoryView } from '../../../src/next/components/TeamDirectoryView';
import { productCommands } from '../../../src/next/server/product-commands';
import { productSection } from '../../../src/next/server/product-data';
import { loadTeamDirectoryData } from '../../../src/next/server/team-directory-data';
import { SECTION_META, assertNavAllowed, requireWorkspace } from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

export default async function AdminMembersPage() {
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, '/admin/members');
  const [directory, data] = await Promise.all([
    loadTeamDirectoryData({
      workspace,
      canViewPrivateFields: workspace.permissions.includes('members'),
      canManageTasks: workspace.permissions.includes('tasks'),
      canViewRanking: workspace.permissions.includes('ranking'),
    }),
    productSection('admin', 'members'),
  ]);
  const meta = SECTION_META.members;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      <TeamDirectoryView snapshot={directory} />
      <ProductSectionView
        kicker={meta.kicker}
        kickerAr={meta.kickerAr}
        title="Member Administration & Invites"
        titleAr="إدارة الأعضاء والدعوات"
        description={meta.description}
        descriptionAr={meta.descriptionAr}
        kind="admin"
        section="members"
        panels={data.panels}
        commands={productCommands('admin', 'members')}
        initial={data.initial}
        choices={data.choices}
        initialByChoice={data.initialByChoice}
        kpis={[]}
      />
      <AdminMembersExtras memberChoices={data.choices.member ?? []} />
    </div>
  );
}

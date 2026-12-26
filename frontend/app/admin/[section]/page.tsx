import { notFound } from 'next/navigation';
import { FinanceLedgerView } from '../../../src/next/components/FinanceLedgerView';
import { MeetingsAttendanceView } from '../../../src/next/components/MeetingsAttendanceView';
import { ProductSectionView } from '../../../src/next/components/ProductSectionView';
import { GatewayError } from '../../../src/next/server/gateway';
import { productCommands } from '../../../src/next/server/product-commands';
import { productSection } from '../../../src/next/server/product-data';
import {
  ICPC_TABS,
  SECTION_META,
  assertNavAllowed,
  requireWorkspace,
} from '../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

const ALLOWED_SECTIONS = new Set([
  'performance',
  'icpc',
  'meetings',
  'ledger',
  'references',
  'announcements',
  'communications',
  'access',
]);

export default async function AdminSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { section } = await params;
  if (!ALLOWED_SECTIONS.has(section)) notFound();
  const { workspace } = await requireWorkspace('admin');
  assertNavAllowed(workspace, `/admin/${section}`);
  const { tab } = await searchParams;
  const data = await productSection('admin', section, undefined, tab).catch((err) => {
    if (err instanceof GatewayError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  });
  const meta = SECTION_META[section] ?? {
    kicker: 'Admin',
    kickerAr: 'الإدارة',
    title: section,
    titleAr: section,
    description: '',
    descriptionAr: '',
  };
  const commands =
    section === 'icpc' && !data.icpcCanManage
      ? []
      : productCommands('admin', section).filter(
          (cmd) =>
            !(
              section === 'performance' &&
              cmd.id === 'note' &&
              !workspace.permissions.includes('notes')
            ),
        );
  const activeTab =
    section === 'icpc'
      ? ICPC_TABS.some((t) => t.key === tab)
        ? tab
        : 'overview'
      : undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {section === 'ledger' && (
        <FinanceLedgerView
          panels={data.panels}
          memberChoices={data.choices.member ?? []}
        />
      )}
      {section === 'meetings' && (
        <MeetingsAttendanceView
          meetingChoices={data.choices.meeting ?? []}
          canRecord={workspace.permissions.includes('members')}
        />
      )}
      <ProductSectionView
        kicker={meta.kicker}
        kickerAr={meta.kickerAr}
        title={section === 'ledger' ? 'Record Financial Entry & Adjustments' : meta.title}
        titleAr={section === 'ledger' ? 'تسجيل قيد مالي أو تسوية' : meta.titleAr}
        description={meta.description}
        descriptionAr={meta.descriptionAr}
        kind="admin"
        section={section}
        panels={data.panels}
        commands={commands}
        initial={data.initial}
        choices={data.choices}
        initialByChoice={data.initialByChoice}
        kpis={section === 'ledger' ? [] : data.kpis}
        tabs={
          section === 'icpc'
            ? ICPC_TABS.map((t) => ({ ...t, href: `/admin/icpc?tab=${t.key}` }))
            : undefined
        }
        activeTab={activeTab}
      />
    </div>
  );
}

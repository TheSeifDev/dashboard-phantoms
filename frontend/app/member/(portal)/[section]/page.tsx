import { notFound } from 'next/navigation';
import { MemberAttendanceCard } from '../../../../src/next/components/MemberAttendanceCard';
import { ProductSectionView } from '../../../../src/next/components/ProductSectionView';
import { GatewayError } from '../../../../src/next/server/gateway';
import { productCommands } from '../../../../src/next/server/product-commands';
import { productSection } from '../../../../src/next/server/product-data';
import {
  ICPC_TABS,
  SECTION_META,
  requireWorkspace,
} from '../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

const ALLOWED_SECTIONS = new Set([
  'performance',
  'team',
  'icpc',
  'meetings',
  'ledger',
  'references',
  'settings',
]);

export default async function MemberSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { section } = await params;
  if (!ALLOWED_SECTIONS.has(section)) notFound();
  await requireWorkspace('member');
  const { tab } = await searchParams;
  const data = await productSection('member', section, undefined, tab).catch((err) => {
    if (err instanceof GatewayError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  });
  const meta = SECTION_META[section] ?? {
    kicker: 'Member Portal',
    kickerAr: 'بوابة العضو',
    title: section,
    titleAr: section,
    description: '',
    descriptionAr: '',
  };
  const activeTab =
    section === 'icpc'
      ? ICPC_TABS.some((t) => t.key === tab)
        ? tab
        : 'overview'
      : undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {section === 'meetings' && data.attendanceCard && (
        <MemberAttendanceCard card={data.attendanceCard} />
      )}
      <ProductSectionView
        kicker={meta.kicker}
        kickerAr={meta.kickerAr}
        title={meta.title}
        titleAr={meta.titleAr}
        description={meta.description}
        descriptionAr={meta.descriptionAr}
        kind="member"
        section={section}
        panels={data.panels}
        commands={productCommands('member', section)}
        initial={data.initial}
        choices={data.choices}
        initialByChoice={data.initialByChoice}
        kpis={data.kpis}
        tabs={
          section === 'icpc'
            ? ICPC_TABS.map((t) => ({ ...t, href: `/member/icpc?tab=${t.key}` }))
            : undefined
        }
        activeTab={activeTab}
        />
    </div>
  );
}

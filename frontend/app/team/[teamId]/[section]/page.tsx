import { notFound } from 'next/navigation';
import { ProductSectionView } from '../../../../src/next/components/ProductSectionView';
import { GatewayError } from '../../../../src/next/server/gateway';
import { productCommands } from '../../../../src/next/server/product-commands';
import { productSection } from '../../../../src/next/server/product-data';
import {
  SECTION_META,
  assertNavAllowed,
  requireWorkspace,
} from '../../../../src/next/server/workspace-helpers';

export const dynamic = 'force-dynamic';

const ALLOWED_SECTIONS = new Set([
  'performance',
  'members',
  'plan',
  'notes',
  'announcements',
  'ledger',
]);

export default async function TeamSectionPage({
  params,
}: {
  params: Promise<{ teamId: string; section: string }>;
}) {
  const { teamId, section } = await params;
  if (!ALLOWED_SECTIONS.has(section)) notFound();
  const { workspace } = await requireWorkspace('team', teamId);
  assertNavAllowed(workspace, `/team/${teamId}/${section}`);
  const data = await productSection('team', section, teamId).catch((err) => {
    if (err instanceof GatewayError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  });
  const meta = SECTION_META[section] ?? {
    kicker: 'Team Workspace',
    kickerAr: 'مساحة الفريق',
    title: section,
    titleAr: section,
    description: '',
    descriptionAr: '',
  };
  return (
    <ProductSectionView
      kicker={meta.kicker}
      kickerAr={meta.kickerAr}
      title={meta.title}
      titleAr={meta.titleAr}
      description={meta.description}
      descriptionAr={meta.descriptionAr}
      kind="team"
      section={section}
      teamId={teamId}
      panels={data.panels}
      commands={productCommands('team', section)}
      initial={data.initial}
      choices={data.choices}
      initialByChoice={data.initialByChoice}
      kpis={data.kpis}
    />
  );
}

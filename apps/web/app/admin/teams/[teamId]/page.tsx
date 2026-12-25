import { notFound } from 'next/navigation';
import { productTeam } from '../../../../lib/product-data';
import { ProductView } from '../../../../lib/product-view';
import { GatewayError } from '../../../../lib/task-gateway';
export default async function Page({ params }: { params: Promise<{ teamId: string }> }) {
  try {
    const {teamId} = await params;
    const result = await productTeam(teamId);
    return <ProductView title={result.title} subtitle={result.workspace.label} panels={result.panels}
      editor={result.editable ? {kind:'admin',teamId,section:'team-detail',initial:result.initial,choices:result.choices} : undefined} />;
  } catch (error) {
    if (error instanceof GatewayError && error.status === 404) notFound();
    if (error instanceof GatewayError && error.status === 401) return <main><h1>Session expired</h1><a href="/login">Sign in again</a></main>;
    if (error instanceof GatewayError && error.status === 403) return <main><h1>Access denied</h1><a href="/">Workspaces</a></main>;
    throw error;
  }
}

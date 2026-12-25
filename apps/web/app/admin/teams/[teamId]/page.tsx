import { notFound } from 'next/navigation';
import { productTeam } from '../../../../lib/product-data';
import { ProductView } from '../../../../lib/product-view';
import { GatewayError } from '../../../../lib/task-gateway';
export default async function Page({ params }: { params: Promise<{ teamId: string }> }) {
  try {
    const result = await productTeam((await params).teamId);
    return <ProductView title={result.title} subtitle={result.workspace.label} panels={result.panels} />;
  } catch (error) {
    if (error instanceof GatewayError && error.status === 404) notFound();
    if (error instanceof GatewayError && error.status === 401) return <main><h1>Session expired</h1><a href="/login">Sign in again</a></main>;
    if (error instanceof GatewayError && error.status === 403) return <main><h1>Access denied</h1><a href="/">Workspaces</a></main>;
    throw error;
  }
}

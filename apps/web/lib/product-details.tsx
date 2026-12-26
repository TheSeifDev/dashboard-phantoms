import { notFound } from 'next/navigation';
import { productProject } from './product-data';
import { ProductView } from './product-view';
import { GatewayError } from './task-gateway';

export async function ProjectDetail({ kind, id }: { kind: string; id: string }) {
  try {
    const result = await productProject(kind, id);
    return <ProductView title={result.title} subtitle={result.workspace.label} panels={result.panels}
      editor={{kind,projectId:id,section:'project-detail',choices:result.choices,initialByChoice:result.initialByChoice,
        ...(kind === 'member' && !result.canContribute ? {commandIds:[]} : {})}} />;
  } catch (error) {
    if (error instanceof GatewayError && error.status === 404) notFound();
    if (error instanceof GatewayError && error.status === 401) return <main className="product-page"><h1>Session expired</h1><a href="/login">Sign in again</a></main>;
    if (error instanceof GatewayError && error.status === 403) return <main className="product-page"><h1>Access denied</h1><a href="/">Workspaces</a></main>;
    throw error;
  }
}

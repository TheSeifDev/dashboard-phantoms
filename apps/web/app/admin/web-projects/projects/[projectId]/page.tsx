import { ProjectDetail } from '../../../../../lib/product-details';
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  return <ProjectDetail kind="admin" id={(await params).projectId} />;
}

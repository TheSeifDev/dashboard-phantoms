import { formatCairoDateTime } from '../../../../../packages/domain/src/date-time';
import { GatewayError, rpc, sessionToken, uuid } from '../../../lib/task-gateway';
import { InboxRead } from '../../../lib/inbox-read';

export default async function Notifications() {
  try {
    const token = await sessionToken();
    const tasks = await rpc('work_my_notifications', {}, token) as Array<{
      eventId:string; type:string; assignmentId:string; createdAt:string; readAt:string|null;
    }>;
    const announcements = await rpc('product_my_announcements', {}, token) as Array<{
      id:number; title:string; content:string; priority:string; created_at:string; read:boolean;
    }>;
    return <main className="product-page"><header className="product-heading"><div><p className="product-eyebrow">Member workspace</p>
      <h1>My notifications</h1></div></header><div className="product-panels">
      <section className="product-panel"><h2>Task activity</h2>{tasks.length ? <ul>{tasks.filter(t => uuid.test(t.assignmentId)).map(t =>
        <li key={t.eventId}><a href={`/member/tasks/${t.assignmentId}`}>{t.type.replaceAll('_',' ')}</a>
          <p>{formatCairoDateTime(t.createdAt)}</p><InboxRead kind="task" id={t.eventId} read={!!t.readAt} /></li>)}</ul> : <p>No task notifications yet.</p>}</section>
      <section className="product-panel"><h2>Announcements</h2>{announcements.length ? <ul>{announcements.map(a =>
        <li key={a.id}><strong>{a.title}</strong> <span className="product-chip">{a.priority}</span><p>{a.content}</p>
          <p>{formatCairoDateTime(a.created_at)}</p><InboxRead kind="announcement" id={String(a.id)} read={a.read} /></li>)}</ul> : <p>No announcements yet.</p>}</section>
    </div></main>;
  } catch (error) {
    if (error instanceof GatewayError && error.status === 401) return <main className="product-page"><h1>Session expired</h1><a href="/login">Sign in again</a></main>;
    if (error instanceof GatewayError && error.status === 403) return <main className="product-page"><h1>Access denied</h1><a href="/">Workspaces</a></main>;
    throw error;
  }
}

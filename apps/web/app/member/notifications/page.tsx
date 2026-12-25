import { formatCairoDateTime } from '../../../../../packages/domain/src/date-time';
import { GatewayError, rpc, sessionToken, uuid } from '../../../lib/task-gateway';

export default async function Notifications() {
  try {
    const rows = await rpc('work_my_notifications', {}, await sessionToken()) as Array<{
      eventId: string; type: string; assignmentId: string; createdAt: string;
    }>;
    return <main className="work-page"><a href="/">Workspaces</a><h1>My notifications</h1>
      {rows.length === 0 && <p>No notifications yet.</p>}
      <ul>{rows.filter(row => uuid.test(row.assignmentId)).map(row => <li key={row.eventId}>
        <a href={`/member/tasks/${row.assignmentId}`}>{row.type.replaceAll('_', ' ')}</a>
        {' · '}<time dateTime={row.createdAt}>{formatCairoDateTime(row.createdAt)}</time>
      </li>)}</ul></main>;
  } catch (error) {
    if (error instanceof GatewayError && error.status === 401) return <main className="work-page">
      <p>Session expired.</p><a href="/login">Sign in</a></main>;
    if (error instanceof GatewayError && error.status === 403) return <main className="work-page">
      <h1>Access denied</h1><a href="/">Workspaces</a></main>;
    throw error;
  }
}

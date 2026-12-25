import { useState } from 'react';
import type { FormEvent } from 'react';
import { formatCairoDateTime } from '../../domain/src/date-time.ts';
import { safeHttpUrl } from '../../domain/src/safe-url.ts';
import type { TaskEvent, WorkAssignment, WorkReview, WorkSubmission, WorkTask } from '../../domain/src/task-workflow.ts';
import { Button } from './Button.tsx';
import { Card } from './Card.tsx';
import { StatusBadge } from './StatusBadge.tsx';

export interface TaskDetailProps {
  task: WorkTask;
  assignment: WorkAssignment;
  submissions: readonly WorkSubmission[];
  reviews: readonly WorkReview[];
  events: readonly TaskEvent[];
  /** Presentation hints from the server. Commands must independently authorize. */
  canSubmit: boolean;
  canReview: boolean;
  onStart: () => Promise<void>;
  onSubmit: (note: string, url: string | null) => Promise<void>;
  onReview: (submissionId: string, decision: WorkReview['decision'], feedback: string) => Promise<void>;
}

export function TaskDetail({ task, assignment, submissions, reviews, events, canSubmit, canReview, onStart, onSubmit, onReview }: TaskDetailProps) {
  const [note, setNote] = useState('');
  const [url, setUrl] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const latest = submissions.at(-1);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await action(); } catch { setError('The action could not be completed. Refresh and try again.'); }
    finally { setBusy(false); }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => { await onSubmit(note, url.trim() || null); setNote(''); setUrl(''); });
  };
  const review = (decision: WorkReview['decision']) => {
    if (!latest) return;
    void run(async () => { await onReview(latest.id, decision, feedback); setFeedback(''); });
  };
  return <Card className="phantoms-task-detail" aria-label="Task details">
    <header><h2>{task.title}</h2><StatusBadge tone={assignment.state === 'approved' ? 'success' : 'info'}>{assignment.state.replaceAll('_', ' ')}</StatusBadge></header>
    <p>{task.description}</p>
    {task.deadline && <p>Deadline (Cairo) <time dateTime={task.deadline}>{formatCairoDateTime(task.deadline)}</time></p>}
    {canSubmit && assignment.state === 'assigned' && <Button loading={busy} onClick={() => void run(onStart)}>Start task</Button>}
    <section aria-label="Submission history">
      <h3>Submission history</h3>
      {submissions.length === 0 && <p>No submissions yet.</p>}
      <ol>{submissions.map((item) => <li key={item.id}>
        <time dateTime={item.submittedAt}>{formatCairoDateTime(item.submittedAt)}</time>
        <p>{item.note}</p>
        {item.url && safeHttpUrl(item.url) && <a href={safeHttpUrl(item.url)!} target="_blank" rel="noreferrer">Submission link</a>}
        {reviews.filter((entry) => entry.submissionId === item.id).map((entry) => <p key={entry.id}>{entry.decision.replaceAll('_', ' ')} · {entry.feedback}</p>)}
      </li>)}</ol>
    </section>
    {canSubmit && ['assigned', 'in_progress', 'revision_requested'].includes(assignment.state) && <form onSubmit={submit}>
      <h3>Submit work</h3>
      <label>Note<textarea value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} /></label>
      <label>Link<input type="url" value={url} maxLength={2048} onChange={(event) => setUrl(event.target.value)} /></label>
      <Button type="submit" loading={busy} disabled={!note.trim() && !url.trim()}>Submit</Button>
    </form>}
    {canReview && assignment.state === 'submitted' && latest && <section aria-label="Review submission">
      <h3>Review</h3>
      <label>Feedback<textarea value={feedback} maxLength={1000} onChange={(event) => setFeedback(event.target.value)} /></label>
      <Button loading={busy} onClick={() => review('approved')}>Approve</Button>
      <Button variant="secondary" disabled={busy || !feedback.trim()} onClick={() => review('revision_requested')}>Request revision</Button>
    </section>}
    {error && <p role="alert">{error}</p>}
    <section aria-label="Task activity"><h3>Activity</h3><ol>{events.map((entry) => <li key={entry.id}>
      {entry.type.replaceAll('_', ' ')} · <time dateTime={entry.at}>{formatCairoDateTime(entry.at)}</time>
    </li>)}</ol></section>
  </Card>;
}

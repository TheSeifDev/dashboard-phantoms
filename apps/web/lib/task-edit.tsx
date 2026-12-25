'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { cairoInputToInstant } from '../../../packages/domain/src/cairo-input';
import { PHANTOMS_TIME_ZONE } from '../../../packages/domain/src/date-time';
import type { WorkTask } from '../../../packages/domain/src/task-workflow';
import type { WorkspaceRef } from '../../../packages/domain/src/workspaces';

function cairoInput(instant: string | null): string {
  if (!instant) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', { timeZone: PHANTOMS_TIME_ZONE,
    year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  }).formatToParts(new Date(instant)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function TaskEdit({ task, workspace, version }: { task: WorkTask; workspace: WorkspaceRef; version: number }) {
  const router = useRouter();
  const pending = useRef<{ body: string; key: string } | null>(null);
  const [status, setStatus] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'Saving…') return;
    const data = new FormData(event.currentTarget);
    try {
      const deadline = String(data.get('deadline') ?? '');
      const body = JSON.stringify({ workspace, taskId:task.id, version, title:data.get('title'),
        description:data.get('description'), points:Number(data.get('points')),
        deadline:deadline === cairoInput(task.deadline) ? task.deadline : deadline ? cairoInputToInstant(deadline) : null });
      if (pending.current?.body !== body) pending.current = { body, key:crypto.randomUUID() };
      setStatus('Saving…');
      const response = await fetch('/api/work/task-edit', { method:'POST', headers:{ 'Content-Type':'application/json',
        'Idempotency-Key':pending.current.key }, body });
      if (response.status === 409) { setStatus('This task changed. Refresh before editing again.'); return; }
      if (!response.ok) throw new Error();
      pending.current = null;
      setStatus('Task saved.');
      router.refresh();
    } catch { setStatus('Could not save the task. Check the inputs and retry.'); }
  }
  return <details className="product-editor"><summary>Edit task</summary><form onSubmit={event => void submit(event)}>
    <label>Title<input name="title" required maxLength={200} defaultValue={task.title} /></label>
    <label>Description<textarea name="description" maxLength={10000} defaultValue={task.description} /></label>
    <label>Points<input name="points" type="number" min="0" max="50" required defaultValue={task.points} /></label>
    <label>Deadline in Cairo<input name="deadline" type="datetime-local" defaultValue={cairoInput(task.deadline)} /></label>
    <button type="submit" disabled={status === 'Saving…'}>Save task</button>
    {status && <p role="status">{status}</p>}
  </form></details>;
}

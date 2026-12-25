'use client';

import { useRef } from 'react';
import { useRouter } from 'next/navigation';
import { TaskDetail } from '../../../packages/ui/src/TaskDetail';
import type { TaskDetailRecord } from '../../../packages/api/src/task-commands';
import type { WorkspaceRef } from '../../../packages/domain/src/workspaces';
import type { WorkReview } from '../../../packages/domain/src/task-workflow';
import { TaskEdit } from './task-edit';

export function TaskDetailClient({ detail, workspace }: { detail: TaskDetailRecord & { editVersion: number }; workspace: WorkspaceRef }) {
  const router = useRouter();
  const pending = useRef<{ body: string; key: string } | null>(null);
  const send = async (action: object) => {
    const body = JSON.stringify({ workspace, payload: { ...action, assignmentId: detail.assignment.id, expectedVersion: detail.assignment.version } });
    if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
    const response = await fetch('/api/work/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': pending.current.key }, body });
    if (!response.ok) throw new Error('Task command failed');
    pending.current = null;
    router.refresh();
  };
  return <><TaskDetail task={detail.task} assignment={detail.assignment} submissions={detail.submissions}
    reviews={detail.reviews} events={detail.events} canSubmit={workspace.kind === 'member'}
    canReview={workspace.kind !== 'member'}
    onStart={() => send({ action: 'start' })}
    onSubmit={(note, url) => send({ action: 'submit', note, url })}
    onReview={(submissionId: string, decision: WorkReview['decision'], feedback: string) => send({ action: 'review', submissionId, decision, feedback })} />
    {workspace.kind !== 'member' && <TaskEdit key={`${detail.task.id}:${detail.editVersion}`} task={detail.task}
      workspace={workspace} version={detail.editVersion} />}</>;
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDeliveryAdapters, processOutbox } from '../../packages/api/src/notification-outbox.ts';
import type { NotificationJob, OutboxStore } from '../../packages/api/src/notification-outbox.ts';
import { cairoDateInput, formatCairoDateTime } from '../../packages/domain/src/date-time.ts';

const job: NotificationJob = { id: 'job', eventId: 'event', assignmentId: 'assignment', memberId: 1,
  channel: 'push', dedupKey: 'event:push', leaseToken: 'lease', attempts: 1, type: 'task_approved' };

test('delivery failure is recorded independently and can be retried', async () => {
  let attempts = 0;
  const finishes: Array<string | null> = [];
  const store: OutboxStore = {
    claim: async () => [{ ...job, attempts: ++attempts }],
    finish: async (_id, _lease, error) => { finishes.push(error); return true; },
  };
  const adapters = createDeliveryAdapters(async (name) => name === 'work_push_subscription' ? { endpoint: 'test' } : true,
    async (_subscription, message) => { assert.equal(message.tag, job.dedupKey); if (attempts === 1) throw new Error('temporary'); });
  assert.deepEqual(await processOutbox(store, adapters), { delivered: 0, failed: 1, lostLease: 0 });
  assert.deepEqual(await processOutbox(store, adapters), { delivered: 1, failed: 0, lostLease: 0 });
  assert.deepEqual(finishes, ['PUSH_DELIVERY_FAILED', null]);
});
test('in-app and Telegram use leased RPCs and a lost lease is reported', async () => {
  const calls: string[] = [];
  const adapters = createDeliveryAdapters(async (name) => { calls.push(name); return true; }, async () => {});
  const store: OutboxStore = { claim: async () => [{ ...job, channel: 'in_app' }, { ...job, channel: 'telegram' }], finish: async () => false };
  assert.deepEqual(await processOutbox(store, adapters), { delivered: 0, failed: 0, lostLease: 2 });
  assert.deepEqual(calls, ['work_deliver_in_app', 'work_deliver_telegram']);
});
test('controlled channel failures are redacted and retain distinct deduplication keys', async () => {
  const channels = ['in_app', 'push', 'telegram'] as const;
  const jobs = channels.map(channel => ({ ...job, channel, dedupKey: `event:${channel}` }));
  const finishes: Array<string | null> = [];
  const store: OutboxStore = {
    claim: async () => jobs,
    finish: async (_id, _lease, error) => { finishes.push(error); return true; },
  };
  const adapters = createDeliveryAdapters(async name => {
    if (name === 'work_push_subscription') return { endpoint: 'https://push.example' };
    throw new Error('sensitive provider detail');
  }, async () => { throw new Error('sensitive provider detail'); });
  assert.deepEqual(await processOutbox(store, adapters), { delivered: 0, failed: 3, lostLease: 0 });
  assert.deepEqual(finishes, ['IN_APP_DELIVERY_FAILED', 'PUSH_DELIVERY_FAILED', 'TELEGRAM_DELIVERY_FAILED']);
  assert.equal(new Set(jobs.map(item => item.dedupKey)).size, 3);
});
test('notification dates use Cairo including seasonal offsets', () => {
  assert.equal(cairoDateInput('2026-01-01T22:30:00Z'), '2026-01-02');
  assert.equal(cairoDateInput('2026-07-01T21:30:00Z'), '2026-07-02');
  assert.match(formatCairoDateTime('2026-01-01T22:30:00Z'), /00:30/);
  assert.match(formatCairoDateTime('2026-07-01T21:30:00Z'), /00:30/);
});
test('controlled adapters preserve event identity for each task notification', async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const messages: Array<{ title: string; body: string; tag: string; url: string }> = [];
  const adapters = createDeliveryAdapters(async (name, args) => {
    calls.push({ name, args });
    return name === 'work_push_subscription' ? { endpoint: 'https://push.example' } : true;
  }, async (_subscription, message) => { messages.push(message); });
  for (const type of ['task_assigned','task_submitted','task_approved','task_revision_requested']) {
    for (const channel of ['in_app','push','telegram'] as const) {
      await adapters[channel]({ ...job, type, channel, dedupKey: `${type}:${channel}` });
    }
  }
  assert.deepEqual(messages.map(message => message.body), [
    'task assigned', 'task submitted', 'task approved', 'task revision requested',
  ]);
  assert.deepEqual(messages.map(message => message.tag), [
    'task_assigned:push', 'task_submitted:push', 'task_approved:push', 'task_revision_requested:push',
  ]);
  assert.ok(messages.every(message => message.url === '/member/tasks/assignment'));
  assert.equal(calls.filter(call => call.name === 'work_deliver_in_app').length, 4);
  assert.equal(calls.filter(call => call.name === 'work_deliver_telegram').length, 4);
  assert.ok(calls.filter(call => call.name !== 'work_push_subscription')
    .every(call => call.args.p_id === job.id && call.args.p_lease === job.leaseToken));
});

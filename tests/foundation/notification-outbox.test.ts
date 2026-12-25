import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDeliveryAdapters, processOutbox } from '../../packages/api/src/notification-outbox.ts';
import type { NotificationJob, OutboxStore } from '../../packages/api/src/notification-outbox.ts';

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

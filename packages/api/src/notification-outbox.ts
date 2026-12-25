export type NotificationChannel = 'in_app' | 'push' | 'telegram';
export interface NotificationJob {
  id: string;
  eventId: string;
  assignmentId: string;
  memberId: number;
  channel: NotificationChannel;
  dedupKey: string;
  leaseToken: string;
  attempts: number;
  type: string;
}
export interface OutboxStore {
  claim(limit: number): Promise<NotificationJob[]>;
  finish(id: string, lease: string, error: string | null): Promise<boolean>;
}
export type DeliveryAdapters = Record<NotificationChannel, (job: NotificationJob) => Promise<void>>;
export type WorkerRpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export function createOutboxStore(rpc: WorkerRpc): OutboxStore {
  return {
    claim: async (limit) => await rpc('work_outbox_claim', { p_limit: limit }) as NotificationJob[],
    finish: async (id, lease, error) => await rpc('work_outbox_finish', { p_id: id, p_lease: lease, p_error: error }) === true,
  };
}
/** Transports run outside the task transaction. Push must accept the dedup key
 * where supported. Telegram hands off to the existing deduplicated queue. */
export function createDeliveryAdapters(
  rpc: WorkerRpc,
  sendPush: (subscription: unknown, message: { title: string; body: string; tag: string; url: string }) => Promise<void>,
): DeliveryAdapters {
  const message = (job: NotificationJob) => ({
    title: 'PHANTOMS Tasks', body: job.type.replaceAll('_', ' '), tag: job.dedupKey,
    url: `/member/tasks/${job.assignmentId}`,
  });
  return {
    in_app: async (job) => {
      if (await rpc('work_deliver_in_app', { p_id: job.id, p_lease: job.leaseToken }) !== true) throw new Error('Lease expired');
    },
    push: async (job) => {
      const subscription = await rpc('work_push_subscription', { p_member: job.memberId });
      if (!subscription) throw new Error('Push subscription unavailable');
      await sendPush(subscription, message(job));
    },
    telegram: async (job) => {
      if (await rpc('work_deliver_telegram', { p_id: job.id, p_lease: job.leaseToken }) !== true)
        throw new Error('Telegram delivery unavailable');
    },
  };
}
export async function processOutbox(store: OutboxStore, adapters: DeliveryAdapters, limit = 50) {
  const jobs = await store.claim(limit);
  const results = { delivered: 0, failed: 0, lostLease: 0 };
  for (const job of jobs) {
    let error: string | null = null;
    try { await adapters[job.channel](job); }
    catch (cause) { error = cause instanceof Error ? cause.message.slice(0, 1000) : 'Delivery failed'; }
    if (!(await store.finish(job.id, job.leaseToken, error))) results.lostLease++;
    else if (error) results.failed++;
    else results.delivered++;
  }
  return results;
}

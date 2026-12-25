import webpush from 'web-push';
import { createDeliveryAdapters, createOutboxStore, processOutbox } from '../../../packages/api/src/notification-outbox.ts';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const subject = process.env.VAPID_SUBJECT;
const publicKey = process.env.VAPID_PUBLIC_KEY;
const privateKey = process.env.VAPID_PRIVATE_KEY;
if (!url || !key || !subject || !publicKey || !privateKey) throw new Error('Outbox worker configuration is incomplete');
webpush.setVapidDetails(subject, publicKey, privateKey);
const rpc = async (name: string, args: Record<string, unknown>) => {
  const response = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error(`Worker RPC failed (${response.status})`);
  return response.json() as Promise<unknown>;
};
const adapters = createDeliveryAdapters(rpc, async (subscription, message) => {
  await webpush.sendNotification(subscription as webpush.PushSubscription, JSON.stringify(message));
});
processOutbox(createOutboxStore(rpc), adapters, 20)
  .then((result) => console.log(JSON.stringify(result)))
  .catch(() => { console.error('Outbox worker failed'); process.exitCode = 1; });

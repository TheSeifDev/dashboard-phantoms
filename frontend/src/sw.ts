/// <reference lib="webworker" />
declare let self: ServiceWorkerGlobalScope;

import { precacheAndRoute } from 'workbox-precaching';

// @ts-ignore: __WB_MANIFEST is injected by vite-plugin-pwa
precacheAndRoute(self.__WB_MANIFEST || []);

const SAFE_PUSH_PATHS = ['/portal', '/admin'];
function safeNotificationUrl(raw: unknown): string {
  const fallback = new URL('/portal', self.location.origin).href;
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    const url = new URL(raw, self.location.origin);
    if (url.origin !== self.location.origin) return fallback;
    if (!SAFE_PUSH_PATHS.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))) {
      return fallback;
    }
    return url.href;
  } catch {
    return fallback;
  }
}

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload: {
    title?: string;
    body?: string;
    icon?: string;
    url?: string;
    category?: string;
    targetTab?: string;
  } = {};

  try {
    payload = event.data.json();
  } catch {
    payload = {
      title: 'PHANTOMS — الإدارة',
      body: event.data.text(),
      url: '/portal',
    };
  }

  const title = payload.title || 'PHANTOMS — إشعار جديد';
  const body = payload.body || 'وصلك تحديث جديد على بوابة الفريق';
  const targetUrl = safeNotificationUrl(payload.url);
  const tag = `phantoms-push-${Date.now()}`;

  const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body,
    icon: payload.icon || '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag,
    renotify: true,
    dir: 'rtl',
    lang: 'ar',
    vibrate: [200, 100, 200, 100, 220],
    data: {
      url: targetUrl,
      category: payload.category || 'announcement',
      targetTab: payload.targetTab || 'ALL',
    },
  };

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        for (const client of clients) {
          const messagePayload = {
            id: tag,
            title,
            body,
            url: targetUrl,
            category: payload.category || 'announcement',
            targetTab: payload.targetTab || 'ALL',
          };
          client.postMessage({
            type: 'PHANTOMS_PUSH_RECEIVED',
            payload: messagePayload,
          });
        }
      }),
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const urlToOpen = safeNotificationUrl(event.notification.data?.url);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.postMessage({
            type: 'PHANTOMS_NOTIFICATION_CLICKED',
            payload: event.notification.data || {},
          });
          return client.focus();
        }
      }
      return self.clients.openWindow(urlToOpen);
    }),
  );
});

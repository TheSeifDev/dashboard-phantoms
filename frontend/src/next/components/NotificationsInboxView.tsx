'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Bell, Check } from 'lucide-react';
import { formatCairoDateTime } from '../../../../packages/domain/src/date-time.ts';
import { useLocale } from '../../i18n/useLocale';

export type InboxItem = {
  kind: 'task' | 'announcement';
  id: string;
  title: string;
  body?: string;
  read: boolean;
  createdAt?: string;
  priority?: string;
};

export function NotificationsInboxView({ items }: { items: InboxItem[] }) {
  const router = useRouter();
  const { t } = useLocale();
  const [busyId, setBusyId] = useState<string | null>(null);

  async function markRead(item: InboxItem) {
    setBusyId(`${item.kind}:${item.id}`);
    try {
      await fetch('/api/product/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: item.kind, id: item.id }),
      });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  const unreadCount = items.filter((i) => !i.read).length;

  return (
    <div className="ph-page">
      <section className="ph-page-header">
        <div>
          <span className="ph-page-kicker">
            <Bell size={14} aria-hidden="true" />
            {t('صندوق الإشعارات الموحد', 'Unified Notification Inbox')}
          </span>
          <h1 className="ph-page-title">{t('الإشعارات والإعلانات', 'Notifications & Announcements')}</h1>
          <p className="ph-page-desc">
            {t(
              'جميع تنبيهات المهام والإعلانات بتوقيت القاهرة من نظام إشعارات موحد.',
              'All task updates and announcements in Cairo time from one consistent notification architecture.',
            )}
          </p>
        </div>
        <span className="ph-badge" data-tone={unreadCount > 0 ? 'warning' : 'success'}>
          {unreadCount} {t('غير مقروء', 'unread')}
        </span>
      </section>

      <section className="ph-card">
        {items.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            {t('صندوق الإشعارات فارغ حالياً.', 'Your notification inbox is clear.')}
          </p>
        ) : (
          <ul className="ph-list">
            {items.map((item) => {
              const key = `${item.kind}:${item.id}`;
              return (
                <li
                  key={key}
                  className="ph-list-row"
                  style={{ opacity: item.read ? 0.78 : 1 }}
                >
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong>{item.title}</strong>
                      <span className="ph-badge" data-tone={item.read ? 'primary' : 'warning'}>
                        {item.kind === 'task' ? t('مهمة', 'Task') : t('إعلان', 'Announcement')}
                      </span>
                    </div>
                    {item.body && (
                      <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-muted)' }}>
                        {item.body}
                      </p>
                    )}
                    {item.createdAt && (
                      <span style={{ display: 'block', marginTop: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                        {formatCairoDateTime(new Date(item.createdAt).toISOString())}
                      </span>
                    )}
                  </div>
                  {!item.read && (
                    <button
                      type="button"
                      className="ph-btn-secondary"
                      style={{ padding: '7px 12px', fontSize: 12.5 }}
                      disabled={busyId === key}
                      onClick={() => markRead(item)}
                    >
                      <Check size={14} aria-hidden="true" />
                      <span>{t('تمت القراءة', 'Mark read')}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

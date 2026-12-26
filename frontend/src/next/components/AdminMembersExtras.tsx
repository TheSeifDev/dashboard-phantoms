'use client';

import { useEffect, useState } from 'react';
import { Copy, RefreshCw, UserCheck, UserPlus } from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';

type InviteRow = {
  id: string;
  email: string;
  purpose: string;
  status?: string;
  expires_at?: string;
};

type JoinReview = {
  memberId: number;
  fullName: string;
  email: string;
  specialization?: string;
  submittedAt?: string;
};

export function AdminMembersExtras({
  memberChoices,
}: {
  memberChoices: Array<{ value: string; label: string }>;
}) {
  const { t } = useLocale();
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [reviews, setReviews] = useState<JoinReview[]>([]);
  const [purpose, setPurpose] = useState<'join' | 'enroll' | 'reset'>('join');
  const [email, setEmail] = useState('');
  const [memberId, setMemberId] = useState('');
  const [issuedLink, setIssuedLink] = useState<string | null>(null);
  const [status, setStatus] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function refreshLists() {
    const [invRes, revRes] = await Promise.all([
      fetch('/api/account/invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list' }),
      }).catch(() => null),
      fetch('/api/account/join-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list' }),
      }).catch(() => null),
    ]);
    if (invRes?.ok) {
      const data = (await invRes.json()) as { invites?: InviteRow[] };
      setInvites(Array.isArray(data.invites) ? data.invites : []);
    }
    if (revRes?.ok) {
      const data = (await revRes.json()) as { reviews?: JoinReview[] };
      setReviews(Array.isArray(data.reviews) ? data.reviews : []);
    }
  }

  useEffect(() => {
    refreshLists();
  }, []);

  async function handleIssue(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    setIssuedLink(null);
    try {
      const res = await fetch('/api/account/invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'issue',
          purpose,
          email: email.trim().toLowerCase(),
          ...(purpose !== 'join' ? { memberId: Number(memberId) } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setStatus({ tone: 'danger', text: data.error || t('تعذر إنشاء الدعوة.', 'Could not issue invitation.') });
        return;
      }
      const route = purpose === 'reset' ? '/reset' : '/join';
      const url = `${window.location.origin}${route}/${data.token}`;
      setIssuedLink(url);
      setEmail('');
      setStatus({ tone: 'success', text: t('تم إنشاء رابط الدعوة بنجاح.', 'Invitation link generated.') });
      refreshLists();
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveJoin(id: number) {
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch('/api/account/join-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', memberId: id }),
      });
      if (!res.ok) {
        setStatus({ tone: 'danger', text: t('تعذر اعتماد طلب الانضمام.', 'Could not approve join request.') });
        return;
      }
      setStatus({ tone: 'success', text: t('تم اعتماد العضو وتفعيل حسابه.', 'Member approved and activated.') });
      refreshLists();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ph-grid-2">
      <form onSubmit={handleIssue} className="ph-card">
        <div className="ph-card-head">
          <h2 className="ph-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <UserPlus size={18} aria-hidden="true" />
            {t('إصدار دعوة انضمام أو استعادة كلمة مرور', 'Issue Member Invitation / Reset')}
          </h2>
          <button type="button" className="ph-icon-btn" onClick={refreshLists} aria-label={t('تحديث', 'Refresh')}>
            <RefreshCw size={15} />
          </button>
        </div>

        {status && (
          <div className="ph-alert" data-tone={status.tone}>
            {status.text}
          </div>
        )}

        <label className="ph-label">
          <span>{t('نوع الدعوة', 'Invitation type')}</span>
          <select
            className="ph-select"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value as 'join' | 'enroll' | 'reset')}
          >
            <option value="join">{t('دعوة عضو جديد (تسجيل ذاتي)', 'New member self-service join')}</option>
            <option value="enroll">{t('تفعيل كلمة مرور لعضو قائم', 'Enroll existing member')}</option>
            <option value="reset">{t('إعادة تعيين كلمة مرور عضو', 'Reset member password')}</option>
          </select>
        </label>

        {purpose !== 'join' && (
          <label className="ph-label">
            <span>{t('العضو القائم', 'Existing member')}</span>
            <select
              className="ph-select"
              value={memberId}
              onChange={(e) => setMemberId(e.target.value)}
              required
            >
              <option value="">{t('اختر العضو…', 'Select member…')}</option>
              {memberChoices.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="ph-label">
          <span>{t('البريد الإلكتروني', 'Email address')}</span>
          <input
            type="email"
            className="ph-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            placeholder="name@phantoms.com"
          />
        </label>

        <button type="submit" className="ph-btn-primary" disabled={busy}>
          {busy ? t('جارٍ الإصدار…', 'Issuing…') : t('إنشاء رابط الدعوة', 'Generate invite link')}
        </button>

        {issuedLink && (
          <div className="ph-list-row" style={{ marginTop: 6 }}>
            <code style={{ fontSize: 12, wordBreak: 'break-all', flex: 1 }}>{issuedLink}</code>
            <button
              type="button"
              className="ph-btn-secondary"
              style={{ padding: '6px 10px', fontSize: 12 }}
              onClick={() => navigator.clipboard?.writeText(issuedLink)}
            >
              <Copy size={14} aria-hidden="true" />
              <span>{t('نسخ', 'Copy')}</span>
            </button>
          </div>
        )}
      </form>

      <section className="ph-card">
        <div className="ph-card-head">
          <h2 className="ph-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <UserCheck size={18} aria-hidden="true" />
            {t('طلبات الانضمام المعلقة والدعوات النشطة', 'Pending Joins & Active Invitations')}
          </h2>
          <span className="ph-badge" data-tone="warning">
            {reviews.length} / {invites.length}
          </span>
        </div>

        {reviews.length > 0 && (
          <ul className="ph-list">
            {reviews.map((rev) => (
              <li key={rev.memberId} className="ph-list-row">
                <div>
                  <strong>{rev.fullName}</strong>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{rev.email}</div>
                </div>
                <button
                  type="button"
                  className="ph-btn-primary"
                  style={{ padding: '7px 12px', fontSize: 12.5 }}
                  disabled={busy}
                  onClick={() => handleApproveJoin(rev.memberId)}
                >
                  {t('اعتماد الانضمام', 'Approve')}
                </button>
              </li>
            ))}
          </ul>
        )}

        {invites.length === 0 && reviews.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 13.5 }}>
            {t('لا توجد دعوات نشطة أو طلبات انضمام معلقة.', 'No active invitations or pending joins.')}
          </p>
        ) : (
          <ul className="ph-list">
            {invites.slice(0, 8).map((inv) => (
              <li key={inv.id} className="ph-list-row">
                <div>
                  <strong>{inv.email}</strong>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)' }}>
                    {inv.purpose}
                  </span>
                </div>
                <span className="ph-badge">{inv.status || 'active'}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

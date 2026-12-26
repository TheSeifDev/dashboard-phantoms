'use client';

import { useEffect, useState } from 'react';
import { formatCairoDateTime } from '../../../packages/domain/src/date-time';

type Review = {
  invitation_id: string; member_id: number; full_name: string; email: string; invitation_email: string;
  email_identity_matches: boolean; submitted_at: string; phone?: string; residence?: string; bio?: string;
};

async function requestReview(body: object) {
  const response = await fetch('/api/account/join-review', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  if (!response.ok) throw new Error();
  return await response.json() as { reviews?: Review[]; ok?: boolean };
}

export function JoinReview() {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [more, setMore] = useState(false);

  async function load(append = false, previous: Review[] = []) {
    setBusy(true);
    setError('');
    try {
      const last = previous.at(-1);
      const result = await requestReview({ action: 'list', ...(append && last ? { cursor: {
        submittedAt: last.submitted_at, memberId: last.member_id, invitationId: last.invitation_id,
      } } : {}) });
      if (!Array.isArray(result.reviews)) throw new Error();
      setReviews(append ? [...previous, ...result.reviews] : result.reviews);
      setMore(result.reviews.length === 100);
    } catch { setError('Could not load join requests. Try refreshing.'); }
    finally { setBusy(false); }
  }

  useEffect(() => { void load(); }, []);

  async function approve(review: Review) {
    if (!review.email_identity_matches || !window.confirm(`Approve membership for ${review.full_name}?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await requestReview({ action: 'approve', memberId: review.member_id });
      if (!result.ok) throw new Error();
      setNotice('Membership approved.');
      await load();
    } catch { setError('Approval could not be completed. Refresh and check the identity binding.'); }
    finally { setBusy(false); }
  }

  return <section className="product-editor" aria-label="Join requests">
    <h2>Join requests</h2>
    <button disabled={busy} onClick={() => void load()}>Refresh requests</button>
    {busy && <p role="status">Loading requests…</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!busy && !error && !reviews.length && <p>No requests awaiting review.</p>}
    {reviews.map(review => <article className="product-editor" key={review.invitation_id}>
      <h3>{review.full_name}</h3><p>{review.email}</p>
      <p>{formatCairoDateTime(new Date(review.submitted_at).toISOString())}</p>
      {review.phone && <p>{review.phone}</p>}{review.residence && <p>{review.residence}</p>}
      {review.bio && <p>{review.bio}</p>}
      {!review.email_identity_matches && <p role="alert">The account and invitation emails do not match.</p>}
      <button disabled={busy || !review.email_identity_matches} onClick={() => void approve(review)}>Approve membership</button>
    </article>)}
    {more && <button disabled={busy} onClick={() => void load(true, reviews)}>Load more</button>}
  </section>;
}

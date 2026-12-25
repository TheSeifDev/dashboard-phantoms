'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { formatCairoDateTime } from '../../../packages/domain/src/date-time';

type Invite = { id: string; email: string | null; purpose: string; status: string; expires_at: string };
async function send(body: object) {
  const response = await fetch('/api/account/invitations', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  if (!response.ok) throw new Error();
  return await response.json() as { invites?: Invite[]; token?: string; purpose?: string; ok?: boolean };
}

export function Invitations({ members }: { members: Array<{ value: string; label: string }> }) {
  const [purpose, setPurpose] = useState('join');
  const [invites, setInvites] = useState<Invite[]>([]);
  const [link, setLink] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function refresh() {
    try { const result = await send({ action: 'list' }); setInvites(result.invites ?? []); }
    catch { setMessage('Could not load invitations. Try refreshing.'); }
  }
  useEffect(() => { void refresh(); }, []);
  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setMessage(''); setLink('');
    try {
      const result = await send({ action: 'issue', purpose, email: form.get('email'),
        ...(purpose === 'join' ? {} : { memberId: Number(form.get('member')) }) });
      if (!result.token) throw new Error();
      setLink(`${window.location.origin}/${purpose === 'reset' ? 'reset' : 'join'}#invite=${result.token}`);
      setMessage('Invitation created. Copy the link now and share it securely.');
      await refresh();
    } catch { setMessage('Could not create the invitation. Check the member and email.'); }
    finally { setBusy(false); }
  }
  async function revoke(id: string) {
    if (!window.confirm('Revoke this invitation?')) return;
    setBusy(true); setMessage(''); setLink('');
    try { await send({ action: 'revoke', inviteId: id }); setMessage('Invitation revoked.'); await refresh(); }
    catch { setMessage('Could not revoke the invitation.'); }
    finally { setBusy(false); }
  }
  return <section className="product-editor" aria-label="Member invitations">
    <h2>Member invitations</h2>
    <form onSubmit={event => void issue(event)}>
      <label>Purpose<select value={purpose} onChange={event => setPurpose(event.target.value)}>
        <option value="join">New member</option><option value="enroll">Password setup</option><option value="reset">Password reset</option>
      </select></label>
      {purpose !== 'join' && <label>Member<select name="member" required><option value="">Choose a member</option>
        {members.map(member => <option key={member.value} value={member.value}>{member.label}</option>)}</select></label>}
      <label>Invitation email<input name="email" type="email" maxLength={254} required /></label>
      <button disabled={busy}>Create invitation</button>
    </form>
    {message && <p role="status">{message}</p>}
    {link && <label>One-time invitation link<input readOnly value={link} onFocus={event => event.target.select()} /></label>}
    <h3>Recent invitations</h3>
    <button disabled={busy} onClick={() => void refresh()}>Refresh invitations</button>
    {!invites.length && <p>No invitations to display.</p>}
    {invites.map(invite => <article className="product-editor" key={invite.id}>
      <p>{invite.email ?? 'Unassigned email'} · {invite.purpose} · {invite.status}</p>
      <p>Expires {formatCairoDateTime(new Date(invite.expires_at).toISOString())}</p>
      {invite.status === 'pending' && <button disabled={busy} onClick={() => void revoke(invite.id)}>Revoke invitation</button>}
    </article>)}
  </section>;
}

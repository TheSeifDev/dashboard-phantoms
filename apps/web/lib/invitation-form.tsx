'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { EMPTY_MEMBER_PROFILE, MEMBER_DEVICE_OPTIONS, MEMBER_GENDER_OPTIONS, MEMBER_PROFILE_FIELD_LABELS,
  MEMBER_PROFILE_KEYS, MEMBER_SPECIALIZATION_OPTIONS, validateMemberProfile, type MemberProfileField } from '../../../frontend/src/features/members/profile-fields';
import { validNewPassword } from '../../../packages/domain/src/password';

export function InvitationForm({ reset = false }: { reset?: boolean }) {
  const [token, setToken] = useState('');
  const [profile, setProfile] = useState({ ...EMPTY_MEMBER_PROFILE });
  const [message, setMessage] = useState('');
  const [complete, setComplete] = useState(false);
  const [busy, setBusy] = useState(false);
  const captured = useRef(false);
  useEffect(() => {
    if (captured.current) return;
    captured.current = true;
    const value = new URLSearchParams(window.location.hash.slice(1)).get('invite') ?? '';
    if (/^phpw_[0-9a-f]{64}$/.test(value)) setToken(value);
    if (window.location.hash || window.location.search) window.history.replaceState({}, '', window.location.pathname);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const password = form.get('password');
    const confirmPassword = form.get('confirmPassword');
    const validated = reset ? null : validateMemberProfile(profile);
    if (!token || !validNewPassword(password, confirmPassword) || (validated && !validated.ok)) {
      setMessage(validated && !validated.ok ? `Check ${MEMBER_PROFILE_FIELD_LABELS[validated.field][1]}.`
        : 'Check the invitation link and password requirements.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/account/invitation', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: form.get('email'), token, password, confirmPassword,
          ...(validated?.ok ? { profile: validated.profile } : {}) }) });
      if (!response.ok) throw new Error();
      const result = await response.json() as { membership: string };
      setToken('');
      setProfile({ ...EMPTY_MEMBER_PROFILE });
      setComplete(true);
      setMessage(result.membership === 'pending_review' ? 'Your request is awaiting administrator approval.' : 'Your password was saved. You can sign in.');
    } catch { setMessage('The invitation could not be completed. Check your details or contact an administrator.'); }
    finally { setBusy(false); }
  }

  function options(field: MemberProfileField): readonly string[] | null {
    return field === 'device' ? MEMBER_DEVICE_OPTIONS : field === 'gender' ? MEMBER_GENDER_OPTIONS
      : field === 'specialization' ? MEMBER_SPECIALIZATION_OPTIONS : null;
  }
  return <main className="auth-page"><section className="auth-card">
    <div className="auth-brand">PHANTOMS <strong>Team Dashboard</strong></div>
    <h1>{reset ? 'Reset member password' : 'Accept member invitation'}</h1>
    {complete ? <p role="status">{message}</p> : <>
      {!token && <p>Open the invitation link provided by your administrator to continue.</p>}
      {token && <form onSubmit={event => void submit(event)}>
        <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
        {!reset && <fieldset className="product-form-fields"><legend>Member profile</legend>
          {MEMBER_PROFILE_KEYS.map(field => <label key={field}>{MEMBER_PROFILE_FIELD_LABELS[field][1]}
            {options(field) ? <select required value={profile[field]} onChange={event => setProfile(current => ({ ...current, [field]: event.target.value }))}>
              <option value="">Choose</option>{options(field)?.map(option => <option key={option} value={option}>{option}</option>)}
            </select> : <input required value={profile[field]} maxLength={field.endsWith('Url') ? 2048 : field === 'bio' ? 4000 : field === 'workConditions' ? 2000 : 160}
              onChange={event => setProfile(current => ({ ...current, [field]: event.target.value }))} />}
          </label>)}
        </fieldset>}
        <label>New password<input name="password" type="password" autoComplete="new-password" required /></label>
        <label>Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" required /></label>
        <p>Use at least 12 characters, an English letter and a number, within 72 UTF-8 bytes.</p>
        <button disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      </form>}
      {message && <p role="alert">{message}</p>}
    </>}
    <p><a href="/login">Return to sign in</a></p>
  </section></main>;
}

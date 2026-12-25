'use client';
import { useState, type FormEvent } from 'react';

export function PasswordForm() {
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const response = await fetch('/api/account/password',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(Object.fromEntries(data))});
      if (!response.ok) throw new Error();
      window.location.assign('/login');
    } catch { setMessage('Could not change the password. Check your current password and the new password requirements.'); }
    finally { setBusy(false); }
  }
  return <details className="product-editor"><summary>Change password</summary><form onSubmit={e => void submit(e)}>
    <p>Use at least 12 characters, including a letter and a number, within 72 UTF-8 bytes.</p>
    {([['currentPassword','Current password','current-password'],['newPassword','New password','new-password'],
      ['confirmPassword','Confirm password','new-password']] as const).map(([name,label,autoComplete]) =>
      <label key={name}>{label}<input name={name} type="password" autoComplete={autoComplete} required maxLength={1024} /></label>)}
    <button disabled={busy}>{busy ? 'Changing password…' : 'Change password'}</button>
    {message && <p role="alert">{message}</p>}
  </form></details>;
}

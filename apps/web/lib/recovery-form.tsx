'use client';
import { useState, type FormEvent } from 'react';

export function RecoveryForm({callback = false}: {callback?:boolean}) {
  const [stage,setStage] = useState<'request'|'verify'|'complete'|'sent'|'done'>(callback ? 'verify' : 'request');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  async function send(payload:object) {
    const response = await fetch('/api/account/recovery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    if (!response.ok) throw new Error();
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError('');
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      if (stage === 'request') { await send({action:'request',email:data.email}); setStage('sent'); }
      if (stage === 'verify') {
        const code = new URLSearchParams(window.location.search).get('code');
        window.history.replaceState({},'', '/member/recovery');
        await send({action:'verify',code}); setStage('complete');
      }
      if (stage === 'complete') { await send({action:'complete',password:data.password,confirmPassword:data.confirmPassword}); setStage('done'); }
    } catch { setError('Recovery could not be completed. Request a new link or try again.'); }
    finally { setBusy(false); }
  }
  return <main className="auth-page"><section className="auth-card"><div className="auth-brand">PHANTOMS <strong>Team Dashboard</strong></div><h1>Account recovery</h1>
    {stage === 'sent' ? <p role="status">If the address is eligible, a recovery email will arrive. Open it in this browser.</p>
      : stage === 'done' ? <p role="status">Password changed. <a href="/login">Sign in</a></p>
      : <form onSubmit={e => void submit(e)}>
        {stage === 'request' && <label>Email<input type="email" name="email" required autoComplete="email" maxLength={254} /></label>}
        {stage === 'verify' && <p>Verify the recovery link in the browser where you requested it.</p>}
        {stage === 'complete' && <><label>New password<input type="password" name="password" required autoComplete="new-password" /></label>
          <label>Confirm password<input type="password" name="confirmPassword" required autoComplete="new-password" /></label></>}
        <button disabled={busy}>{busy ? 'Working…' : stage === 'request' ? 'Request recovery link' : stage === 'verify' ? 'Verify link' : 'Set password'}</button>
      </form>}
    {error && <p role="alert">{error} <a href="/forgot-password">Request a new link</a></p>}
    <p><a href="/login">Back to sign in</a></p>
  </section></main>;
}

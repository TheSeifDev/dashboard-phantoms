'use client';
import { useState } from 'react';
import type { FormEvent } from 'react';
export default function Login() {
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    let response: Response;
    try {
      response = await fetch('/api/work/session', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: form.get('email'), password: form.get('password') }) });
    } catch {
      setError('Sign in is temporarily unavailable. Please try again.');
      return;
    }
    if (response.ok) {
      const target = new URLSearchParams(window.location.search).get('returnTo');
      window.location.assign(target && /^\/(member|admin|team\/[0-9a-f-]+)\/tasks(?:\/[0-9a-f-]+)?$/i.test(target) ? target : '/');
    }
    else if (response.status === 403) setError('Your temporary password must be changed in the existing PHANTOMS sign-in flow.');
    else setError('Sign in failed. Check your credentials and try again.');
  };
  return <main className="auth-page"><section className="auth-card">
    <div className="auth-brand">PHANTOMS <strong>Team Dashboard</strong></div>
    <h1>Sign in</h1>
    <p className="auth-lead">Use your PHANTOMS member or team account.</p>
    <form onSubmit={submit}>
      <label>Email<input name="email" type="email" required autoComplete="username" /></label>
      <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
      <button type="submit">Sign in</button>
      {error && <p role="alert">{error}</p>}
    </form>
    <p className="auth-links"><a href="/forgot-password">Forgot password?</a><a href="/download">Install PHANTOMS</a></p>
  </section></main>;
}

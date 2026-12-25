'use client';
import { useState } from 'react';

export function SignOut() {
  const [error, setError] = useState(false);
  const signOut = async () => {
    try {
      const response = await fetch('/api/work/session', { method: 'DELETE' });
      if (!response.ok) throw new Error();
      window.location.assign('/login');
    } catch { setError(true); }
  };
  return <><button type="button" onClick={() => void signOut()}>Sign out</button>
    {error && <p role="alert">Sign out failed. Please try again.</p>}</>;
}

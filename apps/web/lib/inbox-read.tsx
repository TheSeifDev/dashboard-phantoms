'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
export function InboxRead({kind,id,read}: {kind:'task'|'announcement';id:string;read:boolean}) {
  const router = useRouter();
  const [status,setStatus] = useState('');
  if (read || status === 'Read') return <small>Read</small>;
  async function mark() {
    setStatus('Saving');
    try {
      const response = await fetch('/api/product/inbox', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,id})});
      if (!response.ok || !(await response.json() as {ok:boolean}).ok) throw new Error();
      setStatus('Read'); router.refresh();
    } catch { setStatus('Could not mark as read. Try again.'); }
  }
  return <><button type="button" disabled={status === 'Saving'} onClick={() => void mark()}>Mark as read</button>
    {status && status !== 'Saving' && <p role="alert">{status}</p>}</>;
}

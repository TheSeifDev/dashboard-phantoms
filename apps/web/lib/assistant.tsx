'use client';
import { useState, type FormEvent } from 'react';
type Turn = {role:'user'|'assistant';text:string};
export function Assistant() {
  const [turns,setTurns] = useState<Turn[]>([]);
  const [question,setQuestion] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question.trim() || busy) return;
    const q = question.trim();
    setBusy(true); setError(false);
    try {
      const response = await fetch('/api/product/assistant',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({question:q,history:turns.slice(-12)})});
      if (!response.ok) throw new Error();
      const {answer} = await response.json() as {answer:string};
      if (typeof answer !== 'string') throw new Error();
      setTurns(old => [...old,{role:'user',text:q},{role:'assistant',text:answer}]);
      setQuestion('');
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <main className="product-page"><header className="product-heading"><div><p className="product-eyebrow">Admin workspace</p><h1>PHANTOMS Assistant</h1></div></header>
    <section className="product-panel"><h2>Conversation</h2>
      {turns.length ? <ul aria-live="polite">{turns.map((turn,i) => <li key={i}><strong>{turn.role === 'user' ? 'You' : 'Assistant'}</strong><p>{turn.text}</p></li>)}</ul>
        : <p>Ask a question to start a conversation.</p>}
      <form className="product-editor" onSubmit={event => void ask(event)}><label>Question
        <textarea value={question} onChange={e => setQuestion(e.target.value)} maxLength={4000} required /></label>
        <button disabled={busy}>{busy ? 'Waiting…' : 'Send question'}</button></form>
      {error && <p role="alert">The assistant is unavailable. Try again later.</p>}
    </section></main>;
}

'use client';

import { useState } from 'react';
import { Send, Sparkles } from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';

type Turn = { role: 'user' | 'assistant'; text: string };

export function AiAssistantView() {
  const { t } = useLocale();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || busy) return;
    setError(null);
    setBusy(true);
    const nextTurns: Turn[] = [...turns, { role: 'user', text: trimmed }];
    setTurns(nextTurns);
    setQuestion('');
    try {
      const res = await fetch('/api/product/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed, history: turns }),
      });
      const data = (await res.json().catch(() => ({}))) as { answer?: string; error?: string };
      if (!res.ok || !data.answer) {
        setError(data.error || t('تعذر الحصول على رد من المساعد الذكي.', 'Assistant request failed.'));
        return;
      }
      setTurns([...nextTurns, { role: 'assistant', text: data.answer }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ph-page">
      <section className="ph-page-header">
        <div>
          <span className="ph-page-kicker">
            <Sparkles size={14} aria-hidden="true" />
            {t('مساعد عمليات PHANTOMS', 'PHANTOMS Operations AI')}
          </span>
          <h1 className="ph-page-title">{t('مساعد PHANTOMS الذكي', 'PHANTOMS AI Assistant')}</h1>
          <p className="ph-page-desc">
            {t(
              'اطرح أسئلة تشغيلية حول المهام والأداء والتخطيط مع حماية كاملة للجلسة والصلاحيات.',
              'Ask operational questions about tasks, performance, and planning behind server-side authorization.',
            )}
          </p>
        </div>
      </section>

      <section className="ph-card" style={{ minHeight: 340 }}>
        {turns.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            {t('ابدأ المحادثة بسؤال حول فريق PHANTOMS أو المهام.', 'Start a conversation with a question about PHANTOMS.')}
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {turns.map((turn, idx) => (
              <div
                key={idx}
                className="ph-list-row"
                style={{
                  background: turn.role === 'user' ? 'var(--primary-soft)' : 'var(--glass-bg-soft)',
                  alignItems: 'flex-start',
                }}
              >
                <div style={{ whiteSpace: 'pre-line', fontSize: 14, lineHeight: 1.65 }}>
                  <strong style={{ display: 'block', marginBottom: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                    {turn.role === 'user' ? t('أنت', 'You') : 'PHANTOMS Assistant'}
                  </strong>
                  {turn.text}
                </div>
              </div>
            ))}
          </div>
        )}

        {error && (
          <div className="ph-alert" data-tone="danger">
            {error}
          </div>
        )}

        <form onSubmit={onSubmit} style={{ display: 'flex', gap: 10, marginTop: 'auto' }}>
          <input
            type="text"
            className="ph-input"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={t('اكتب سؤالك هنا…', 'Ask a question…')}
            required
          />
          <button type="submit" className="ph-btn-primary" disabled={busy}>
            <Send size={15} aria-hidden="true" />
            <span>{busy ? t('جارٍ الرد…', 'Thinking…') : t('إرسال', 'Send')}</span>
          </button>
        </form>
      </section>
    </div>
  );
}

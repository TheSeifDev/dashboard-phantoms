'use client';

import { useEffect } from 'react';

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[PHANTOMS ErrorBoundary]', { digest: error.digest ?? 'unknown' });
  }, [error]);

  return (
    <div className="ph-auth-stage">
      <main className="ph-auth-card" style={{ textAlign: 'center' }}>
        <img
          src="/branding/phantoms-mark.png"
          alt="PHANTOMS"
          style={{ width: 48, height: 48, borderRadius: 12, margin: '0 auto' }}
        />
        <h1 className="ph-page-title">حدث خطأ غير متوقع / Something went wrong</h1>
        <p className="ph-page-desc">
          تعذر تحميل هذه الصفحة حالياً. يمكنك المحاولة مرة أخرى أو العودة لتسجيل الدخول.
        </p>
        {error.digest && (
          <p
            className="ph-page-desc"
            style={{ fontSize: 12, opacity: 0.72, fontFamily: 'var(--font-mono, monospace)' }}
          >
            Reference: {error.digest}
          </p>
        )}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="ph-btn-primary" onClick={reset}>
            إعادة المحاولة / Retry
          </button>
          <a href="/login" className="ph-btn-secondary">
            تسجيل الدخول / Sign in
          </a>
        </div>
      </main>
    </div>
  );
}

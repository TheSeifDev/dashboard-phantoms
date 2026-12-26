'use client';

export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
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

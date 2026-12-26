import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="ph-auth-stage">
      <main className="ph-auth-card" style={{ textAlign: 'center' }}>
        <img
          src="/branding/phantoms-mark.png"
          alt="PHANTOMS"
          style={{ width: 48, height: 48, borderRadius: 12, margin: '0 auto' }}
        />
        <h1 className="ph-page-title">404 — الصفحة غير موجودة</h1>
        <p className="ph-page-desc">
          الصفحة المطلوبة غير متاحة أو تم نقلها داخل منصة PHANTOMS.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link href="/" className="ph-btn-primary">
            الرئيسية / Home
          </Link>
          <Link href="/login" className="ph-btn-secondary">
            تسجيل الدخول / Sign in
          </Link>
        </div>
      </main>
    </div>
  );
}

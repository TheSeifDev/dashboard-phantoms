export default function Loading() {
  return (
    <div className="ph-auth-stage">
      <div className="ph-auth-card" style={{ maxWidth: 340, textAlign: 'center' }}>
        <img
          src="/branding/phantoms-mark.png"
          alt="PHANTOMS"
          style={{ width: 48, height: 48, borderRadius: 12, margin: '0 auto' }}
        />
        <p style={{ margin: 0, color: 'var(--text-muted)', fontWeight: 600 }}>
          جارٍ تحميل PHANTOMS… / Loading PHANTOMS…
        </p>
      </div>
    </div>
  );
}

export function TasksWorkspaceSkeleton() {
  return (
    <div className="ph-page ph-tasks-skeleton" data-testid="tasks-loading-skeleton" aria-busy="true">
      <div className="ph-card ph-skeleton-banner">
        <div className="ph-skeleton-line" style={{ width: '28%', height: 14 }} />
        <div className="ph-skeleton-line" style={{ width: '48%', height: 28 }} />
        <div className="ph-skeleton-line" style={{ width: '62%', height: 14 }} />
      </div>
      <div className="ph-kpi-grid">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="ph-kpi-card ph-skeleton-card">
            <div className="ph-skeleton-line" style={{ width: '55%', height: 12 }} />
            <div className="ph-skeleton-line" style={{ width: '35%', height: 26 }} />
          </div>
        ))}
      </div>
      <div className="ph-tasks-grid-skeleton">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="ph-card ph-skeleton-card">
            <div className="ph-skeleton-line" style={{ width: '40%', height: 14 }} />
            <div className="ph-skeleton-line" style={{ width: '80%', height: 20 }} />
            <div className="ph-skeleton-line" style={{ width: '92%', height: 14 }} />
            <div className="ph-skeleton-line" style={{ width: '100%', height: 8 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

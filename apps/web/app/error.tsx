'use client';
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return <main className="work-page"><div className="auth-brand">PHANTOMS</div><h1>Workspace unavailable</h1>
    <p role="alert">The request could not be completed.</p>
    <div><button onClick={reset}>Try again</button> <a href="/">Back to workspaces</a></div></main>;
}

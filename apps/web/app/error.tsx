'use client';
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return <main className="work-page"><h1>Workspace unavailable</h1>
    <p role="alert">The request could not be completed.</p><button onClick={reset}>Try again</button> <a href="/">Workspaces</a></main>;
}

'use client';

export default function ErrorPage({reset}: {error: Error & {digest?: string}; reset: () => void}) {
  return (
    <div className="panel space-y-3" role="alert">
      <h1 className="text-2xl">Something went wrong</h1>
      <p className="muted">This page could not load. Your account and listings are unaffected.</p>
      <button type="button" className="primary min-h-11" onClick={reset}>Try again</button>
    </div>
  );
}

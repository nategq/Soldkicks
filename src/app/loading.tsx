export default function Loading() {
  return (
    <div className="panel space-y-3" role="status" aria-live="polite">
      <p className="font-semibold">Loading SoldKicks…</p>
      <div aria-hidden="true" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="aspect-[4/3] animate-pulse rounded-xl border border-zinc-800 bg-zinc-800/60" />
        ))}
      </div>
    </div>
  );
}

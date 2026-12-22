// Shown instantly while a page's server data loads, so navigation never feels frozen.
export default function Loading() {
  return (
    <div className="pb-8" aria-busy="true" aria-label="Chargement">
      <div className="h-11 w-80 max-w-full animate-pulse rounded-2xl bg-pill" />
      <div className="mt-6 h-[70px] animate-pulse rounded-[20px] bg-surface" />
      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-[330px] animate-pulse rounded-[20px] bg-surface" />
        ))}
      </div>
    </div>
  );
}

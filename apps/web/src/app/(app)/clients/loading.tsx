/** Skeleton rows while a clients page loads (docs/09 U9). Pulse is off with reduced motion. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-2 p-6" role="status" aria-label="Loading clients">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="h-9 rounded-lg bg-surface-2 motion-safe:animate-pulse" />
      ))}
    </div>
  );
}

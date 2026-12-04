import { LoadingNote, Skeleton } from "@/ui/skeleton";

/** Shown the moment a shopper clicks a link, while the next page loads. Header and footer stay. */
export default function StoreLoading() {
  return (
    <div className="mx-auto max-w-7xl px-5 pt-14 sm:px-8">
      <LoadingNote />
      <Skeleton className="h-10 w-64" />
      <Skeleton className="mt-4 h-4 w-96 max-w-full" />
      <div className="mt-12 grid grid-cols-2 gap-x-5 gap-y-10 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i}>
            <Skeleton className="aspect-[4/5] w-full rounded-[var(--radius-lg)]" />
            <Skeleton className="mt-4 h-4 w-3/4" />
            <Skeleton className="mt-2 h-4 w-1/3" />
          </div>
        ))}
      </div>
    </div>
  );
}

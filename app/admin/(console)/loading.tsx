import { LoadingNote, Skeleton } from "@/ui/skeleton";

/** Shown the moment a menu item is clicked; the sidebar stays put. */
export default function AdminLoading() {
  return (
    <div>
      <LoadingNote />
      <Skeleton className="h-8 w-56" />
      <Skeleton className="mt-3 h-4 w-96 max-w-full" />
      <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-24 rounded-[var(--radius-md)]" />
        ))}
      </div>
      <div className="mt-8 space-y-3 rounded-[var(--radius-md)] border border-line p-6">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-5 w-full" />
        ))}
      </div>
    </div>
  );
}

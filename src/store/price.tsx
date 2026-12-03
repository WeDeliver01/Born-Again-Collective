import { formatMoney } from "@/ui/format";

export function Price({
  cents,
  compareAt,
  from,
  className,
}: {
  cents: number;
  compareAt?: number | null;
  from?: boolean;
  className?: string;
}) {
  return (
    <span className={className}>
      {from ? <span className="text-muted">From </span> : null}
      <span>{formatMoney(cents)}</span>
      {compareAt && compareAt > cents ? (
        <>
          {" "}
          <span className="sr-only">was </span>
          <s className="text-muted">{formatMoney(compareAt)}</s>
        </>
      ) : null}
    </span>
  );
}

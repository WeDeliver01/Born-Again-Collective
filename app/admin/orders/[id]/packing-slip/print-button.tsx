"use client";

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="rounded-full border border-ink px-4 py-1.5 text-[13px] print:hidden"
    >
      Print
    </button>
  );
}

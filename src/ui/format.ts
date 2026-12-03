const zar = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" });
const dateTime = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Johannesburg",
});

export function formatMoney(cents: number): string {
  return zar.format(cents / 100);
}

export function formatDateTime(d: Date | string | null | undefined): string {
  if (!d) return "Never";
  return dateTime.format(typeof d === "string" ? new Date(d) : d);
}

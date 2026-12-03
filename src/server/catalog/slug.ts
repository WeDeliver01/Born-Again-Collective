export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** Every combination of option values, in option order: [{Size: S, Colour: Black}, ...]. */
export function optionCombinations(options: { name: string; values: string[] }[]): Record<string, string>[] {
  const usable = options.filter((o) => o.name.trim() && o.values.length);
  if (!usable.length) return [{}];
  return usable.reduce<Record<string, string>[]>(
    (acc, opt) => acc.flatMap((combo) => opt.values.map((v) => ({ ...combo, [opt.name]: v }))),
    [{}],
  );
}

export function comboKey(options: Record<string, string>, order: string[]): string {
  return order.map((n) => `${n}=${options[n] ?? ""}`).join("|");
}

export function variantTitle(options: Record<string, string>, order: string[]): string {
  const parts = order.map((n) => options[n]).filter(Boolean);
  return parts.length ? parts.join(" / ") : "Default";
}

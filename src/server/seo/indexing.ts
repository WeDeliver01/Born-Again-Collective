/**
 * Whether search engines may index the store. Read at request time (not build time) so the same
 * image can run on a temporary address with indexing off and on the real domain with it on.
 * Kept free of other imports because proxy.ts uses it.
 */
export function indexingAllowed(): boolean {
  return process.env.SITE_INDEXING !== "off";
}

export const NOINDEX_HEADER = "noindex, nofollow, noarchive";

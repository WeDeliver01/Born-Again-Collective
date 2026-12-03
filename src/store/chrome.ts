import "server-only";
import { cache } from "react";
import { getDb } from "@/db/client";
import { listCollections } from "@/server/catalog/queries";
import { getSetting } from "@/server/settings/service";

/** Data every storefront page needs: store details and navigation. Cached per request. */
export const getStoreChrome = cache(async () => {
  const db = getDb();
  const [profile, collections] = await Promise.all([getSetting(db, "store.profile"), listCollections(db)]);
  return { profile, collections };
});

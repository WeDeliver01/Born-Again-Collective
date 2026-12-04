import "server-only";
import { and, asc, avg, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import { type Actor, audit } from "@/server/audit";
import { viaCache } from "@/server/cache";
import { UserError } from "@/server/errors";
import { deleteMediaFiles, saveImage } from "@/server/media/store";
import { getSetting } from "@/server/settings/service";

const T = schema;

export const MAX_REVIEW_PHOTOS = 3;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
/** Orders that can be reviewed: the customer has the item. */
const REVIEWABLE: string[] = ["shipped", "delivered", "collected"];

export const reviewSchema = z.object({
  rating: z.coerce.number().int().min(1, "Choose a rating").max(5),
  title: z.string().trim().max(120).default(""),
  body: z.string().trim().min(10, "Tell others a little more (at least 10 characters)").max(3_000),
  name: z.string().trim().min(1, "Required").max(60),
});

type Order = typeof schema.orders.$inferSelect;

/** The items on an order a customer can review, with any review already left. */
export async function reviewableLines(db: DbOrTx, order: Order) {
  const lines = await db
    .select({
      id: T.orderLines.id,
      productId: T.orderLines.productId,
      title: T.orderLines.productTitle,
      variant: T.orderLines.variantTitle,
      imageId: T.orderLines.imageMediaId,
      slug: T.products.slug,
    })
    .from(T.orderLines)
    .innerJoin(T.products, eq(T.products.id, T.orderLines.productId))
    .where(and(eq(T.orderLines.orderId, order.id), isNull(T.orderLines.parentLineId)))
    .orderBy(asc(T.orderLines.position));
  const reviews = lines.length
    ? await db
        .select({ orderLineId: T.reviews.orderLineId, rating: T.reviews.rating, status: T.reviews.status })
        .from(T.reviews)
        .where(
          inArray(
            T.reviews.orderLineId,
            lines.map((l) => l.id),
          ),
        )
    : [];
  // One review per product per order, even when the order has two sizes of it.
  const seen = new Set<string>();
  return lines
    .filter((l) => {
      if (!l.productId || seen.has(l.productId)) return false;
      seen.add(l.productId);
      return true;
    })
    .map((l) => ({ ...l, review: reviews.find((r) => r.orderLineId === l.id) ?? null }));
}

/** A customer reviews something they bought. Photos are optional and stripped of location data. */
export async function submitReview(
  db: DbOrTx,
  order: Order,
  orderLineId: string,
  raw: z.input<typeof reviewSchema>,
  photos: File[] = [],
) {
  if (!REVIEWABLE.includes(order.status))
    throw new UserError("You can review your order once it has reached you.");
  const parsed = reviewSchema.safeParse(raw);
  if (!parsed.success)
    throw new UserError(
      "Please check the highlighted fields.",
      Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])),
    );
  const input = parsed.data;
  const line = (await reviewableLines(db, order)).find((l) => l.id === orderLineId);
  if (!line) throw new UserError("That item is not on this order.");
  if (line.review) throw new UserError("You have already reviewed this item. Thank you.");
  const files = photos.filter((f) => f.size > 0);
  if (files.length > MAX_REVIEW_PHOTOS) throw new UserError(`Add up to ${MAX_REVIEW_PHOTOS} photos.`);
  if (files.some((f) => f.size > MAX_PHOTO_BYTES)) throw new UserError("Each photo must be 8 MB or smaller.");

  const media = [];
  for (const f of files) media.push(await saveImage(db, f, `Customer photo of ${line.title}`));
  const rules = await getSetting(db, "reviews.moderation");
  const approve = rules.autoApprove && input.rating >= rules.minRatingToAutoApprove;
  const [row] = await db
    .insert(T.reviews)
    .values({
      productId: line.productId!,
      orderLineId: line.id,
      customerId: order.customerId,
      name: input.name,
      email: order.email,
      rating: input.rating,
      title: input.title,
      body: input.body,
      photoMediaIds: media.map((m) => m.id),
      status: approve ? "approved" : "pending",
      verified: true,
      moderatedAt: approve ? new Date() : null,
    })
    .onConflictDoNothing()
    .returning({ id: T.reviews.id, status: T.reviews.status });
  if (!row) throw new UserError("You have already reviewed this item. Thank you.");
  return row;
}

async function lockReview(db: DbOrTx, id: string) {
  const [r] = await db.select().from(T.reviews).where(eq(T.reviews.id, id)).for("update");
  if (!r) throw new UserError("That review was not found.");
  return r;
}

export async function moderateReview(db: DbOrTx, actor: Actor, id: string, status: "approved" | "rejected") {
  const r = await lockReview(db, id);
  await db.update(T.reviews).set({ status, moderatedAt: new Date() }).where(eq(T.reviews.id, id));
  await audit(db, actor, {
    action: `review.${status === "approved" ? "approve" : "reject"}`,
    entityType: "review",
    entityId: id,
    before: { status: r.status },
    after: { status },
  });
}

export async function replyToReview(db: DbOrTx, actor: Actor, id: string, reply: string) {
  const r = await lockReview(db, id);
  const text = reply.trim().slice(0, 2_000);
  await db.update(T.reviews).set({ reply: text }).where(eq(T.reviews.id, id));
  await audit(db, actor, {
    action: "review.reply",
    entityType: "review",
    entityId: id,
    before: { reply: r.reply },
    after: { reply: text },
  });
}

/** Remove a review and its photos. Returns the photo files to delete once the change is committed. */
export async function deleteReview(db: DbOrTx, actor: Actor, id: string) {
  const r = await lockReview(db, id);
  const media = r.photoMediaIds.length
    ? await db.select().from(T.media).where(inArray(T.media.id, r.photoMediaIds))
    : [];
  await db.delete(T.reviews).where(eq(T.reviews.id, id));
  if (media.length) await db.delete(T.media).where(inArray(T.media.id, r.photoMediaIds));
  await audit(db, actor, {
    action: "review.delete",
    entityType: "review",
    entityId: id,
    before: { productId: r.productId, rating: r.rating, name: r.name, body: r.body },
  });
  return () => Promise.all(media.map((m) => deleteMediaFiles(m.id, m.widths)));
}

/** Loader behind productReviews. */
async function loadProductReviews(db: DbOrTx, productId: string, limit = 50) {
  const where = and(eq(T.reviews.productId, productId), eq(T.reviews.status, "approved"));
  const [[stats], rows] = await Promise.all([
    db
      .select({ n: count(), avg: avg(T.reviews.rating) })
      .from(T.reviews)
      .where(where),
    db.select().from(T.reviews).where(where).orderBy(desc(T.reviews.createdAt)).limit(limit),
  ]);
  const ids = rows.flatMap((r) => r.photoMediaIds);
  const media = ids.length ? await db.select().from(T.media).where(inArray(T.media.id, ids)) : [];
  return {
    count: stats?.n ?? 0,
    average: stats?.avg ? Math.round(Number(stats.avg) * 10) / 10 : 0,
    reviews: rows.map((r) => ({
      id: r.id,
      name: r.name,
      rating: r.rating,
      title: r.title,
      body: r.body,
      reply: r.reply,
      verified: r.verified,
      createdAt: r.createdAt,
      photos: r.photoMediaIds.map((id) => media.find((m) => m.id === id)).filter((m) => m !== undefined),
    })),
  };
}

/** Approved reviews for a product page, newest first, with the average. */
export function productReviews(db: DbOrTx, productId: string, limit = 50) {
  return viaCache(db, `reviews:${productId}:${limit}`, ["reviews", "media"], 60_000, () =>
    loadProductReviews(db, productId, limit),
  );
}

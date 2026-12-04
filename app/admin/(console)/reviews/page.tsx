import { count, desc, eq, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/admin/action-form";
import { getDb, schema } from "@/db/client";
import { Stars } from "@/store/reviews-section";
import { buttonClass } from "@/ui/button";
import { Textarea } from "@/ui/form";
import { formatDateTime } from "@/ui/format";
import { mediaSrc } from "@/ui/media";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/surface";
import { deleteReviewAction, moderateAction, replyAction } from "./actions";

export const metadata: Metadata = { title: "Reviews" };

const T = schema;
const FILTERS = [
  { value: "pending", label: "To approve" },
  { value: "approved", label: "Published" },
  { value: "rejected", label: "Hidden" },
] as const;

export default async function Reviews({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const status = (FILTERS.find((f) => f.value === sp.status)?.value ?? "pending") as
    | "pending"
    | "approved"
    | "rejected";
  const db = getDb();
  const [rows, counts] = await Promise.all([
    db
      .select({
        r: T.reviews,
        product: T.products.title,
        slug: T.products.slug,
        orderId: T.orderLines.orderId,
      })
      .from(T.reviews)
      .innerJoin(T.products, eq(T.products.id, T.reviews.productId))
      .leftJoin(T.orderLines, eq(T.orderLines.id, T.reviews.orderLineId))
      .where(eq(T.reviews.status, status))
      .orderBy(desc(T.reviews.createdAt))
      .limit(100),
    db.select({ status: T.reviews.status, n: count() }).from(T.reviews).groupBy(T.reviews.status),
  ]);
  const ids = rows.flatMap((x) => x.r.photoMediaIds);
  const media = ids.length ? await db.select().from(T.media).where(inArray(T.media.id, ids)) : [];
  return (
    <>
      <PageHeader
        title="Reviews"
        description="Reviews come only from customers who received the item. Publish them, hide them, or reply publicly."
        action={
          <Link href="/admin/rules#Marketing" className={buttonClass("secondary")}>
            Review settings
          </Link>
        }
      />
      <div className="mb-5 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={`/admin/reviews?status=${f.value}`}
            className={`rounded-full border px-3.5 py-1.5 text-[13px] ${status === f.value ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}
          >
            {f.label} ({counts.find((c) => c.status === f.value)?.n ?? 0})
          </Link>
        ))}
      </div>
      {rows.length ? (
        <div className="space-y-4">
          {rows.map(({ r, product, slug, orderId }) => (
            <Card key={r.id}>
              <div className="grid grid-cols-1 gap-6 px-6 py-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <Stars value={r.rating} />
                    <Link
                      href={`/products/${slug}#reviews`}
                      target="_blank"
                      className="text-sm font-medium hover:underline"
                    >
                      {product}
                    </Link>
                    {r.verified ? <Badge tone="success">Verified buyer</Badge> : null}
                  </div>
                  {r.title ? <p className="font-medium">{r.title}</p> : null}
                  <p className="text-sm whitespace-pre-line text-ink-soft">{r.body}</p>
                  {r.photoMediaIds.length ? (
                    <div className="flex gap-2">
                      {r.photoMediaIds.map((id) => {
                        const m = media.find((x) => x.id === id);
                        return m ? (
                          <a key={id} href={mediaSrc(m, 1280)} target="_blank" rel="noreferrer">
                            {/* biome-ignore lint/performance/noImgElement: thumbnail */}
                            <img
                              src={mediaSrc(m, 320)}
                              alt=""
                              className="h-20 w-16 rounded-[var(--radius-sm)] object-cover"
                            />
                          </a>
                        ) : null;
                      })}
                    </div>
                  ) : null}
                  <p className="text-[12px] text-muted">
                    {r.name} · {r.email} · {formatDateTime(r.createdAt)}
                    {orderId ? (
                      <>
                        {" · "}
                        <Link href={`/admin/orders/${orderId}`} className="underline">
                          order
                        </Link>
                      </>
                    ) : null}
                  </p>
                </div>
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    {r.status !== "approved" ? (
                      <ActionForm
                        action={moderateAction.bind(null, r.id, "approved")}
                        submitLabel="Publish"
                      />
                    ) : null}
                    {r.status !== "rejected" ? (
                      <ActionForm
                        action={moderateAction.bind(null, r.id, "rejected")}
                        submitLabel="Hide"
                        variant="secondary"
                      />
                    ) : null}
                    <ActionForm
                      action={deleteReviewAction.bind(null, r.id)}
                      submitLabel="Delete"
                      variant="danger"
                      confirm="Delete this review and its photos?"
                    />
                  </div>
                  <ActionForm
                    action={replyAction.bind(null, r.id)}
                    submitLabel="Save reply"
                    variant="secondary"
                  >
                    <Textarea
                      name="reply"
                      rows={3}
                      defaultValue={r.reply}
                      placeholder="Public reply (optional)"
                      aria-label="Reply"
                    />
                  </ActionForm>
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState title={status === "pending" ? "Nothing to approve" : "No reviews here"}>
            Customers are asked for a review a few days after delivery.
          </EmptyState>
        </Card>
      )}
    </>
  );
}

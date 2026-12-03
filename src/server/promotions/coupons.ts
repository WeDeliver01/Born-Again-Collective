import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import { type Actor, audit } from "@/server/audit";
import { UserError } from "@/server/errors";

export class CouponError extends UserError {}

export const couponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{3,30}$/, "3 to 30 letters, numbers, - or _"),
    description: z.string().trim().max(200).default(""),
    type: z.enum(["percent", "fixed", "free_shipping"]),
    value: z.number().int().min(0),
    minSubtotalCents: z.number().int().min(0).default(0),
    startsAt: z.date().nullable().default(null),
    endsAt: z.date().nullable().default(null),
    usageLimit: z.number().int().min(1).nullable().default(null),
    usageLimitPerCustomer: z.number().int().min(1).nullable().default(null),
    productIds: z.array(z.uuid()).default([]),
    collectionIds: z.array(z.uuid()).default([]),
    active: z.boolean().default(true),
  })
  .superRefine((c, ctx) => {
    if (c.type === "percent" && (c.value < 1 || c.value > 100))
      ctx.addIssue({ code: "custom", path: ["value"], message: "1 to 100" });
    if (c.type === "fixed" && c.value < 100)
      ctx.addIssue({ code: "custom", path: ["value"], message: "At least R1" });
    if (c.startsAt && c.endsAt && c.endsAt <= c.startsAt)
      ctx.addIssue({ code: "custom", path: ["endsAt"], message: "Must be after the start" });
  });

export async function saveCoupon(
  db: DbOrTx,
  actor: Actor,
  id: string | null,
  input: unknown,
): Promise<string> {
  const parsed = couponSchema.safeParse(input);
  if (!parsed.success) {
    throw new CouponError(
      "Some fields need attention",
      Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])),
    );
  }
  const c = { ...parsed.data, value: parsed.data.type === "free_shipping" ? 0 : parsed.data.value };
  const [clash] = await db
    .select({ id: schema.coupons.id })
    .from(schema.coupons)
    .where(
      id ? and(eq(schema.coupons.code, c.code), ne(schema.coupons.id, id)) : eq(schema.coupons.code, c.code),
    );
  if (clash) throw new CouponError("That code already exists", { code: "Already used" });
  let couponId = id;
  if (id) {
    const res = await db
      .update(schema.coupons)
      .set({ ...c, updatedAt: new Date() })
      .where(eq(schema.coupons.id, id))
      .returning({ id: schema.coupons.id });
    if (!res.length) throw new CouponError("Code not found");
  } else {
    const [row] = await db.insert(schema.coupons).values(c).returning({ id: schema.coupons.id });
    couponId = row!.id;
  }
  await audit(db, actor, {
    action: id ? "coupon.updated" : "coupon.created",
    entityType: "coupon",
    entityId: couponId!,
    after: c,
  });
  return couponId!;
}

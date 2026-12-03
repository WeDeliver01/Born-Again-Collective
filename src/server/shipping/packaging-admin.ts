import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import { type Actor, audit } from "@/server/audit";
import { UserError } from "@/server/errors";

export const packagingSchema = z.object({
  name: z.string().trim().min(1, "Name the box").max(60),
  lengthMm: z.number().int().min(10).max(2_000),
  widthMm: z.number().int().min(10).max(2_000),
  heightMm: z.number().int().min(5).max(2_000),
  maxWeightGrams: z.number().int().min(100).max(70_000),
  emptyWeightGrams: z.number().int().min(0).max(10_000),
  active: z.boolean(),
  position: z.number().int().min(0).max(1_000).default(0),
});
export type PackagingInput = z.input<typeof packagingSchema>;

export async function savePackaging(db: DbOrTx, actor: Actor, id: string | null, raw: PackagingInput) {
  const parsed = packagingSchema.safeParse(raw);
  if (!parsed.success)
    throw new UserError(
      parsed.error.issues[0]?.message ?? "Check the box",
      Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])),
    );
  const v = parsed.data;
  const [before] = id ? await db.select().from(schema.packaging).where(eq(schema.packaging.id, id)) : [];
  if (id && !before) throw new UserError("Box not found");
  const [row] = id
    ? await db.update(schema.packaging).set(v).where(eq(schema.packaging.id, id)).returning()
    : await db.insert(schema.packaging).values(v).returning();
  await audit(db, actor, {
    action: id ? "packaging.updated" : "packaging.created",
    entityType: "packaging",
    entityId: row!.id,
    before: before ?? null,
    after: v,
  });
  return row!;
}

export async function deletePackaging(db: DbOrTx, actor: Actor, id: string) {
  const [row] = await db.delete(schema.packaging).where(eq(schema.packaging.id, id)).returning();
  if (row)
    await audit(db, actor, {
      action: "packaging.deleted",
      entityType: "packaging",
      entityId: id,
      before: row,
    });
}

import "server-only";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { type DbOrTx, schema } from "@/db/client";
import { UserError } from "@/server/errors";

/** Widths generated for every upload. Larger than the original is skipped. */
export const MEDIA_WIDTHS = [320, 640, 960, 1280, 1920] as const;
const MAX_BYTES = 15 * 1024 * 1024;
const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/heic", "image/heif"]);

export function mediaDir(): string {
  return resolve(/*turbopackIgnore: true*/ process.env.MEDIA_DIR ?? "storage/media");
}

export function mediaFileName(id: string, width: number): string {
  return `${id}-${width}.webp`;
}

export class MediaError extends UserError {}

/**
 * Store an uploaded image: strip metadata (location data from phones), correct rotation, and write
 * WebP copies at several widths so pages download only what the screen needs.
 */
export async function saveImage(db: DbOrTx, file: File, alt = ""): Promise<typeof schema.media.$inferSelect> {
  if (file.size > MAX_BYTES) throw new MediaError("Images must be 15 MB or smaller.");
  if (file.type && !ACCEPTED.has(file.type))
    throw new MediaError("Upload a JPG, PNG, WebP, AVIF or HEIC image.");
  const input = Buffer.from(await file.arrayBuffer());
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(input).rotate().metadata();
  } catch {
    throw new MediaError("That file is not an image this site can read.");
  }
  const rotated = (meta.orientation ?? 1) >= 5;
  const width = (rotated ? meta.height : meta.width) ?? 0;
  const height = (rotated ? meta.width : meta.height) ?? 0;
  if (width < 200 || height < 200) throw new MediaError("Images must be at least 200 pixels wide and tall.");

  const widths: number[] = MEDIA_WIDTHS.filter((w) => w <= width);
  if (!widths.length || widths[widths.length - 1]! < Math.min(width, 1920))
    widths.push(Math.min(width, 1920));

  const [row] = await db
    .insert(schema.media)
    .values({ alt, width, height, widths, bytes: file.size, originalName: file.name.slice(0, 200) })
    .returning();
  const dir = mediaDir();
  await mkdir(dir, { recursive: true });
  try {
    for (const w of widths) {
      const out = await sharp(input)
        .rotate()
        .resize({ width: w, withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
      await writeFile(join(dir, mediaFileName(row!.id, w)), out);
    }
  } catch (err) {
    await db.delete(schema.media).where(eq(schema.media.id, row!.id));
    throw err;
  }
  return row!;
}

export async function deleteMediaFiles(id: string, widths: number[]): Promise<void> {
  await Promise.all(widths.map((w) => rm(join(mediaDir(), mediaFileName(id, w)), { force: true })));
}

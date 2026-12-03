import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { mediaDir } from "@/server/media/store";

const NAME = /^[0-9a-f-]{36}-\d{2,4}\.webp$/;

/** Serves processed images from the media volume. File names are content-addressed, so cache forever. */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  if (!NAME.test(file)) return new Response("Not found", { status: 404 });
  try {
    const body = await readFile(join(mediaDir(), file));
    return new Response(body, {
      headers: {
        "content-type": "image/webp",
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

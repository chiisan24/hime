import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Result } from "@ehime-vote-navigator/domain";

import type { PageImage } from "../ocrTypes.js";

/**
 * Turns a picture a quarter turn counter-clockwise. A column of upright characters (vertical writing) becomes a
 * line of characters that lie on their side, read from the left to the right, which is the convention that
 * PaddleOCR itself follows for a tall box. The columns come out as lines in order from top to bottom, so the
 * column at the right (the first to be read) is the line at the top.
 *
 * The result is the whole turned picture: nothing is cut off. `region` is not changed: it still says which
 * part of the page the picture shows (the turn changes the picture, not where on the page it came from).
 */
export async function rotateCounterClockwise(image: PageImage): Promise<Result<PageImage, Readonly<{ code: "IMAGE_UNREADABLE" }>>> {
  let source: Awaited<ReturnType<typeof loadImage>>;
  try {
    source = await loadImage(Buffer.from(image.png));
  } catch {
    return { ok: false, error: { code: "IMAGE_UNREADABLE" } };
  }
  const { height, width } = source;
  if (width < 1 || height < 1) {
    return { ok: false, error: { code: "IMAGE_UNREADABLE" } };
  }
  const canvas = createCanvas(height, width);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, height, width);
  context.translate(0, width);
  context.rotate(-Math.PI / 2);
  context.drawImage(source, 0, 0);
  return {
    ok: true,
    value: { ...image, height: width, png: new Uint8Array(canvas.toBuffer("image/png")), width: height },
  };
}

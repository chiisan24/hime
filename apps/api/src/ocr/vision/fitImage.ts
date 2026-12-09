import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Result } from "@ehime-vote-navigator/domain";

import { MAX_CONVERSE_IMAGE_BYTES } from "../../aws/bedrockConverse.js";

/**
 * Makes a PNG fit what the Converse API takes: not larger than a side of `maxSidePx` and not more than
 * `maxBytes`. A picture that already fits is returned as it is (the same bytes). A larger one is drawn
 * smaller, in steps, until it fits; the picture is never cropped, so no text is cut off.
 */

export const DEFAULT_MAX_SIDE_PX = 2_000;
const MAX_SHRINK_ROUNDS = 6;
const SHRINK_FACTOR = 0.8;

export type FittedImage = Readonly<{
  height: number;
  png: Uint8Array;
  /** True when the picture was drawn smaller than the original. */
  scaled: boolean;
  width: number;
}>;

export type FitError = Readonly<{ code: "IMAGE_TOO_LARGE" | "IMAGE_UNREADABLE" }>;

export async function fitImageForConverse(
  png: Uint8Array,
  options: Readonly<{ maxBytes?: number; maxSidePx?: number }> = {},
): Promise<Result<FittedImage, FitError>> {
  const maxSide = options.maxSidePx ?? DEFAULT_MAX_SIDE_PX;
  const maxBytes = options.maxBytes ?? MAX_CONVERSE_IMAGE_BYTES;

  let image: Awaited<ReturnType<typeof loadImage>>;
  try {
    image = await loadImage(Buffer.from(png));
  } catch {
    return { ok: false, error: { code: "IMAGE_UNREADABLE" } };
  }
  const { height, width } = image;
  if (width < 1 || height < 1) {
    return { ok: false, error: { code: "IMAGE_UNREADABLE" } };
  }
  if (Math.max(width, height) <= maxSide && png.length <= maxBytes) {
    return { ok: true, value: { height, png, scaled: false, width } };
  }

  let scale = Math.min(1, maxSide / Math.max(width, height));
  for (let round = 0; round < MAX_SHRINK_ROUNDS; round += 1) {
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const canvas = createCanvas(targetWidth, targetHeight);
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    const bytes = new Uint8Array(canvas.toBuffer("image/png"));
    if (bytes.length <= maxBytes) {
      return { ok: true, value: { height: targetHeight, png: bytes, scaled: true, width: targetWidth } };
    }
    scale *= SHRINK_FACTOR;
  }
  return { ok: false, error: { code: "IMAGE_TOO_LARGE" } };
}

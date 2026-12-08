import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";

import { pngWithBoxes } from "../../../../../tests/harness/ocr-vision/images.js";
import { FULL_PAGE, type PageImage } from "../ocrTypes.js";
import { rotateCounterClockwise } from "./rotate.js";

async function pixelOf(png: Uint8Array, x: number, y: number): Promise<number> {
  const image = await loadImage(Buffer.from(png));
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  return context.getImageData(x, y, 1, 1).data[0] ?? -1;
}

describe("turning a picture a quarter turn counter-clockwise", () => {
  it("makes the top of the picture the left of the result, and the right of the picture the top of the result", async () => {
    // A mark in the top-left corner of a picture 100 wide and 40 tall, and a mark on its right edge.
    const png = pngWithBoxes(100, 40, [
      { height: 10, left: 0, top: 0, width: 20 },
      { height: 10, left: 90, top: 15, width: 10 },
    ]);
    const image: PageImage = { dpi: 300, height: 40, page: 2, png, region: { x0: 0.1, x1: 0.6, y0: 0.2, y1: 0.4 }, width: 100 };

    const turned = await rotateCounterClockwise(image);

    expect(turned.ok).toBe(true);
    if (!turned.ok) {
      return;
    }
    expect(turned.value).toMatchObject({ dpi: 300, height: 100, page: 2, width: 40 });
    // The place on the page does not change with the turn.
    expect(turned.value.region).toEqual(image.region);
    // The top-left mark is at the bottom-left of the result; the right-edge mark is at the top of the result.
    expect(await pixelOf(turned.value.png, 5, 95)).toBe(0);
    expect(await pixelOf(turned.value.png, 5, 5)).toBe(255);
    expect(await pixelOf(turned.value.png, 20, 5)).toBe(0);
    expect(await pixelOf(turned.value.png, 35, 95)).toBe(255);
  });

  it("reports bytes that are not a picture", async () => {
    const broken: PageImage = { dpi: 300, height: 1, page: 1, png: new Uint8Array([1, 2, 3]), region: FULL_PAGE, width: 1 };

    expect(await rotateCounterClockwise(broken)).toEqual({ error: { code: "IMAGE_UNREADABLE" }, ok: false });
  });
});

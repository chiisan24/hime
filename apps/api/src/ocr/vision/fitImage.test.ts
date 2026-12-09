import { loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";

import { pngWithBoxes } from "../../../../../tests/harness/ocr-vision/images.js";
import { DEFAULT_MAX_SIDE_PX, fitImageForConverse } from "./fitImage.js";

describe("making a picture fit the Converse API", () => {
  it("returns a picture that already fits as it is, byte for byte", async () => {
    const png = pngWithBoxes(400, 300, [{ height: 100, left: 20, top: 20, width: 200 }]);

    const fitted = await fitImageForConverse(png);

    expect(fitted).toEqual({ ok: true, value: { height: 300, png, scaled: false, width: 400 } });
    expect(fitted.ok && fitted.value.png).toBe(png);
  });

  it("draws a picture that is too large smaller, in proportion, and never crops it", async () => {
    const png = pngWithBoxes(3000, 500, [{ height: 100, left: 0, top: 0, width: 3000 }]);

    const fitted = await fitImageForConverse(png);

    expect(fitted.ok).toBe(true);
    if (!fitted.ok) {
      return;
    }
    expect(fitted.value).toMatchObject({ height: Math.round((500 * DEFAULT_MAX_SIDE_PX) / 3000), scaled: true, width: DEFAULT_MAX_SIDE_PX });
    const decoded = await loadImage(Buffer.from(fitted.value.png));
    expect([decoded.width, decoded.height]).toEqual([fitted.value.width, fitted.value.height]);
  });

  it("makes a picture smaller until it is within the byte limit, or says it cannot", async () => {
    const png = pngWithBoxes(1200, 1200, Array.from({ length: 40 }, (_, index) => ({ height: 10, left: (index * 7) % 900, top: index * 28, width: 300 })));

    const small = await fitImageForConverse(png, { maxBytes: png.length - 1 });
    expect(small.ok && small.value.scaled).toBe(true);
    expect(small.ok && small.value.png.length).toBeLessThanOrEqual(png.length - 1);

    expect(await fitImageForConverse(png, { maxBytes: 10 })).toEqual({ error: { code: "IMAGE_TOO_LARGE" }, ok: false });
  });

  it("reports bytes that are not a picture", async () => {
    expect(await fitImageForConverse(new Uint8Array([1, 2, 3]))).toEqual({ error: { code: "IMAGE_UNREADABLE" }, ok: false });
  });
});

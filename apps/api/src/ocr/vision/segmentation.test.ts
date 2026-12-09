import { describe, expect, it } from "vitest";

import { columnBoxes, lineBoxes, pngWithBoxes, type DrawingBox } from "../../../../../tests/harness/ocr-vision/images.js";
import { loadImage } from "@napi-rs/canvas";
import { FULL_PAGE, type NormalizedBox, type PageImage } from "../ocrTypes.js";
import { cropBlock, segmentBlocks } from "./segmentation.js";

function page(width: number, height: number, boxes: readonly DrawingBox[], region: NormalizedBox = FULL_PAGE): PageImage {
  return { dpi: 300, height, page: 1, png: pngWithBoxes(width, height, boxes), region, width };
}

async function blocksOf(image: PageImage) {
  const result = await segmentBlocks(image);
  if (!result.ok) {
    throw new Error("segmentation failed");
  }
  return result.value;
}

describe("cutting a page into blocks of text", () => {
  it("keeps the lines of one paragraph together and cuts at a gap much wider than a line", async () => {
    // Two paragraphs of 4 lines (line 20 px, gap 8 px) and 120 px of white between them.
    const first = lineBoxes(60, 40, 600, 4, 20, 8);
    const second = lineBoxes(60, 40 + 4 * 28 + 120, 600, 4, 20, 8);

    const blocks = await blocksOf(page(720, 520, [...first, ...second]));

    expect(blocks).toHaveLength(2);
    expect(blocks.map((block) => block.orientation)).toEqual(["horizontal", "horizontal"]);
    expect(blocks[0]?.pixels.top).toBe(40);
    expect(blocks[1]?.pixels.top).toBe(40 + 4 * 28 + 120);
    expect(blocks.every((block) => block.pixels.left === 60 && block.pixels.right === 660)).toBe(true);
  });

  it("finds the columns of vertical text and reads them from the right when most blocks are vertical", async () => {
    // Four columns of 40 px, with 90 px of white between them: widths and gaps of vertical typesetting.
    const columns = columnBoxes(60, 50, 500, 4, 40, 90);

    const blocks = await blocksOf(page(620, 600, columns));

    expect(blocks).toHaveLength(4);
    expect(blocks.map((block) => block.orientation)).toEqual(["vertical", "vertical", "vertical", "vertical"]);
    // From the right-hand column to the left-hand one.
    expect(blocks.map((block) => block.pixels.left)).toEqual([...columns.map((column) => column.left)].reverse());
  });

  it("reads columns from the left when most blocks are horizontal", async () => {
    // Two columns of lines side by side, with a gutter of 100 px.
    const left = lineBoxes(40, 40, 260, 5, 20, 8);
    const right = lineBoxes(400, 40, 260, 5, 20, 8);

    const blocks = await blocksOf(page(720, 260, [...left, ...right]));

    expect(blocks.map((block) => block.pixels.left)).toEqual([40, 400]);
  });

  it("makes a large vertical heading, its small reading and the body three kinds of block, each with its place on the page", async () => {
    // A heading column (two large glyphs stacked), the reading column to its right, and a paragraph below.
    const heading: DrawingBox[] = [
      { height: 130, left: 400, top: 40, width: 110 },
      { height: 130, left: 400, top: 190, width: 110 },
    ];
    const reading: DrawingBox[] = [{ height: 60, left: 560, top: 40, width: 24 }];
    const body = lineBoxes(60, 400, 560, 3, 20, 8);

    const blocks = await blocksOf(page(700, 520, [...heading, ...reading, ...body]));

    expect(blocks.length).toBeGreaterThanOrEqual(2);
    const bodyBlock = blocks.find((block) => block.pixels.top >= 380);
    expect(bodyBlock?.orientation).toBe("horizontal");
    const headingBlock = blocks.find((block) => block.pixels.left >= 400 && block.pixels.top < 100);
    expect(headingBlock?.orientation).toBe("vertical");
    // The box is the place on the page, as a share of the page.
    expect(bodyBlock?.box.x0).toBeCloseTo(60 / 700, 6);
    expect(bodyBlock?.box.y0).toBeCloseTo(400 / 520, 6);
  });

  it("tells one column of upright characters (bands about as tall as the column is wide) from a narrow paragraph of thin lines", async () => {
    // Three characters of 44 px stacked with 18 px between them: on its own it looks like three lines of text.
    const stack: DrawingBox[] = [0, 1, 2].map((index) => ({ height: 44, left: 60, top: 40 + index * 62, width: 44 }));
    // A narrow paragraph: 12 lines of 12 px, 5 px apart, 44 px wide.
    const narrow = lineBoxes(60, 40, 44, 12, 12, 5);

    const stacked = await blocksOf(page(200, 300, stack));
    const lines = await blocksOf(page(200, 300, narrow));

    expect(stacked.map((block) => block.orientation)).toEqual(["vertical"]);
    expect(lines.map((block) => block.orientation)).toEqual(["horizontal"]);
  });

  it("does not take one line of separate characters for columns of vertical text", async () => {
    // Eight characters of 28 px with 5 px between them, in one line: the gaps between characters are regular, and they are not columns.
    const line: DrawingBox[] = Array.from({ length: 8 }, (_, index) => ({ height: 28, left: 20 + index * 33, top: 20, width: 28 }));
    // Three lines of such characters.
    const paragraph: DrawingBox[] = [0, 1, 2].flatMap((row) =>
      Array.from({ length: 8 }, (_, index) => ({ height: 28, left: 20 + index * 33, top: 20 + row * 62, width: 28 })),
    );

    const single = await blocksOf(page(320, 80, line));
    const several = await blocksOf(page(320, 200, paragraph));

    expect(single.map((block) => block.orientation)).toEqual(["horizontal"]);
    // The lines are 34 px apart, wider than a line is thick, so each may be a block of its own; none of them is vertical.
    expect(several.length).toBeGreaterThan(0);
    expect(several.every((block) => block.orientation === "horizontal")).toBe(true);
  });

  it("gives the box in the coordinates of the page when the image is a part of the page", async () => {
    const region: NormalizedBox = { x0: 0.5, x1: 1, y0: 0.2, y1: 0.7 };

    const blocks = await blocksOf(page(200, 100, [{ height: 40, left: 20, top: 10, width: 100 }], region));

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.box.x0).toBeCloseTo(0.5 + 0.5 * (20 / 200), 6);
    expect(blocks[0]?.box.x1).toBeCloseTo(0.5 + 0.5 * (120 / 200), 6);
    expect(blocks[0]?.box.y0).toBeCloseTo(0.2 + 0.5 * (10 / 100), 6);
    expect(blocks[0]?.box.y1).toBeCloseTo(0.2 + 0.5 * (50 / 100), 6);
  });

  it("gives no block for a blank page and drops specks of dust", async () => {
    expect(await blocksOf(page(300, 200, []))).toEqual([]);
    expect(await blocksOf(page(300, 200, [{ height: 2, left: 10, top: 10, width: 3 }]))).toEqual([]);
  });

  it("reports a picture that cannot be read", async () => {
    const result = await segmentBlocks({ ...page(10, 10, []), png: new Uint8Array([1, 2, 3]) });

    expect(result).toEqual({ error: { code: "IMAGE_UNREADABLE" }, ok: false });
  });
});

describe("cropping a block", () => {
  it("cuts the block with a margin of white, never beyond the image, and keeps its place on the page", async () => {
    const image = page(300, 200, [{ height: 40, left: 100, top: 60, width: 80 }]);
    const [block] = await blocksOf(image);
    if (block === undefined) {
      throw new Error("no block");
    }

    const cropped = await cropBlock(image, block, 12);

    expect(cropped.ok).toBe(true);
    if (!cropped.ok) {
      return;
    }
    expect(cropped.value.width).toBe(80 + 24);
    expect(cropped.value.height).toBe(40 + 24);
    expect(cropped.value.region.x0).toBeCloseTo(88 / 300, 6);
    expect(cropped.value.region.y1).toBeCloseTo(112 / 200, 6);
    const decoded = await loadImage(Buffer.from(cropped.value.png));
    expect(decoded.width).toBe(cropped.value.width);
    expect(decoded.height).toBe(cropped.value.height);

    const edge = await cropBlock(image, block, 5_000);
    expect(edge.ok && edge.value.width).toBe(300);
    expect(edge.ok && edge.value.height).toBe(200);
  });
});

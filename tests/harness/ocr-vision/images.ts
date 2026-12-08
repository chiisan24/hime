import { createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";

/**
 * Pictures for the tests of the image reading. None of them holds a real document: they are a header with a
 * size (for the checks of the client), or boxes of ink drawn on white (for the cutting of blocks), or a
 * picture of any content (the engines in the tests are fakes and never look at it).
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** Bytes that start like a PNG of the given size; enough for the checks of the client, not a picture that can be drawn. */
export function headerOnlyPng(width: number, height: number, extraBytes = 0): Uint8Array {
  const bytes = new Uint8Array(24 + extraBytes);
  bytes.set(PNG_SIGNATURE, 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

export type DrawingBox = Readonly<{ height: number; left: number; top: number; width: number }>;

/** A white picture with black boxes: each box stands for a block of ink (a line, a column, a heading). */
export function pngWithBoxes(width: number, height: number, boxes: readonly DrawingBox[]): Uint8Array {
  const canvas: Canvas = createCanvas(width, height);
  const context: SKRSContext2D = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#000000";
  for (const box of boxes) {
    context.fillRect(box.left, box.top, box.width, box.height);
  }
  return new Uint8Array(canvas.toBuffer("image/png"));
}

/** Rows of text drawn as thin boxes: `lines` lines of `lineHeight` pixels with `gap` pixels between them. */
export function lineBoxes(
  left: number,
  top: number,
  width: number,
  lines: number,
  lineHeight: number,
  gap: number,
): readonly DrawingBox[] {
  return Array.from({ length: lines }, (_, index) => ({
    height: lineHeight,
    left,
    top: top + index * (lineHeight + gap),
    width,
  }));
}

/** Columns of text drawn as thin boxes, the first at `left` and the others to its right. */
export function columnBoxes(
  left: number,
  top: number,
  height: number,
  columns: number,
  columnWidth: number,
  gap: number,
): readonly DrawingBox[] {
  return Array.from({ length: columns }, (_, index) => ({
    height,
    left: left + index * (columnWidth + gap),
    top,
    width: columnWidth,
  }));
}

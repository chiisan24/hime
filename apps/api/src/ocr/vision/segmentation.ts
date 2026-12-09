import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Result } from "@ehime-vote-navigator/domain";

import type { NormalizedBox, PageImage } from "../ocrTypes.js";

/**
 * Cuts a page image into blocks of text (a name heading, a column, a paragraph) before the blocks are read.
 * It looks only at where the ink is: it finds the white gaps between blocks and cuts along the widest of them
 * (the recursive X-Y cut), and it needs no model and sends nothing anywhere. A gap counts as a gap between
 * blocks when it is wider than the usual thickness of a line or a column of the block, so the space
 * between two lines of one paragraph does not cut the paragraph.
 *
 * What PaddleOCR missed in the trial of 2026-11-11 (a large vertical name and its small reading) are
 * blocks of their own here, with the position kept, so a reader (a person or a model) is shown one
 * block at a time and the box of every block is known on the page.
 */

export type OrientationHint = "horizontal" | "unknown" | "vertical";

export type SegmentedBlock = Readonly<{
  /** The block on the page, in the coordinates of the page (the image's own region is taken into account). */
  box: NormalizedBox;
  /** Share of the block's pixels that are ink. */
  inkRatio: number;
  /** A guess from the layout, used only as a hint for the reader. */
  orientation: OrientationHint;
  /** The block in the pixels of the image: [left, right) and [top, bottom). */
  pixels: Readonly<{ bottom: number; left: number; right: number; top: number }>;
}>;

export type SegmentationOptions = Readonly<{
  /** A gap is a cut when it is at least this many times the usual thickness of a line (or column). Default 1.2. */
  gapToThickness?: number;
  /** Blocks with less ink than this (specks) are dropped. Default 40 pixels. */
  minInkPixels?: number;
  /** The ink threshold, 0 to 255 (darker is ink). Default: Otsu's threshold of the image. */
  inkThreshold?: number;
  /** The most levels of cutting. Default 8. */
  maxDepth?: number;
}>;

export type SegmentationError = Readonly<{ code: "IMAGE_UNREADABLE" }>;

const DEFAULT_GAP_TO_THICKNESS = 1.2;
const DEFAULT_MIN_INK_PIXELS = 40;
const DEFAULT_MAX_DEPTH = 8;
/** A cut needs a gap of at least this many pixels, whatever the thickness says. */
const MIN_GAP_PIXELS = 6;
const ORIENTATION_RATIO = 1.8;
const ORIENTATION_MIN_SCORE = 0.12;
const ASPECT_RATIO = 1.5;

type Block = { bottom: number; left: number; right: number; top: number };
type Run = Readonly<{ end: number; start: number }>;

/** Otsu's threshold of a grey image: the level that best separates dark from light. */
function otsuThreshold(histogram: readonly number[], total: number): number {
  let sumAll = 0;
  histogram.forEach((count, level) => {
    sumAll += level * count;
  });
  let sumBackground = 0;
  let weightBackground = 0;
  let best = 0;
  let bestVariance = -1;
  for (let level = 0; level < 256; level += 1) {
    weightBackground += histogram[level] ?? 0;
    if (weightBackground === 0) {
      continue;
    }
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) {
      break;
    }
    sumBackground += level * (histogram[level] ?? 0);
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sumAll - sumBackground) / weightForeground;
    const variance = weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      best = level;
    }
  }
  return best;
}

type InkMap = Readonly<{ height: number; ink: Uint8Array; width: number }>;

async function inkMapOf(png: Uint8Array, threshold: number | undefined): Promise<Result<InkMap, SegmentationError>> {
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
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  // Transparent pixels are drawn on white, so a clear background is paper and not ink.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);

  const grey = new Uint8Array(width * height);
  const histogram = Array.from({ length: 256 }, () => 0);
  for (let index = 0; index < grey.length; index += 1) {
    const offset = index * 4;
    const level = Math.round(0.299 * (data[offset] ?? 255) + 0.587 * (data[offset + 1] ?? 255) + 0.114 * (data[offset + 2] ?? 255));
    grey[index] = level;
    histogram[level] = (histogram[level] ?? 0) + 1;
  }
  const level = threshold ?? otsuThreshold(histogram, grey.length);
  const ink = new Uint8Array(grey.length);
  for (let index = 0; index < grey.length; index += 1) {
    ink[index] = (grey[index] ?? 255) <= level && level < 250 ? 1 : 0;
  }
  return { ok: true, value: { height, ink, width } };
}

function inkProfile(map: InkMap, block: Block, axis: "columns" | "rows"): Int32Array {
  const length = axis === "rows" ? block.bottom - block.top : block.right - block.left;
  const profile = new Int32Array(length);
  for (let y = block.top; y < block.bottom; y += 1) {
    const rowStart = y * map.width;
    for (let x = block.left; x < block.right; x += 1) {
      if (map.ink[rowStart + x] === 1) {
        if (axis === "rows") {
          profile[y - block.top] = (profile[y - block.top] ?? 0) + 1;
        } else {
          profile[x - block.left] = (profile[x - block.left] ?? 0) + 1;
        }
      }
    }
  }
  return profile;
}

/** Runs of the profile above the noise level: where the ink is, along one axis. */
function runsOf(profile: Int32Array, noise: number): Run[] {
  const runs: Run[] = [];
  let start = -1;
  profile.forEach((value, index) => {
    if (value > noise && start < 0) {
      start = index;
    } else if (value <= noise && start >= 0) {
      runs.push({ end: index, start });
      start = -1;
    }
  });
  if (start >= 0) {
    runs.push({ end: profile.length, start });
  }
  return runs;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length === 0 ? 0 : sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function gapsOf(runs: readonly Run[]): number[] {
  return runs.slice(1).map((run, index) => run.start - (runs[index]?.end ?? run.start));
}

/** The tightest box around the ink of a block, or `undefined` when there is none. */
function trimmed(map: InkMap, block: Block): Block | undefined {
  const rows = runsOf(inkProfile(map, block, "rows"), 0);
  const columns = runsOf(inkProfile(map, block, "columns"), 0);
  const firstRow = rows[0];
  const lastRow = rows.at(-1);
  const firstColumn = columns[0];
  const lastColumn = columns.at(-1);
  if (firstRow === undefined || lastRow === undefined || firstColumn === undefined || lastColumn === undefined) {
    return undefined;
  }
  return {
    bottom: block.top + lastRow.end,
    left: block.left + firstColumn.start,
    right: block.left + lastColumn.end,
    top: block.top + firstRow.start,
  };
}

type Cut = Readonly<{ axis: "columns" | "rows"; at: readonly [number, number]; strength: number }>;

/**
 * The widest gap that is wide enough to be a cut between blocks. "Wide enough" is measured against the size of the text: the
 * thinner of the two usual thicknesses of the block, that of the bands of ink along the rows (the lines of horizontal text) and
 * along the columns (the columns of vertical text). A gutter between two columns of lines is then compared with the height of
 * a line, not with the width of a column, and the space between two lines of a paragraph is smaller than a line.
 */
function bestCut(map: InkMap, block: Block, gapToThickness: number): Cut | undefined {
  const axes = (["rows", "columns"] as const).map((axis) => ({ axis, runs: runsOf(inkProfile(map, block, axis), 0) }));
  const thicknesses = axes.flatMap(({ runs }) => (runs.length === 0 ? [] : [median(runs.map((run) => run.end - run.start))]));
  const textSize = Math.min(...thicknesses);
  const needed = Math.max(MIN_GAP_PIXELS, gapToThickness * textSize);

  let best: Cut | undefined;
  for (const { axis, runs } of axes) {
    if (runs.length < 2) {
      continue;
    }
    runs.slice(1).forEach((run, index) => {
      const before = runs[index];
      if (before === undefined) {
        return;
      }
      const gap = run.start - before.end;
      if (gap >= needed) {
        const strength = gap / needed;
        if (best === undefined || strength > best.strength) {
          best = { at: [before.end, run.start], axis, strength };
        }
      }
    });
  }
  return best;
}

type Node = { children: readonly Node[]; cutAxis: "columns" | "rows" | null; leaf: Block | null };

function cutTree(map: InkMap, block: Block, depth: number, options: Required<Pick<SegmentationOptions, "gapToThickness" | "maxDepth">>): Node | undefined {
  const box = trimmed(map, block);
  if (box === undefined) {
    return undefined;
  }
  const cut = depth >= options.maxDepth ? undefined : bestCut(map, box, options.gapToThickness);
  if (cut === undefined) {
    return { children: [], cutAxis: null, leaf: box };
  }
  const first: Block =
    cut.axis === "rows"
      ? { ...box, bottom: box.top + cut.at[0] }
      : { ...box, right: box.left + cut.at[0] };
  const second: Block =
    cut.axis === "rows"
      ? { ...box, top: box.top + cut.at[1] }
      : { ...box, left: box.left + cut.at[1] };
  const children = [first, second].flatMap((part) => {
    const child = cutTree(map, part, depth + 1, options);
    return child === undefined ? [] : [child];
  });
  return children.length === 1 && children[0] !== undefined ? children[0] : { children, cutAxis: cut.axis, leaf: null };
}

function leavesOf(node: Node, columnsRightToLeft: boolean): Block[] {
  if (node.leaf !== null) {
    return [node.leaf];
  }
  const ordered = node.cutAxis === "columns" && columnsRightToLeft ? [...node.children].reverse() : node.children;
  return ordered.flatMap((child) => leavesOf(child, columnsRightToLeft));
}

type AxisShape = Readonly<{ bands: number; score: number; thickness: number }>;

/**
 * How regular the bands of one axis are: the mean gap between bands over their mean thickness (0 when there are fewer than two),
 * and the mean thickness of a band.
 */
function axisShape(profile: Int32Array): AxisShape {
  const runs = runsOf(profile, 0);
  if (runs.length === 0) {
    return { bands: 0, score: 0, thickness: 0 };
  }
  const thickness = runs.reduce((sum, run) => sum + (run.end - run.start), 0) / runs.length;
  if (runs.length < 2) {
    return { bands: 1, score: 0, thickness };
  }
  const gaps = gapsOf(runs);
  const meanGap = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  return { bands: runs.length, score: thickness === 0 ? 0 : meanGap / thickness, thickness };
}

/** A column of upright characters has bands about as thick as the column is wide; a narrow paragraph has thin lines. */
const STACK_THICKNESS_MIN = 0.5;
const STACK_THICKNESS_MAX = 1.6;

/**
 * Lines of horizontal text are separated by clearly wider gaps than the characters of a line, and columns of vertical
 * text by clearly wider gaps than the characters of a column. The axis with the more regular wide gaps tells the direction;
 * a block with a single line (or column) is told by its shape.
 */
function orientationOf(map: InkMap, block: Block): OrientationHint {
  const rows = axisShape(inkProfile(map, block, "rows"));
  const columns = axisShape(inkProfile(map, block, "columns"));
  const width = block.right - block.left;
  const height = block.bottom - block.top;
  // One column of upright characters: several bands one above the other, each about as tall as the column is wide.
  // (Looked at alone it has the bands of a few lines of text, and only its shape tells it from them.)
  if (
    columns.bands === 1 &&
    rows.bands >= 2 &&
    height >= ASPECT_RATIO * width &&
    rows.thickness >= STACK_THICKNESS_MIN * width &&
    rows.thickness <= STACK_THICKNESS_MAX * width
  ) {
    return "vertical";
  }
  // The bands of an axis tell the direction only when they are long: lines are much longer than they are thick, and so
  // are columns. The characters of one line are bands that are as long as they are thick, and say nothing about the direction.
  const rowsScore = width >= ASPECT_RATIO * rows.thickness ? rows.score : 0;
  const columnsScore = height >= ASPECT_RATIO * columns.thickness ? columns.score : 0;
  if (rowsScore >= ORIENTATION_MIN_SCORE && rowsScore >= ORIENTATION_RATIO * columnsScore) {
    return "horizontal";
  }
  if (columnsScore >= ORIENTATION_MIN_SCORE && columnsScore >= ORIENTATION_RATIO * rowsScore) {
    return "vertical";
  }
  if (width >= ASPECT_RATIO * height) {
    return "horizontal";
  }
  return height >= ASPECT_RATIO * width ? "vertical" : "unknown";
}

function inkPixels(map: InkMap, block: Block): number {
  let count = 0;
  for (let y = block.top; y < block.bottom; y += 1) {
    for (let x = block.left; x < block.right; x += 1) {
      count += map.ink[y * map.width + x] ?? 0;
    }
  }
  return count;
}

/**
 * The blocks of text of an image, in reading order: top to bottom, and, between columns, from the right when most
 * blocks are vertical and from the left otherwise. Specks of dust are dropped. An image with no ink gives no block.
 */
export async function segmentBlocks(
  image: PageImage,
  options: SegmentationOptions = {},
): Promise<Result<readonly SegmentedBlock[], SegmentationError>> {
  const mapResult = await inkMapOf(image.png, options.inkThreshold);
  if (!mapResult.ok) {
    return mapResult;
  }
  const map = mapResult.value;
  const tree = cutTree(map, { bottom: map.height, left: 0, right: map.width, top: 0 }, 0, {
    gapToThickness: options.gapToThickness ?? DEFAULT_GAP_TO_THICKNESS,
    maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
  });
  if (tree === undefined) {
    return { ok: true, value: [] };
  }

  const minInk = options.minInkPixels ?? DEFAULT_MIN_INK_PIXELS;
  const firstPass = leavesOf(tree, false).filter((block) => inkPixels(map, block) >= minInk);
  const hints = firstPass.map((block) => orientationOf(map, block));
  const vertical = hints.filter((hint) => hint === "vertical").length;
  const horizontal = hints.filter((hint) => hint === "horizontal").length;
  const leaves = vertical > horizontal ? leavesOf(tree, true).filter((block) => inkPixels(map, block) >= minInk) : firstPass;

  const spanX = image.region.x1 - image.region.x0;
  const spanY = image.region.y1 - image.region.y0;
  const blocks = leaves.map<SegmentedBlock>((block) => {
    const area = (block.right - block.left) * (block.bottom - block.top);
    return {
      box: {
        x0: image.region.x0 + (block.left / map.width) * spanX,
        x1: image.region.x0 + (block.right / map.width) * spanX,
        y0: image.region.y0 + (block.top / map.height) * spanY,
        y1: image.region.y0 + (block.bottom / map.height) * spanY,
      },
      inkRatio: area === 0 ? 0 : inkPixels(map, block) / area,
      orientation: orientationOf(map, block),
      pixels: { bottom: block.bottom, left: block.left, right: block.right, top: block.top },
    };
  });
  return { ok: true, value: blocks };
}

/**
 * One block as an image of its own, with a margin of white around it (at most `marginPixels`, never beyond the image),
 * so that the reader sees the block and the paper around it. The box keeps the position on the page.
 */
export async function cropBlock(
  image: PageImage,
  block: SegmentedBlock,
  marginPixels = 12,
): Promise<Result<PageImage, SegmentationError>> {
  let source: Awaited<ReturnType<typeof loadImage>>;
  try {
    source = await loadImage(Buffer.from(image.png));
  } catch {
    return { ok: false, error: { code: "IMAGE_UNREADABLE" } };
  }
  const left = Math.max(0, block.pixels.left - marginPixels);
  const top = Math.max(0, block.pixels.top - marginPixels);
  const right = Math.min(source.width, block.pixels.right + marginPixels);
  const bottom = Math.min(source.height, block.pixels.bottom + marginPixels);
  const width = right - left;
  const height = bottom - top;
  if (width < 1 || height < 1) {
    return { ok: false, error: { code: "IMAGE_UNREADABLE" } };
  }
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(source, left, top, width, height, 0, 0, width, height);

  const spanX = image.region.x1 - image.region.x0;
  const spanY = image.region.y1 - image.region.y0;
  return {
    ok: true,
    value: {
      dpi: image.dpi,
      height,
      page: image.page,
      png: new Uint8Array(canvas.toBuffer("image/png")),
      region: {
        x0: image.region.x0 + (left / source.width) * spanX,
        x1: image.region.x0 + (right / source.width) * spanX,
        y0: image.region.y0 + (top / source.height) * spanY,
        y1: image.region.y0 + (bottom / source.height) * spanY,
      },
      width,
    },
  };
}

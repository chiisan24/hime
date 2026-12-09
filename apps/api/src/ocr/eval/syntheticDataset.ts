import { createCanvas, GlobalFonts, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";
import type { Result } from "@ehime-vote-navigator/domain";

import { FULL_PAGE, type PageImage } from "../ocrTypes.js";
import type { EvaluationSample, SampleKind, SampleOrientation } from "./evaluationTypes.js";

/**
 * Test images that this repository draws by itself, from texts it wrote. They stand in for the
 * kinds of text that PaddleOCR missed in the trial of 2026-11-11: a large vertical name with a
 * small reading (furigana) beside it, the reading alone, vertical running text, and horizontal
 * running text in two sizes. The names and sentences are made up; they belong to no real person,
 * party or document, so the images can go to an external service after the plan is approved.
 * The reference of each image is exact, because the image is drawn from it.
 */

const SERIF_FONTS = ["Yu Mincho", "MS Mincho", "Noto Serif JP", "HGMinchoE", "BIZ UDMincho"] as const;
const SANS_FONTS = ["Yu Gothic", "Meiryo", "Noto Sans JP", "MS Gothic", "BIZ UDGothic"] as const;

export type SyntheticError = Readonly<{ code: "FONT_UNAVAILABLE" }>;

function availableFont(candidates: readonly string[]): string | undefined {
  const installed = new Set(GlobalFonts.families.map((entry) => entry.family));
  return candidates.find((name) => installed.has(name));
}

type Drawing = Readonly<{ context: SKRSContext2D; font: (size: number, family: string) => void }>;

function newCanvas(width: number, height: number): { canvas: Canvas; drawing: Drawing } {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#000000";
  context.textBaseline = "middle";
  return {
    canvas,
    drawing: {
      context,
      font: (size, family) => {
        context.font = `${size}px "${family}"`;
      },
    },
  };
}

/** Upright characters stacked from the top, as in vertical writing. */
function drawColumn(drawing: Drawing, text: string, x: number, top: number, pitch: number): void {
  drawing.context.textAlign = "center";
  [...text].forEach((character, index) => {
    drawing.context.fillText(character, x, top + index * pitch);
  });
}

function drawLine(drawing: Drawing, text: string, x: number, y: number): void {
  drawing.context.textAlign = "left";
  drawing.context.fillText(text, x, y);
}

function toImage(canvas: Canvas): PageImage {
  return {
    dpi: 300,
    height: canvas.height,
    page: 1,
    png: new Uint8Array(canvas.toBuffer("image/png")),
    region: FULL_PAGE,
    width: canvas.width,
  };
}

function sample(
  id: string,
  kind: SampleKind,
  orientation: SampleOrientation,
  image: PageImage,
  reference: string,
): EvaluationSample {
  return { id, image, kind, orientation, origin: "SYNTHETIC", reference, referenceVerified: true };
}

/** The made-up name of the samples: surname, its reading, and a given name in kana. */
export const SYNTHETIC_NAME = Object.freeze({ given: "まもる", surname: "海野", surnameReading: "うみの" });

const VERTICAL_BODY_COLUMNS = [
  "保育の受け皿を増やします。",
  "高齢者が安心して暮らせる",
  "地域の医療体制を守ります。",
  "道路や橋の点検を進めます。",
] as const;

const HORIZONTAL_BODY_LINES = [
  "産業の振興と雇用の確保に取り組みます。",
  "農林水産業の担い手を育て、販路を広げます。",
  "観光客の受け入れ体制を整え、地域の魅力を発信します。",
  "防災の備えを強め、安全な暮らしを守ります。",
] as const;

const HORIZONTAL_SMALL_LINES = [
  "教育の機会を広げ、子どもたちの学びを支えます。",
  "県の人口は約125万人で、地域の活力を保ちます。",
  "令和8年度から3年間で、道路の点検を進めます。",
] as const;

/** Draws the six samples. Fails (and draws nothing) when no Japanese font is installed. */
export function createSyntheticSamples(): Result<readonly EvaluationSample[], SyntheticError> {
  const serif = availableFont(SERIF_FONTS);
  const sans = availableFont(SANS_FONTS);
  if (serif === undefined || sans === undefined) {
    return { ok: false, error: { code: "FONT_UNAVAILABLE" } };
  }
  const name = SYNTHETIC_NAME;
  const samples: EvaluationSample[] = [];

  {
    // A large vertical surname and given name, with the reading of the surname in small type to the right.
    const { canvas, drawing } = newCanvas(640, 900);
    drawing.font(150, sans);
    drawColumn(drawing, name.surname, 290, 190, 165);
    drawing.font(110, sans);
    drawColumn(drawing, name.given, 290, 560, 118);
    drawing.font(40, sans);
    drawColumn(drawing, name.surnameReading, 410, 150, 48);
    samples.push(
      sample(
        "synthetic-vertical-name-ruby",
        "name-heading",
        "vertical",
        toImage(canvas),
        `${name.surnameReading}\n${name.surname}\n${name.given}`,
      ),
    );
  }

  {
    // The reading by itself: a narrow column of small kana.
    const { canvas, drawing } = newCanvas(160, 300);
    drawing.font(44, sans);
    drawColumn(drawing, name.surnameReading, 80, 70, 62);
    samples.push(sample("synthetic-ruby-vertical", "ruby", "vertical", toImage(canvas), name.surnameReading));
  }

  {
    // Running text in vertical columns, read from the right-hand column to the left-hand one.
    const { canvas, drawing } = newCanvas(520, 700);
    drawing.font(40, serif);
    VERTICAL_BODY_COLUMNS.forEach((column, index) => {
      drawColumn(drawing, column, 450 - index * 100, 50, 46);
    });
    samples.push(
      sample("synthetic-vertical-body", "policy-body", "vertical", toImage(canvas), VERTICAL_BODY_COLUMNS.join("\n")),
    );
  }

  {
    const { canvas, drawing } = newCanvas(1100, 330);
    drawing.font(30, serif);
    HORIZONTAL_BODY_LINES.forEach((line, index) => {
      drawLine(drawing, line, 40, 50 + index * 62);
    });
    samples.push(
      sample("synthetic-horizontal-body", "policy-body", "horizontal", toImage(canvas), HORIZONTAL_BODY_LINES.join("\n")),
    );
  }

  {
    const { canvas, drawing } = newCanvas(900, 220);
    drawing.font(22, serif);
    HORIZONTAL_SMALL_LINES.forEach((line, index) => {
      drawLine(drawing, line, 30, 40 + index * 48);
    });
    samples.push(
      sample(
        "synthetic-horizontal-body-small",
        "policy-body",
        "horizontal",
        toImage(canvas),
        HORIZONTAL_SMALL_LINES.join("\n"),
      ),
    );
  }

  {
    // A horizontal banner: the reading in small type above the name in large type.
    const { canvas, drawing } = newCanvas(900, 260);
    drawing.font(30, sans);
    drawLine(drawing, `${name.surnameReading} ${name.given}`, 60, 50);
    drawing.font(110, sans);
    drawLine(drawing, `${name.surname} ${name.given}`, 60, 160);
    samples.push(
      sample(
        "synthetic-horizontal-name",
        "name-heading",
        "horizontal",
        toImage(canvas),
        `${name.surnameReading} ${name.given}\n${name.surname} ${name.given}`,
      ),
    );
  }

  return { ok: true, value: samples };
}

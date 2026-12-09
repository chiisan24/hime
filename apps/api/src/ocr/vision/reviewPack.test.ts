import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sha256Hex } from "@ehime-vote-navigator/domain";

import { pngWithBoxes } from "../../../../../tests/harness/ocr-vision/images.js";
import { withTemporaryTestDirectory } from "../../../../../tests/harness/temporary-directory.js";
import { parseRegionTags } from "../eval/trialSamples.js";
import { DEFAULT_OCR_SETTINGS, trialDirectoryName } from "../ocrConfig.js";
import { FULL_PAGE, type PageRasterizer } from "../ocrTypes.js";
import {
  REVIEW_PAGE_DPI,
  buildReviewPack,
  checklistFor,
  renderReviewSheet,
  reviewStateOf,
  type ReviewRegion,
} from "./reviewPack.js";
import { runOcrVisionCli } from "./visionCli.js";

const PDF = new TextEncoder().encode("%PDF-1.4 a made-up file for the test");
const PDF_SHA = sha256Hex(PDF);
const TRIAL = `ocr/${PDF_SHA}/${trialDirectoryName(DEFAULT_OCR_SETTINGS)}`;
const DRAFT_NOTE = "# AI による文字起こしの候補です(未確認)。原本と照合するまで正式な正解文として使えません。";
/** What the OCR engine read in the saved trial. It must never reach the sheet. */
const OCR_SECRET = "機械が読んだ文字列";

const BOX_A = { x0: 0.1, x1: 0.6, y0: 0.1, y1: 0.4 };
const BOX_B = { x0: 0.6, x1: 0.9, y0: 0.1, y1: 0.7 };
const BOX_C = { x0: 0.1, x1: 0.5, y0: 0.5, y1: 0.9 };

async function placeTrial(root: string, options: Readonly<{ draftB?: boolean; pageOfC?: number; typedA?: string }> = {}): Promise<string> {
  const realDataRoot = join(root, "data", "real");
  await mkdir(join(realDataRoot, "raw"), { recursive: true });
  await writeFile(join(realDataRoot, "raw", "koho.pdf"), PDF);
  const directory = join(realDataRoot, ...TRIAL.split("/"));
  await mkdir(directory, { recursive: true });
  const regions = [
    { box: BOX_A, id: "A", page: 1 },
    { box: BOX_B, id: "B", page: 1 },
    { box: BOX_C, id: "C", page: options.pageOfC ?? 2 },
  ];
  await writeFile(
    join(directory, "ocr-results.json"),
    JSON.stringify({
      dpi: 300,
      engine: "fake",
      file: "koho.pdf",
      regions: regions.map((region) => ({ ...region, image: `region-${region.id}.png`, lines: [{ text: OCR_SECRET }] })),
      schemaVersion: 1,
      sha256: PDF_SHA,
    }),
  );
  await writeFile(
    join(directory, "ground-truth.json"),
    JSON.stringify({
      file: "koho.pdf",
      regions: regions.map((region) => ({ ...region, groundTruth: region.id === "A" ? (options.typedA ?? "") : "" })),
      schemaVersion: 1,
      sha256: PDF_SHA,
    }),
  );
  await writeFile(
    join(directory, "ground-truth-B.txt"),
    `${options.draftB === false ? "" : `${DRAFT_NOTE}\n`}# 領域 B(1ページ)の正解文\n\n海野 守\n`,
  );
  return directory;
}

type Request = Readonly<{ dpi?: number; page: number; region: typeof FULL_PAGE }>;

function fakeRasterizer(options: Readonly<{ fail?: boolean }> = {}): PageRasterizer & { requests: Request[][] } {
  const requests: Request[][] = [];
  return {
    rasterize: (_bytes, wanted) => {
      const asked = wanted.map((request) => ({ dpi: request.dpi, page: request.page, region: request.region ?? FULL_PAGE }));
      requests.push(asked.map((request) => ({ ...(request.dpi === undefined ? {} : { dpi: request.dpi }), page: request.page, region: request.region })));
      if (options.fail === true) {
        return Promise.resolve({ error: { code: "RENDER_FAILED" as const }, ok: false as const });
      }
      return Promise.resolve({
        ok: true as const,
        value: asked.map((request) => ({
          dpi: request.dpi ?? 300,
          height: 120,
          page: request.page,
          png: pngWithBoxes(160, 120, [{ height: 40, left: 10, top: 10, width: 100 }]),
          region: request.region,
          width: 160,
        })),
      });
    },
    requests,
  };
}

function regionOf(overrides: Partial<ReviewRegion> & Pick<ReviewRegion, "id" | "state">): ReviewRegion {
  return {
    chars: 0,
    imageName: `region-${overrides.id}.png`,
    imageSize: { height: 120, width: 160 },
    page: 1,
    pageImageName: "page-1-regions.png",
    record: { box: BOX_A, id: overrides.id, inResults: true, page: 1, reference: { draft: false, text: "" } },
    tag: undefined,
    ...overrides,
  };
}

describe("reviewStateOf", () => {
  it("tells an empty region, an AI draft and a typed text apart", () => {
    const base = { box: BOX_A, id: "A", inResults: true, page: 1 };
    expect(reviewStateOf({ ...base, reference: { draft: false, text: "" } })).toBe("EMPTY");
    expect(reviewStateOf({ ...base, reference: { draft: true, text: "海野" } })).toBe("AI_DRAFT");
    expect(reviewStateOf({ ...base, reference: { draft: false, text: "海野" } })).toBe("TYPED");
  });
});

describe("checklistFor", () => {
  it("adds the reading order and the points of the kind of text", () => {
    expect(checklistFor({ kind: "name-heading", orientation: "vertical" }).join("\n")).toContain("右の列から");
    expect(checklistFor({ kind: "name-heading", orientation: "vertical" }).join("\n")).toContain("ふりがな");
    expect(checklistFor({ kind: "policy-body", orientation: "horizontal" }).join("\n")).toContain("段組み");
    expect(checklistFor(undefined).join("\n")).toContain("読む順");
    expect(checklistFor(undefined).join("\n")).toContain("■");
  });
});

describe("renderReviewSheet", () => {
  const input = { directory: `ocr/${PDF_SHA}/trial`, dpi: 300, file: "koho.pdf", sha256: PDF_SHA, tagsArgument: "B=vertical:name-heading" };

  it("shows the typed text in a block that its own backticks cannot close, and marks a draft as a draft", () => {
    const text = "海野 ``` 守";
    const sheet = renderReviewSheet({
      ...input,
      regions: [
        regionOf({
          chars: 4,
          id: "B",
          record: { box: BOX_B, id: "B", inResults: true, page: 1, reference: { draft: true, text } },
          state: "AI_DRAFT",
          tag: { kind: "name-heading", orientation: "vertical" },
        }),
      ],
    });

    expect(sheet).toContain("````text\n海野 ``` 守\n````");
    expect(sheet).toContain("AIの下書き");
    expect(sheet).toContain("注記の行");
    expect(sheet).toContain("縦書き・氏名の見出し");
    expect(sheet).toContain(`ground-truth-B.txt`);
  });

  it("says that an empty region has no text yet and gives the command that makes its file", () => {
    const sheet = renderReviewSheet({ ...input, regions: [regionOf({ id: "A", state: "EMPTY" })] });

    expect(sheet).toContain("現在の正解文: (未入力)");
    expect(sheet).toContain("npm.cmd run analysis -- ocr truth --file koho.pdf --region A");
    expect(sheet).toContain("npm.cmd run analysis -- ocr compare --file koho.pdf");
    expect(sheet).toContain("--trial-file koho.pdf --tags B=vertical:name-heading");
  });

  it("does not claim that anything was sent, says what is needed before it may be, and keeps the pass mark", () => {
    const sheet = renderReviewSheet({ ...input, regions: [regionOf({ id: "A", state: "EMPTY" })] });

    expect(sheet).toContain("外部には送っていません");
    expect(sheet).toContain("CONFIRMED");
    expect(sheet).toContain("transmission-approvals.json");
    expect(sheet).toContain("F1 0.95");
    expect(sheet).toContain("OCR(PaddleOCR)の読み取り結果は載せていません");
  });

  it("asks for a tag of every region that has none", () => {
    const sheet = renderReviewSheet({
      ...input,
      regions: [regionOf({ id: "A", state: "EMPTY", tag: { kind: "policy-body", orientation: "horizontal" } }), regionOf({ id: "C", state: "EMPTY" })],
    });

    expect(sheet).toContain("種類の指定がない領域(C)");
    expect(sheet).toContain("TAG_MISSING");
  });
});

describe("buildReviewPack", () => {
  it("writes the pictures, the pages with frames and the sheet, with the typed texts and without the OCR text", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await placeTrial(root);
      const rasterizer = fakeRasterizer();

      const made = await buildReviewPack({
        file: "koho.pdf",
        rasterizer,
        tags: parseRegionTags("B=vertical:name-heading,A=horizontal:policy-body") ?? new Map(),
        tagsArgument: "B=vertical:name-heading,A=horizontal:policy-body",
        workspaceRoot: root,
      });

      expect(made.ok, JSON.stringify(made)).toBe(true);
      if (!made.ok) {
        return;
      }
      expect(made.value.regions).toEqual([
        { chars: 0, id: "A", page: 1, state: "EMPTY" },
        { chars: 3, id: "B", page: 1, state: "AI_DRAFT" },
        { chars: 0, id: "C", page: 2, state: "EMPTY" },
      ]);
      expect([...made.value.files].sort()).toEqual(["REVIEW.md", "page-1-regions.png", "page-2-regions.png", "region-A.png", "region-B.png", "region-C.png"]);
      const folder = join(root, "data", "real", ...TRIAL.split("/"), "review-pack");
      expect((await readdir(folder)).sort()).toEqual(["REVIEW.md", "page-1-regions.png", "page-2-regions.png", "region-A.png", "region-B.png", "region-C.png"]);

      const sheet = await readFile(join(folder, "REVIEW.md"), "utf8");
      expect(sheet).toContain("```text\n海野 守\n```");
      expect(sheet).not.toContain(OCR_SECRET);
      expect(sheet).not.toContain("AI による文字起こしの候補");
      expect(sheet).toContain("ページ | ページ内の位置");
      expect(sheet).toContain("左60.0% 〜 右90.0%、上10.0% 〜 下70.0%");

      // The regions are cut at the resolution of the trial, then the whole pages are drawn small for the frames.
      expect(rasterizer.requests).toHaveLength(2);
      expect(rasterizer.requests[0]).toEqual([
        { dpi: 300, page: 1, region: BOX_A },
        { dpi: 300, page: 1, region: BOX_B },
        { dpi: 300, page: 2, region: BOX_C },
      ]);
      expect(rasterizer.requests[1]).toEqual([
        { dpi: REVIEW_PAGE_DPI, page: 1, region: FULL_PAGE },
        { dpi: REVIEW_PAGE_DPI, page: 2, region: FULL_PAGE },
      ]);
    }, "review-pack-build");
  });

  it("does not change a typed text, and leaves a draft as it is", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const directory = await placeTrial(root, { typedA: "産業の振興" });
      const before = await readFile(join(directory, "ground-truth-B.txt"), "utf8");

      const made = await buildReviewPack({ file: "koho.pdf", rasterizer: fakeRasterizer(), tags: new Map(), workspaceRoot: root });

      expect(made.ok).toBe(true);
      expect(await readFile(join(directory, "ground-truth-B.txt"), "utf8")).toBe(before);
      const sheet = await readFile(join(directory, "review-pack", "REVIEW.md"), "utf8");
      expect(sheet).toContain("産業の振興");
      expect(sheet).toContain("入力済み(下書きの注記なし)");
    }, "review-pack-readonly");
  });

  it("refuses a name that is not a PDF placed directly in raw, a missing trial and a failed rendering", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const tags = new Map();
      const rasterizer = fakeRasterizer();
      expect(await buildReviewPack({ file: "../koho.pdf", rasterizer, tags, workspaceRoot: root })).toEqual({ error: { code: "RAW_FILE_UNREADABLE" }, ok: false });
      expect(await buildReviewPack({ file: "koho.pdf", rasterizer, tags, workspaceRoot: root })).toEqual({ error: { code: "RAW_FILE_UNREADABLE" }, ok: false });

      const realDataRoot = join(root, "data", "real");
      await mkdir(join(realDataRoot, "raw"), { recursive: true });
      await writeFile(join(realDataRoot, "raw", "koho.pdf"), PDF);
      expect(await buildReviewPack({ file: "koho.pdf", rasterizer, tags, workspaceRoot: root })).toEqual({ error: { code: "RESULTS_NOT_FOUND" }, ok: false });

      await placeTrial(root);
      expect(await buildReviewPack({ file: "koho.pdf", rasterizer: fakeRasterizer({ fail: true }), tags, workspaceRoot: root })).toEqual({
        error: { code: "RENDER_FAILED" },
        ok: false,
      });
      expect(rasterizer.requests).toEqual([]);
    }, "review-pack-errors");
  });
});

describe("ocr-vision review-pack", () => {
  function run(root: string, argv: readonly string[], rasterizer: PageRasterizer): Promise<{ code: number; lines: string[] }> {
    const lines: string[] = [];
    return runOcrVisionCli({
      argv,
      environment: {},
      rasterizer,
      workspaceRoot: root,
      write: (line) => lines.push(line),
    }).then((code) => ({ code, lines }));
  }

  it("makes the sheet, prints the states and counts only, and never makes a client", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await placeTrial(root);

      const { code, lines } = await run(root, ["review-pack", "--file", "koho.pdf", "--tags", "B=vertical:name-heading"], fakeRasterizer());

      expect(code, lines.join("\n")).toBe(0);
      expect(lines[0]).toBe("Review pack: regions=3 A=EMPTY(page 1, 0 chars) B=AI_DRAFT(page 1, 3 chars) C=EMPTY(page 2, 0 chars) files=6");
      expect(lines[1]).toBe(`Sheet: data/real/${TRIAL}/review-pack/REVIEW.md (local only, not tracked by Git; nothing was sent anywhere)`);
      // Counts and states only: neither the typed text nor the OCR text is on the screen.
      expect(lines.join("\n")).not.toContain("海野");
      expect(lines.join("\n")).not.toContain(OCR_SECRET);
    }, "review-pack-cli");
  });

  it("stops with a code for a bad tag, a failed rendering and a missing file name", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await placeTrial(root);

      expect((await run(root, ["review-pack", "--file", "koho.pdf", "--tags", "B=diagonal:x"], fakeRasterizer())).lines).toEqual(["code=TAG_INVALID"]);
      expect((await run(root, ["review-pack", "--file", "koho.pdf"], fakeRasterizer({ fail: true }))).lines).toEqual(["code=REVIEW_PACK_RENDER_FAILED"]);
      expect((await run(root, ["review-pack"], fakeRasterizer())).code).toBe(1);
    }, "review-pack-cli-errors");
  });
});

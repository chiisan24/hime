import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sha256Hex } from "@ehime-vote-navigator/domain";

import { headerOnlyPng } from "../../../../../tests/harness/ocr-vision/images.js";
import { withTemporaryTestDirectory } from "../../../../../tests/harness/temporary-directory.js";
import { FULL_PAGE, type PageRasterizer, type RasterizeRequest } from "../ocrTypes.js";
import { loadTrialSamples, parseRegionTags, readReference, type RegionTag } from "./trialSamples.js";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4 a made-up file for the test");
const SHA = sha256Hex(PDF_BYTES);
const BOX = { x0: 0.1, x1: 0.3, y0: 0.2, y1: 0.4 };

const DRAFT_TEXT = [
  "# 領域 B(1ページ)の正解文",
  "# ---- ここから下は AI による文字起こしの候補です(未確認)。原本と照合するまで正解文として扱わないでください ----",
  "う",
  "み",
  "海野",
].join("\n");

const CHECKED_TEXT = ["# 領域 A(1ページ)の正解文", "子育て支援を拡充します。", "道路を整えます。"].join("\n");

describe("reading a typed reference", () => {
  it("drops the # lines and tells a draft from a checked text", () => {
    expect(readReference(CHECKED_TEXT)).toEqual({ draft: false, text: "子育て支援を拡充します。\n道路を整えます。" });
    expect(readReference(DRAFT_TEXT)).toEqual({ draft: true, text: "う\nみ\n海野" });
  });

  it.each([
    "# AIによる文字起こしの候補です",
    "# AI による文字起こしの候補です\nあ",
    "# 照合が済んだら削除してください (未確認)\nあ",
    "# （未確認）\nあ",
    "# 原本と照合するまで正解文として扱わないでください\nあ",
  ])("treats a note of a draft as a draft: %j", (text) => {
    expect(readReference(`${text}\nあ`).draft).toBe(true);
  });

  it("does not take a typed line that mentions AI for a note: only a # line is a note", () => {
    expect(readReference("AIによる文字起こしの候補\n").draft).toBe(false);
    expect(readReference("# 解説\nAIによる文字起こしの候補").draft).toBe(false);
  });
});

describe("the tags of the regions", () => {
  it("reads id=orientation:kind pairs", () => {
    const tags = parseRegionTags("A=horizontal:policy-body,B=vertical:name-heading, R1=vertical:ruby");

    expect(tags).toEqual(
      new Map<string, RegionTag>([
        ["A", { kind: "policy-body", orientation: "horizontal" }],
        ["B", { kind: "name-heading", orientation: "vertical" }],
        ["R1", { kind: "ruby", orientation: "vertical" }],
      ]),
    );
  });

  it.each(["", "A", "A=vertical", "A=diagonal:ruby", "A=vertical:summary", "A=vertical:ruby,A=horizontal:ruby", "=vertical:ruby", "A B=vertical:ruby"])(
    "refuses %j",
    (text) => {
      expect(parseRegionTags(text)).toBeUndefined();
    },
  );
});

async function writeTrial(root: string, files: Readonly<Record<string, string>>, regions: ReadonlyArray<Readonly<{ id: string; groundTruth: string }>>): Promise<void> {
  await mkdir(join(root, "data", "real", "raw"), { recursive: true });
  await writeFile(join(root, "data", "real", "raw", "test.pdf"), PDF_BYTES);
  const directory = join(root, "data", "real", "ocr", SHA, "trial");
  await mkdir(directory, { recursive: true });
  const entries = regions.map((region) => ({ box: BOX, groundTruth: region.groundTruth, id: region.id, image: `region-${region.id}.png`, page: 1 }));
  await writeFile(
    join(directory, "ocr-results.json"),
    JSON.stringify({ dpi: 300, file: "test.pdf", regions: entries.map(({ box, id, page }) => ({ box, id, page })), sha256: SHA }),
  );
  await writeFile(join(directory, "ground-truth.json"), JSON.stringify({ file: "test.pdf", regions: entries, schemaVersion: 1, sha256: SHA }));
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(directory, name), text);
  }
}

function rasterizer(): PageRasterizer & { requests: RasterizeRequest[] } {
  const requests: RasterizeRequest[] = [];
  return {
    rasterize: (_bytes, asked) => {
      requests.push(...asked);
      return Promise.resolve({
        ok: true as const,
        value: asked.map((request) => ({
          dpi: request.dpi ?? 300,
          height: 20,
          page: request.page,
          png: headerOnlyPng(10, 20),
          region: request.region ?? FULL_PAGE,
          width: 10,
        })),
      });
    },
    requests,
  };
}

const TAGS = parseRegionTags("A=horizontal:policy-body,B=vertical:name-heading") as ReadonlyMap<string, RegionTag>;

describe("the samples of an existing trial", () => {
  it("makes a sample of every region that has a typed text, from the same part of the same PDF, with the document's checksum", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await writeTrial(root, { "ground-truth-A.txt": CHECKED_TEXT }, [
        { groundTruth: "", id: "A" },
        { groundTruth: "", id: "C" },
      ]);
      const render = rasterizer();

      const result = await loadTrialSamples({ file: "test.pdf", rasterizer: render, tags: TAGS, workspaceRoot: root });

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      // C has no typed text, so it is left out as `ocr compare` leaves it out.
      expect(result.value.map((entry) => entry.id)).toEqual(["region-A"]);
      expect(result.value[0]).toMatchObject({
        documentSha256: SHA,
        kind: "policy-body",
        orientation: "horizontal",
        origin: "TYPED_REAL_DOCUMENT",
        reference: "子育て支援を拡充します。\n道路を整えます。",
        referenceVerified: true,
      });
      expect(render.requests).toEqual([{ dpi: 300, page: 1, region: BOX }]);
    }, "trial-samples");
  });

  it("marks a reference that still holds the note of a draft as not checked, and uses the JSON text when there is no text file", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await writeTrial(root, { "ground-truth-B.txt": DRAFT_TEXT }, [
        { groundTruth: "", id: "B" },
        { groundTruth: "県の人口", id: "A" },
      ]);

      const result = await loadTrialSamples({ file: "test.pdf", rasterizer: rasterizer(), tags: TAGS, workspaceRoot: root });

      expect(result.ok && result.value.map((entry) => [entry.id, entry.referenceVerified, entry.reference])).toEqual([
        ["region-B", false, "う\nみ\n海野"],
        ["region-A", true, "県の人口"],
      ]);
    }, "trial-samples-draft");
  });

  it("says what is missing: a tag, a typed text, the results, or the PDF", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const none = new Map<string, RegionTag>();
      const render = rasterizer();
      expect(await loadTrialSamples({ file: "test.pdf", rasterizer: render, tags: TAGS, workspaceRoot: root })).toEqual({
        error: { code: "RAW_FILE_UNREADABLE" },
        ok: false,
      });

      await mkdir(join(root, "data", "real", "raw"), { recursive: true });
      await writeFile(join(root, "data", "real", "raw", "test.pdf"), PDF_BYTES);
      expect(await loadTrialSamples({ file: "test.pdf", rasterizer: render, tags: TAGS, workspaceRoot: root })).toEqual({
        error: { code: "RESULTS_NOT_FOUND" },
        ok: false,
      });

      await writeTrial(root, {}, [{ groundTruth: "", id: "A" }]);
      expect(await loadTrialSamples({ file: "test.pdf", rasterizer: render, tags: TAGS, workspaceRoot: root })).toEqual({
        error: { code: "GROUND_TRUTH_MISSING" },
        ok: false,
      });

      await writeTrial(root, { "ground-truth-A.txt": CHECKED_TEXT }, [{ groundTruth: "", id: "A" }]);
      expect(await loadTrialSamples({ file: "test.pdf", rasterizer: render, tags: none, workspaceRoot: root })).toEqual({
        error: { code: "TAG_MISSING" },
        ok: false,
      });
      expect(render.requests).toHaveLength(0);
    }, "trial-samples-missing");
  });

  it("reports a page that could not be drawn", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await writeTrial(root, { "ground-truth-A.txt": CHECKED_TEXT }, [{ groundTruth: "", id: "A" }]);
      const failing: PageRasterizer = { rasterize: () => Promise.resolve({ error: { code: "PDF_CORRUPT" }, ok: false }) };

      expect(await loadTrialSamples({ file: "test.pdf", rasterizer: failing, tags: TAGS, workspaceRoot: root })).toEqual({
        error: { code: "RENDER_FAILED" },
        ok: false,
      });
    }, "trial-samples-render");
  });
});

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { withTemporaryTestDirectory } from "../../../../../tests/harness/temporary-directory.js";
import { FULL_PAGE } from "../ocrTypes.js";
import type { EvaluationEngine, EvaluationSample } from "./evaluationTypes.js";
import { formatReadingDiffLines, recordReadings, saveSyntheticReadings, type RecordedReading } from "./syntheticReadings.js";

function sampleOf(origin: EvaluationSample["origin"], id: string, reference: string): EvaluationSample {
  return {
    id,
    image: { dpi: 300, height: 1, page: 1, png: new Uint8Array([1]), region: FULL_PAGE, width: 1 },
    kind: "policy-body",
    orientation: "horizontal",
    origin,
    reference,
    referenceVerified: true,
  };
}

function engineThatReads(text: string): EvaluationEngine {
  return {
    id: "fake",
    location: "local",
    read: () => Promise.resolve({ ok: true as const, value: { costBasis: "LOCAL" as const, costMicroUsd: 0, text, unreadableChars: 0 } }),
  };
}

describe("recordReadings", () => {
  it("returns the reading unchanged and records the text with its diff for a synthetic sample", async () => {
    const sink: RecordedReading[] = [];
    const engine = recordReadings(engineThatReads("道路や稿"), sink);

    const result = await engine.read(sampleOf("SYNTHETIC", "s1", "道路や橋"));

    expect(result).toMatchObject({ ok: true, value: { text: "道路や稿" } });
    expect(engine.id).toBe("fake");
    expect(engine.location).toBe("local");
    expect(sink).toEqual([
      {
        diff: { added: 0, misread: 1, omitted: 0, segments: [{ actual: "稿", expected: "橋", kind: "MISREAD" }], unreadableMarks: 0 },
        engineId: "fake",
        errorCode: null,
        reference: "道路や橋",
        sampleId: "s1",
        text: "道路や稿",
      },
    ]);
  });

  it("records the code of a failure, with no text", async () => {
    const sink: RecordedReading[] = [];
    const failing: EvaluationEngine = {
      id: "failing",
      location: "external",
      read: () => Promise.resolve({ error: { code: "REFUSED_BY_LIMIT" as const }, ok: false as const }),
    };

    const result = await recordReadings(failing, sink).read(sampleOf("SYNTHETIC", "s1", "あ"));

    expect(result.ok).toBe(false);
    expect(sink).toEqual([{ diff: null, engineId: "failing", errorCode: "REFUSED_BY_LIMIT", reference: "あ", sampleId: "s1", text: null }]);
  });

  it("never records a sample of a real document, whatever the caller does", async () => {
    const sink: RecordedReading[] = [];

    const result = await recordReadings(engineThatReads("本物の文書の文字"), sink).read(sampleOf("TYPED_REAL_DOCUMENT", "region-A", "本物"));

    expect(result.ok).toBe(true);
    expect(sink).toEqual([]);
  });
});

describe("formatReadingDiffLines", () => {
  it("prints counts and codes only", () => {
    const lines = formatReadingDiffLines([
      { diff: { added: 1, misread: 2, omitted: 3, segments: [{ actual: "秘", expected: "", kind: "ADDED" }], unreadableMarks: 1 }, engineId: "e", errorCode: null, reference: "秘密", sampleId: "a", text: "秘密" },
      { diff: null, engineId: "e", errorCode: "ENGINE_FAILED", reference: "秘密", sampleId: "b", text: null },
      { diff: null, engineId: "e", errorCode: null, reference: "秘密", sampleId: "c", text: "秘密" },
    ]);

    expect(lines).toEqual([
      "Diff engine=e sample=a omitted=3 misread=2 added=1 unreadableMarks=1",
      "Diff engine=e sample=b error=ENGINE_FAILED",
      "Diff engine=e sample=c diff=TOO_LONG",
    ]);
  });
});

describe("saveSyntheticReadings", () => {
  it("writes the readings below ocr-eval/<runId> and says that the data are synthetic", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const realDataRoot = join(root, "data", "real");
      const readings: RecordedReading[] = [
        { diff: null, engineId: "fake", errorCode: null, reference: "あ", sampleId: "s1", text: "あ" },
      ];

      const path = await saveSyntheticReadings({ readings, realDataRoot, runId: "20261210T010203456Z" });

      expect(path).toBe("ocr-eval/20261210T010203456Z/synthetic-readings.json");
      const written = JSON.parse(await readFile(join(realDataRoot, "ocr-eval", "20261210T010203456Z", "synthetic-readings.json"), "utf8")) as {
        data: string;
        readings: unknown[];
        schemaVersion: number;
      };
      expect(written.schemaVersion).toBe(1);
      expect(written.data).toContain("SYNTHETIC");
      expect(written.readings).toEqual(readings);
    }, "synthetic-readings-save");
  });
});
